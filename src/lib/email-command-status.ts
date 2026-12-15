import { mailStatusFor, patchForMailStatus, queuesForMailStatus } from "@/lib/manual-triage-decision";
import type { BulkEmailMessageAction, EmailMessageCommand, EmailTriagePatch, EmailTriageV2, MailStatus } from "@/lib/types";
/**
 * What a command does to a message's Mail status. The server applies these patches and the Inbox
 * predicts its optimistic change from them, so the two cannot disagree about where a message goes.
 */

/** A stored row may lack either field; a missing one reads as an Inbox FYI message, as the client fallback does. */
type CurrentTriage = { queue?: EmailTriageV2["queue"] | null; disposition?: EmailTriageV2["disposition"] | null };
const statusCommands = new Set<EmailMessageCommand>([
  "archive", "restore", "mark_fyi", "mark_suggestions", "mark_important", "mark_waiting", "mark_spam", "mark_trash", "not_spam",
]);
/** Commands that choose an Inbox status; on a conversation they also bring it back to the Inbox. */
const inboxStatusCommands = new Set<EmailMessageCommand>(["mark_suggestions", "mark_important", "mark_waiting", "mark_fyi"]);
/** Whether a command changes the Mail status, as opposed to a marker, snooze, mute or work-queue command. */
export function changesMailStatus(command: EmailMessageCommand) {
  return statusCommands.has(command);
}
/** The triage patch a status command applies, without the per-message conversation rule. */
export function patchForEmailMessageCommand(command: EmailMessageCommand): EmailTriagePatch {
  switch (command) {
    case "archive":
      return { ...patchForMailStatus("done"), reason: "User marked the email done." };
    case "restore":
      return {
        ...patchForMailStatus("important"),
        priority: "medium",
        reason: "User returned the email to Important."
      };
    case "mark_fyi":
      return {
        ...patchForMailStatus("fyi"),
        priority: "low",
        flags: [],
        dueAt: null,
        reason: "User moved the email to FYI."
      };
    case "mark_suggestions":
      return {
        ...patchForMailStatus("suggestions", "to_do"),
        priority: "medium",
        reason: "User moved the email to Suggestions."
      };
    case "mark_important":
      return {
        ...patchForMailStatus("important"),
        priority: "medium",
        reason: "User moved the email to Important."
      };
    case "mark_waiting":
      return { queue: queuesForMailStatus("waiting")[0], reason: "User marked the email as waiting on someone else." };
    case "mark_spam":
      return { ...patchForMailStatus("spam"), reason: "User marked the email as spam." };
    case "mark_trash":
      return { ...patchForMailStatus("trash"), reason: "User deleted the email from Albarque views." };
    case "not_spam":
      return { disposition: "inbox", reason: "User said this email is not spam." };
    case "permanent_delete":
      throw new Error("Permanent delete does not mutate email triage; it is a Gmail-side action.");
    case "flag":
    case "unflag":
    case "pin":
    case "unpin":
    case "snooze":
    case "unsnooze":
    case "mute":
    case "unmute":
      throw new Error("Marker commands do not mutate email triage.");
    case "add_to_work_queue":
    case "defer_work_queue":
    case "reactivate_work_queue":
    case "complete_work_queue":
    case "remove_from_work_queue":
      throw new Error("Work queue commands do not mutate email triage.");
  }
}
/**
 * The patch a status command applies to this message. Choosing an Inbox status for a conversation
 * brings it back to the Inbox, and keeps a reply-needed conversation in the reply queue.
 */
export function patchForEmailMessageCommandOn(command: EmailMessageCommand, current: CurrentTriage, options: { conversation?: boolean } = {}): EmailTriagePatch {
  const patch = patchForEmailMessageCommand(command);
  if (options.conversation && inboxStatusCommands.has(command)) {
    if (current.disposition !== "inbox") patch.disposition = "inbox";
    if (command === "mark_suggestions" && current.queue === "needs_reply") patch.queue = "needs_reply";
  }
  return patch;
}
/** The Mail status a message has after the command, or null when the command leaves the status alone. */
export function mailStatusAfterEmailCommand(command: EmailMessageCommand, current: CurrentTriage, options: { conversation?: boolean } = {}): MailStatus | null {
  if (!changesMailStatus(command)) return null;
  const patch = patchForEmailMessageCommandOn(command, current, options);
  return mailStatusFor({ queue: patch.queue ?? current.queue ?? "fyi", disposition: patch.disposition ?? current.disposition ?? "inbox" });
}
const bulkCommands: Partial<Record<BulkEmailMessageAction, EmailMessageCommand>> = {
  move_suggestions: "mark_suggestions",
  move_important: "mark_important",
  move_waiting: "mark_waiting",
  move_fyi: "mark_fyi",
  move_done: "archive",
  mark_spam: "mark_spam",
  delete: "mark_trash",
};
/** The status command a bulk action runs on each message, or null for read, marker, snooze and mute actions. */
export function emailCommandForBulkAction(action: BulkEmailMessageAction): EmailMessageCommand | null {
  return bulkCommands[action] ?? null;
}
/** The Mail status a bulk action gives an Inbox message, or null when it leaves the status alone. */
export function mailStatusAfterBulkAction(action: BulkEmailMessageAction): MailStatus | null {
  const command = emailCommandForBulkAction(action);
  return command ? mailStatusAfterEmailCommand(command, { queue: "review", disposition: "inbox" }) : null;
}
