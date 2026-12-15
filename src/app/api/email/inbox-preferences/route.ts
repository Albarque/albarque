import { NextRequest, NextResponse } from "next/server";
import { createSupabaseAdmin } from "@/lib/server/supabase-admin";
import { listInboxStartupPage } from "@/lib/server/email-inbox-projection";
import { listInboxCategorySettings } from "@/lib/server/email-triage-label-store";
import { importLegacyInboxExclusions, inboxQueryKey, normalizeInboxQuery, resolveInboxCategorySelection, resolveInboxStatusSelection, splitLegacyStatusTokens } from "@/lib/inbox-query";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
const BUILT_IN_QUEUES = new Set([
  "q:suggestions",
  "q:important",
  "q:waiting",
  "q:fyi",
  "q:done",
  "q:spam",
  "q:trash"
]);
const MAX_FILTERS = 16;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function normalizeFilters(raw: unknown): string[] | null {
  if (!Array.isArray(raw)) return null;
  if (raw.length > MAX_FILTERS) return null;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (typeof entry !== "string") return null;
    const trimmed = entry.trim();
    if (!trimmed) return null;
    if (trimmed.length > 120) return null;
    if (!BUILT_IN_QUEUES.has(trimmed) && !uuidPattern.test(trimmed) && !/^[a-z0-9][a-z0-9_-]*$/i.test(trimmed)) {
      return null;
    }
    if (seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}
export const GET = withRouteAuth(async (user, request: NextRequest) => {
  const startedAt = performance.now();
  const supabase = createSupabaseAdmin();
  const includeFirstPage = request.nextUrl.searchParams.get("firstPage") === "true";
  const [{ data, error }, labels] = await Promise.all([
    supabase.from("workspace_settings").select("inbox_category_filters").eq("user_id", user.id).maybeSingle(),
    includeFirstPage ? listInboxCategorySettings(user.id, supabase).catch(() => null) : null,
  ]);
  if (error) throw new Error(error.message);
  const filters = normalizeFilters((data as { inbox_category_filters?: unknown } | null)?.inbox_category_filters) ?? [];
  if (!includeFirstPage) return NextResponse.json({ filters });
  const headers = { "Cache-Control": "private, no-store" };
  if (!labels) return NextResponse.json({ ownerId: user.id, filters }, { headers });
  const persisted = splitLegacyStatusTokens(filters);
  const migratedCategories = importLegacyInboxExclusions(persisted.categories, labels);
  const workflows = resolveInboxStatusSelection(persisted.statuses);
  const query = normalizeInboxQuery({
    workflows,
    category: resolveInboxCategorySelection(workflows, migratedCategories),
    conversations: true,
    includeOutgoing: true,
  })!;
  const preferencesMs = performance.now() - startedAt;
  try {
    const { payload, timing } = await listInboxStartupPage(user.id, query.workflows, query.category);
    return NextResponse.json({ ownerId: user.id, filters, migratedCategories, firstPage: { key: inboxQueryKey(query), payload } }, {
      headers: { ...headers, "Server-Timing": `inbox-preferences;dur=${preferencesMs.toFixed(1)}, inbox-query;dur=${timing.query.toFixed(1)}, inbox-hydration;dur=${timing.hydration.toFixed(1)}` },
    });
  } catch {
    // The foreground route can retry the page independently of preferences.
    return NextResponse.json({ ownerId: user.id, filters, migratedCategories }, { headers });
  }
});
export const PATCH = withRouteAuth(async (user, request: NextRequest) => {
  const payload = (await request.json().catch(() => ({}))) as { filters?: unknown };
  if (!payload || !("filters" in payload)) {
    return NextResponse.json({ error: "Missing filters." }, { status: 400 });
  }
  const normalized = normalizeFilters(payload.filters);
  if (!normalized) {
    return NextResponse.json({ error: "Invalid filters payload." }, { status: 422 });
  }
  const supabase = createSupabaseAdmin();
  const { data: existing, error: existingError } = await supabase
    .from("workspace_settings")
    .select("user_id")
    .eq("user_id", user.id)
    .maybeSingle();
  if (existingError) throw new Error(existingError.message);
  const now = new Date().toISOString();
  const writeError = existing
    ? (await supabase
        .from("workspace_settings")
        .update({ inbox_category_filters: normalized, updated_at: now })
        .eq("user_id", user.id)).error
    : (await supabase
        .from("workspace_settings")
        .insert({
          user_id: user.id,
          inbox_category_filters: normalized,
          updated_at: now,
          created_at: now
        })).error;
  if (writeError) throw new Error(writeError.message);
  return NextResponse.json({ filters: normalized });
});
