import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseAdmin } from "./supabase-admin";
type SupabaseLike = Pick<SupabaseClient, "from">;
const actionableQueues = new Set(["needs_reply", "to_do"]);
type TriageSyncMessageRow = {
  id: string;
  gmail_thread_id?: string | null;
  received_at: string;
  triage_queue?: string | null;
  triage_disposition?: string | null;
};
/** Marks existing drafts stale after triage or thread changes without generating
 * replies or queuing model work. Draft bodies remain available for user review. */
export async function syncDraftFreshnessAfterTriage(
  userId: string,
  messageId: string,
  db: SupabaseLike = createSupabaseAdmin()
): Promise<void> {
  const message = (await checkedMaybe(
    db
      .from("email_messages")
      .select("id, gmail_thread_id, received_at, triage_queue, triage_disposition")
      .eq("user_id", userId)
      .eq("id", messageId)
      .maybeSingle()
  )) as TriageSyncMessageRow | null;
  if (!message) return;

  const now = new Date().toISOString();
  const actionable =
    actionableQueues.has(String(message.triage_queue ?? "")) &&
    message.triage_disposition !== "archived" &&
    message.triage_disposition !== "spam" &&
    message.triage_disposition !== "system_hidden";

  if (!actionable) {
    await checked(
      db
        .from("email_drafts")
        .update({ stale_reason: "queue_change", stale_at: now })
        .eq("user_id", userId)
        .eq("message_id", messageId)
        .eq("state", "draft")
        .is("stale_at", null)
    );
    return;
  }

  if (message.gmail_thread_id) {
    const olderThreadMessages = await checkedArray<{ id: string }>(
      db
        .from("email_messages")
        .select("id")
        .eq("user_id", userId)
        .eq("gmail_thread_id", message.gmail_thread_id)
        .lt("received_at", message.received_at)
        .neq("id", messageId)
    );
    const olderIds = olderThreadMessages.map((row) => row.id);
    if (olderIds.length > 0) {
      await checked(
        db
          .from("email_drafts")
          .update({ stale_reason: "thread_reply", stale_at: now })
          .eq("user_id", userId)
          .in("message_id", olderIds)
          .eq("state", "draft")
          .is("stale_at", null)
      );
    }
  }

}
async function checked<T>(query: PromiseLike<{ data: T | null; error: { message: string } | null }>) {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data;
}
async function checkedArray<T>(query: PromiseLike<{ data: T[] | null; error: { message: string } | null }>) {
  return ((await checked(query)) ?? []) as T[];
}
async function checkedMaybe<T>(query: PromiseLike<{ data: T | null; error: { message: string } | null }>) {
  return checked(query);
}
