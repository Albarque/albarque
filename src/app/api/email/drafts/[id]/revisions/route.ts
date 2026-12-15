import { NextRequest, NextResponse } from "next/server";
import { createSupabaseAdmin } from "@/lib/server/supabase-admin";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { readEmailDraftRevisionBody } from "@/lib/server/email-draft-revision-content";
export const runtime = "nodejs";
export const GET = withRouteAuth(async (user, _request: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  const db = createSupabaseAdmin();
  const { data: draft, error: draftError } = await db
    .from("email_drafts")
    .select("id, user_id")
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();
  if (draftError) throw new Error(draftError.message);
  if (!draft) return NextResponse.json({ revisions: [] });
  const { data, error } = await db
    .from("email_draft_revisions")
    .select("revision, body, summary, action_items, reason, created_at")
    .eq("user_id", user.id)
    .eq("draft_id", id)
    .order("revision", { ascending: false });
  if (error) throw new Error(error.message);
  return NextResponse.json({
    revisions: await Promise.all((data ?? []).map(async (row) => ({
      revision: row.revision,
      body: await readEmailDraftRevisionBody(user.id, row.body, db),
      summary: row.summary,
      actionItems: row.action_items ?? [],
      reason: row.reason,
      createdAt: row.created_at
    })))
  }, { headers: { "Cache-Control": "no-store" } });
});
