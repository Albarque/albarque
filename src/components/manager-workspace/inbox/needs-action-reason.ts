import type { InboxMessageListItem } from "@/lib/types";
import { mailStatusFor } from "@/lib/manual-triage-decision";
/** Why a conversation is in Needs action: a reply is owed, or there is a task to do. */
export type NeedsActionReason =
  | { kind: "reply" }
  | { kind: "todo"; task: string };
/**
 * The reason a list row shows for an open Needs action conversation.
 * The open request wins when present, because the conversation head may be a
 * later message that no longer carries the original ask.
 */
export function needsActionReason(
  message: Pick<InboxMessageListItem, "triage" | "openRequest">,
): NeedsActionReason | null {
  const status = mailStatusFor(message.triage);
  if (status === "done" || status === "spam" || status === "trash") return null;
  const request = message.openRequest
    ?? (status === "suggestions" ? { queue: message.triage.queue, suggestedAction: message.triage.suggestedAction } : null);
  if (!request) return null;
  if (request.queue === "needs_reply") return { kind: "reply" };
  if (request.queue !== "to_do") return null;
  return { kind: "todo", task: (request.suggestedAction ?? "").replace(/\s+/g, " ").trim() };
}
