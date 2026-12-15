import { NextResponse } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { syncDraftFreshnessAfterTriage } from "@/lib/server/email-draft-freshness";
import { createSupabaseAdmin } from "@/lib/server/supabase-admin";
import { isEmailUuid, validateEmailFollowUpCommand } from "@/lib/email-follow-ups";
export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };
function failure(code?: string) {
  const status = code === "40001" ? 409 : code === "P0002" ? 404 : code === "22023" ? 400 : 503;
  const error = status === 409 ? "This follow-up changed. Reload it before trying again." : status === 404 ? "Follow-up message not found." : status === 400 ? "Check the follow-up time, note and Waiting queue." : "Follow-ups are temporarily unavailable.";
  return NextResponse.json({ error }, { status, headers });
}
export const GET = withRouteAuth(async (user, request) => {
  const db = createSupabaseAdmin(), params = request.nextUrl.searchParams;
  const messageId = params.get("messageId");
  if (messageId) {
    if (!isEmailUuid(messageId)) return failure("22023");
    const before = params.get("beforeRevision");
    if (before !== null && (!/^\d+$/.test(before) || Number(before) < 1 || Number(before) > 2147483647)) return failure("22023");
    const source = await db.from("email_messages").select("id").eq("user_id", user.id).eq("id", messageId).maybeSingle();
    if (source.error) return failure();
    if (!source.data) return failure("P0002");
    const reconciliation = await db.rpc("om_reconcile_email_follow_up", { p_user_id: user.id, p_message_id: messageId });
    if (reconciliation.error && ["PGRST202", "42883"].includes(reconciliation.error.code)) return NextResponse.json({ enabled: false }, { headers });
    if (reconciliation.error) return failure(reconciliation.error.code);
    const { data, error } = await db.rpc("om_email_follow_up_detail", { p_user_id: user.id, p_message_id: messageId, p_before_revision: before ? Number(before) : null });
    if (error && ["PGRST202", "42883"].includes(error.code)) return NextResponse.json({ enabled: false }, { headers });
    if (error) return failure(error.code);
    return NextResponse.json(data, { headers });
  }
  const scope = params.get("scope") ?? "due", accountIds = [...new Set(params.getAll("accountId"))];
  const offset = params.get("offset") ?? "0";
  if (!["active", "due", "waiting", "reply_received", "history"].includes(scope) || accountIds.length > 100 || accountIds.some(id => !isEmailUuid(id)) || !/^\d+$/.test(offset) || Number(offset) > 1000000) return failure("22023");
  const { data, error } = await db.rpc("om_email_follow_up_list", { p_user_id: user.id, p_scope: scope, p_account_ids: accountIds, p_offset: Number(offset) });
  if (error && ["PGRST202", "42883"].includes(error.code)) return NextResponse.json({ enabled: false }, { headers });
  if (error) return failure(error.code);
  return NextResponse.json({ ...data, items: (data?.items ?? []).slice(0, 20), nextOffset: (data?.items?.length ?? 0) > 20 ? Number(offset) + 20 : null }, { headers });
});
export const POST = withRouteAuth(async (user, request) => {
  const body = await request.json().catch(() => null);
  if (body?.expectedOwnerId !== user.id) return NextResponse.json({ error: "Your signed-in account changed. Reopen the follow-up." }, { status: 409, headers });
  const command = validateEmailFollowUpCommand(body);
  if (!command) return failure("22023");
  const db = createSupabaseAdmin();
  const { data, error } = await db.rpc("om_email_follow_up_command", {
    p_user_id: user.id, p_message_id: command.messageId, p_expected_revision: command.expectedRevision,
    p_action: command.action, p_due_at: command.dueAt ?? null, p_note: command.note
  });
  if (error) return failure(error.code);
  if (["schedule", "record", "complete"].includes(command.action)) {
    const ids = new Set([command.messageId]);
    if (command.action === "complete" && isEmailUuid(data?.followUp?.received_message_id)) ids.add(data.followUp.received_message_id);
    const freshness = await Promise.allSettled([...ids].map(id => syncDraftFreshnessAfterTriage(user.id, id, db)));
    if (freshness.some(result => result.status === "rejected")) console.warn("[email-follow-ups] draft freshness refresh delayed");
  }
  return NextResponse.json(data, { headers });
});
