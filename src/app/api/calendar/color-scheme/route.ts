import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { createSupabaseAdmin } from "@/lib/server/supabase-admin";
import { DEFAULT_CALENDAR_COLOR_RULES, reviewCalendarColorScheme } from "@/lib/calendar-color-scheme";
export const GET = withRouteAuth(async (user) => {
  const { data, error } = await createSupabaseAdmin().from("workspace_calendar_color_schemes").select("rules_json,version").eq("user_id", user.id).maybeSingle();
  if (error) throw new Error(error.message);
  return NextResponse.json({ rules: data?.rules_json ?? DEFAULT_CALENDAR_COLOR_RULES, version: data?.version ?? null }, { headers: { "Cache-Control": "private, no-store" } });
});
export const POST = withRouteAuth(async (user, request) => {
  let body;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Invalid JSON." }, { status: 400 }); }
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid scheme." }, { status: 400 });
  let review;
  try { review = reviewCalendarColorScheme(body.rules, Array.isArray(body.titles) ? body.titles.filter((title: unknown) => typeof title === "string" && title.length <= 500).slice(0, 200) : []); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid scheme." }, { status: 400 }); }
  if (body.action === "review") return NextResponse.json(review);
  if (body.action !== "confirm" || body.confirmed !== true || !(body.expectedVersion === null || typeof body.expectedVersion === "string" && /^[0-9a-f-]{36}$/i.test(body.expectedVersion))) return NextResponse.json({ error: "Review and confirm the final scheme first." }, { status: 400 });
  if (JSON.stringify(review.rules) !== JSON.stringify(body.rules)) return NextResponse.json({ error: "The scheme needs review again before it can be saved.", review }, { status: 409 });
  const version = randomUUID();
  const db = createSupabaseAdmin();
  const row = { user_id: user.id, rules_json: review.rules, version, updated_at: new Date().toISOString() };
  if (body.expectedVersion === null) {
    const { error } = await db.from("workspace_calendar_color_schemes").insert(row);
    if (error?.code === "23505") return NextResponse.json({ error: "The scheme changed in another session. Reload before confirming." }, { status: 409 });
    if (error) throw new Error(error.message);
  } else {
    const { data, error } = await db.from("workspace_calendar_color_schemes").update(row).eq("user_id", user.id).eq("version", body.expectedVersion).select("version").maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return NextResponse.json({ error: "The scheme changed in another session. Reload before confirming." }, { status: 409 });
  }
  return NextResponse.json({ rules: review.rules, version });
});
