import { NextResponse } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { createSupabaseAdmin } from "@/lib/server/supabase-admin";
import { parseSavedReplyInput, savedReplyFromRow } from "@/lib/email-saved-replies";
import { savedReplyColumns, savedReplyInputError, savedReplyWriteError, savedRepliesMissing, savedRepliesUnavailable } from "@/lib/server/email-saved-replies-api";
export const runtime = "nodejs";
/** The signed-in owner's saved replies, shared and per mailbox, in their saved order. */
export const GET = withRouteAuth(async user => {
  const { data, error } = await createSupabaseAdmin().from("email_saved_replies").select(savedReplyColumns)
    .eq("user_id", user.id).order("position").order("created_at");
  if (error) return savedRepliesMissing(error) ? NextResponse.json({ enabled: false, replies: [] }) : savedRepliesUnavailable();
  return NextResponse.json({ enabled: true, replies: (data ?? []).map(savedReplyFromRow) }, { headers: { "Cache-Control": "private, no-store" } });
});
export const POST = withRouteAuth(async (user, request) => {
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (body?.expectedOwnerId !== user.id) return NextResponse.json({ error: "Your signed-in account changed. Reload the page before saving." }, { status: 409 });
  const parsed = parseSavedReplyInput(body);
  if (!parsed.ok) return savedReplyInputError(parsed.error);
  const { name, body: text, accountId, language, position } = parsed.value;
  const { data, error } = await createSupabaseAdmin().from("email_saved_replies")
    .insert({ user_id: user.id, account_id: accountId, language, name, body: text, ...(position === undefined ? {} : { position }) })
    .select(savedReplyColumns).single();
  if (error || !data) return savedReplyWriteError(error);
  return NextResponse.json({ reply: savedReplyFromRow(data) }, { status: 201 });
});
