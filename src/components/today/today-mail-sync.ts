import type { ProductTransport } from "@/lib/product-transport/types";
import type { InboxMessageListItem } from "@/lib/types";
import type { TodayInboxChange } from "./today-item-lifecycle";
/**
 * Done and Dismiss on Today settle the request in the User's own mail too.
 * Without this the request stayed under Needs action in Inbox, which only
 * ever grew. Restoring puts it back in the queue it came from.
 *
 * This is the adapter for the Inbox change a Today item transition returns.
 * It runs through the product transport's mailbox operations, so the memory
 * transport answers it in tests as the HTTP transport does in the product.
 */

export type RequestQueue = "needs_reply" | "to_do";
/** The mailbox operations an Inbox change needs. */
export type TodayInboxTransport = Pick<ProductTransport["mailMessages"], "runBulkMessageAction" | "reopenEmailInQueue">;
export const emailIdsOf = (message: Pick<InboxMessageListItem, "id" | "deliveryCopies">) =>
  [message.id, ...(message.deliveryCopies ?? []).map(copy => copy.id)];
export const requestQueueOf = (message: Pick<InboxMessageListItem, "triage">): RequestQueue =>
  message.triage.queue === "needs_reply" ? "needs_reply" : "to_do";
/** Moves the emails to Done. Never throws: Today already hides them, and the next sweep retries nothing it cannot see. */
export async function settleEmailsInInbox(mail: TodayInboxTransport, ids: string[]): Promise<boolean> {
  if (!ids.length) return true;
  try {
    const result = await mail.runBulkMessageAction({ action: "move_done", messageIds: ids });
    return !result.errors?.length;
  } catch {
    return false;
  }
}
/** Returns the emails to the queue they were in before they were settled. */
export async function reopenEmailsInInbox(mail: TodayInboxTransport, ids: string[], queue: RequestQueue = "to_do"): Promise<boolean> {
  const results = await Promise.all(ids.map(id => mail.reopenEmailInQueue(id, queue).then(() => true, () => false)));
  return results.every(Boolean);
}
/** Runs the Inbox change a Today item transition returned. Call it after the state update, never inside it. */
export function runTodayInboxChange(mail: TodayInboxTransport, change: TodayInboxChange | null): Promise<boolean> {
  if (!change) return Promise.resolve(true);
  return change.kind === "settle" ? settleEmailsInInbox(mail, change.emailIds) : reopenEmailsInInbox(mail, change.emailIds, change.queue);
}
