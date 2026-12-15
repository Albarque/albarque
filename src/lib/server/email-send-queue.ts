import { createSupabaseAdmin } from "./supabase-admin";
import { sendEmailDraft } from "./email-drafts";
import { EmailServiceConflictError } from "./email-service-types";
import { EmailServiceConfigError } from "./email-config";
import type { QueuedEmailSend } from "@/lib/email-send-queue";
type QueueRow = { id: string; user_id: string; draft_id: string; subject?: string; expected_updated_at: string; send_at: string; undo_until: string; after_send: "waiting" | "done"; state: QueuedEmailSend["state"]; completed_at: string | null };
export const safeSendEnabled = () => process.env.ALBARQUE_SAFE_SEND_ENABLED === "true";
const view = (row: QueueRow): QueuedEmailSend => ({ id: row.id, draftId: row.draft_id, subject: row.subject, sendAt: row.send_at, undoUntil: row.undo_until, state: row.state, completedAt: row.completed_at });
const first = (value: unknown) => (Array.isArray(value) ? value[0] : value) as QueueRow | undefined;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function enqueueEmailSend(userId: string, draftId: string, input: { expectedUpdatedAt?: string; scheduledAt?: string; afterSend?: "waiting" | "done" }) {
  if (!safeSendEnabled()) throw new EmailServiceConfigError("Delayed sending is not available yet. Your draft remains saved.");
  if (input.scheduledAt !== undefined) {
    const sendAt = typeof input.scheduledAt === "string" ? Date.parse(input.scheduledAt) : NaN;
    const now = Date.now();
    if (!Number.isFinite(sendAt) || !/T.*(?:Z|[+-]\d{2}:\d{2})$/.test(input.scheduledAt) || sendAt <= now || sendAt > now + 365 * 86400000) {
      throw new EmailServiceConflictError("Choose a future send time within one year, including its time zone.");
    }
  }
  if (!uuid.test(draftId) || (input.scheduledAt && !Number.isFinite(Date.parse(input.scheduledAt))) || (input.expectedUpdatedAt && !Number.isFinite(Date.parse(input.expectedUpdatedAt)))) throw new EmailServiceConflictError("Invalid draft or send time.");
  const { data, error } = await createSupabaseAdmin().rpc("om_enqueue_email_send", { p_user_id: userId, p_draft_id: draftId, p_expected: input.expectedUpdatedAt ?? null, p_send_at: input.scheduledAt ?? null, p_after_send: input.afterSend ?? "waiting" });
  if (error || !first(data)) throw new EmailServiceConflictError("Could not queue this email. Refresh the draft and review its send status before trying again.");
  return view(first(data)!);
}
export async function listQueuedEmailSends(userId: string) {
  const { data, error } = await createSupabaseAdmin().from("email_send_queue").select("*").eq("user_id", userId).in("state", ["pending", "claimed", "unknown", "held"]).order("created_at", { ascending: false }).limit(50);
  if (error && !safeSendEnabled()) return []; // Safe before the additive migration is released.
  if (error) throw new Error("Could not load pending email sends.");
  const rows = await Promise.all(((data ?? []) as QueueRow[]).map(reconcileOutcome));
  return rows.filter(row => ["pending", "claimed", "unknown", "held"].includes(row.state)).map(view);
}
export async function getQueuedEmailSend(userId: string, id: string) {
  if (!uuid.test(id)) throw new EmailServiceConflictError("Invalid send ID.");
  const { data, error } = await createSupabaseAdmin().from("email_send_queue").select("*").eq("user_id", userId).eq("id", id).maybeSingle();
  if (error || !data) throw new EmailServiceConflictError("Send status is unavailable. Refresh before sending again.");
  return view(await reconcileOutcome(data as QueueRow));
}
// Queue completion tracks provider acceptance. Later delivery events belong to the draft.
function submissionOutcome(draftState: string | undefined, sendFailed: boolean): "completed" | "failed" | "unknown" {
  if (draftState === "sent" || draftState === "delivered" || draftState === "bounced" || draftState === "complained") return "completed";
  if (sendFailed && (draftState === "draft" || draftState === "failed" || draftState === "rejected")) return "failed";
  return "unknown";
}
async function reconcileOutcome(row: QueueRow): Promise<QueueRow> {
  if (!["claimed", "unknown"].includes(row.state)) return row;
  const db = createSupabaseAdmin();
  const { data: draft, error } = await db.from("email_drafts").select("state").eq("user_id", row.user_id).eq("id", row.draft_id).maybeSingle();
  if (error || submissionOutcome(draft?.state, false) !== "completed") return row;
  const result = { ...row, state: "completed" as const, completed_at: row.completed_at ?? new Date().toISOString() };
  const { error: updateError } = await db.from("email_send_queue").update({ state: result.state, completed_at: result.completed_at }).eq("id", row.id).eq("user_id", row.user_id).in("state", ["claimed", "unknown"]);
  return updateError ? row : result;
}
export async function cancelQueuedEmailSend(userId: string, id: string) {
  if (!uuid.test(id)) throw new EmailServiceConflictError("Invalid send ID.");
  const { data, error } = await createSupabaseAdmin().rpc("om_cancel_email_send", { p_user_id: userId, p_id: id });
  if (error || !first(data)) throw new EmailServiceConflictError("The cancellation window has closed or the send status changed. Check Sent; do not resend.");
  return view(first(data)!);
}
/** Sends a held message now. The claim still refuses it if the draft changed since it was queued. */
export async function releaseHeldEmailSend(userId: string, id: string) {
  if (!uuid.test(id)) throw new EmailServiceConflictError("Invalid send ID.");
  const { data, error } = await createSupabaseAdmin().rpc("om_release_held_email_send", { p_user_id: userId, p_id: id });
  if (error || !first(data)) throw new EmailServiceConflictError("This send is no longer waiting. Refresh before sending again.");
  await processQueuedEmailSend(id);
  return getQueuedEmailSend(userId, id);
}
export async function processQueuedEmailSend(id: string) {
  if (!safeSendEnabled()) return;
  const db = createSupabaseAdmin();
  const { data, error } = await db.rpc("om_claim_queued_email_send", { p_id: id });
  if (error) throw new Error("Could not claim queued send.");
  const row = first(data);
  if (!row) return;
  let state: QueueRow["state"] = "unknown";
  try {
    await sendEmailDraft(row.user_id, row.draft_id, { afterSend: row.after_send, expectedUpdatedAt: row.expected_updated_at });
    state = "completed";
  } catch {
    // Once claimed, never retry automatically. Consult the existing send ledger.
    const { data: draft, error: readError } = await db.from("email_drafts").select("state").eq("user_id", row.user_id).eq("id", row.draft_id).maybeSingle();
    if (!readError) state = submissionOutcome(draft?.state, true);
  }
  const { error: writeError } = await db.from("email_send_queue").update({ state, completed_at: new Date().toISOString() }).eq("id", row.id).eq("user_id", row.user_id).in("state", ["claimed", "unknown"]);
  if (writeError) throw new Error("Send result could not be recorded. Do not retry automatically.");
}
export async function processDueEmailSends(limit = 3) {
  if (!safeSendEnabled()) return { processed: 0 };
  const db = createSupabaseAdmin();
  const { error: staleError } = await db.from("email_send_queue").update({ state: "unknown" }).eq("state", "claimed").lt("claimed_at", new Date(Date.now() - 5 * 60000).toISOString());
  if (staleError) throw new Error("Could not retain uncertain send outcomes.");
  const { data, error } = await db.from("email_send_queue").select("id").eq("state", "pending").lte("send_at", new Date().toISOString()).order("send_at").limit(Math.min(10, Math.max(1, limit)));
  if (error) throw new Error("Could not load due sends.");
  for (const row of data ?? []) await processQueuedEmailSend(row.id);
  return { processed: data?.length ?? 0 };
}
