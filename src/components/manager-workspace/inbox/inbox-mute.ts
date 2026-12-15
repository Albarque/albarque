import type { EmailTriagePatch, EmailTriageV2, InboxMessageListItem } from "@/lib/types";
export type InboxMuteCommand = "mute" | "unmute";
type MuteTarget = Pick<InboxMessageListItem, "id" | "mutedAt" | "triage">;
/** The command that toggles mute: Unmute for a muted conversation, otherwise Mute. */
export function inboxMuteCommandFor(message: Pick<InboxMessageListItem, "mutedAt">): InboxMuteCommand {
  return message.mutedAt ? "unmute" : "mute";
}
/** Inbox and archived conversations can be muted; a muted one can always be unmuted. */
export function canToggleInboxMute(message: Pick<InboxMessageListItem, "mutedAt" | "triage">): boolean {
  const disposition = message.triage?.disposition;
  return Boolean(message.mutedAt) || disposition === "inbox" || disposition === "archived";
}
/** Muting an Inbox conversation archives it. */
export function inboxMuteArchives(message: Pick<InboxMessageListItem, "triage">, command: InboxMuteCommand): boolean {
  return command === "mute" && message.triage?.disposition === "inbox";
}
type SendEmailMessageCommand = (
  id: string,
  command: InboxMuteCommand,
  expectedUpdatedAt: string | undefined,
  fallbackMessage?: string,
) => Promise<{ message?: InboxMessageListItem; error?: string }>;
/**
 * Mutes or unmutes the whole conversation through the product API and returns
 * the updated message. The command defaults to the toggle for this message.
 */
export async function runInboxMuteCommand(
  send: SendEmailMessageCommand,
  message: MuteTarget,
  command: InboxMuteCommand = inboxMuteCommandFor(message),
): Promise<InboxMessageListItem> {
  const fallback = command === "mute" ? "Could not mute this conversation." : "Could not unmute this conversation.";
  const payload = await send(message.id, command, undefined, fallback);
  if (!payload.message) throw new Error(payload.error ?? fallback);
  return payload.message;
}
type UnmutedHead = Partial<Pick<InboxMessageListItem, "id" | "updatedAt" | "conversationHeadId">>;
/**
 * Undo for Mute. It unmutes the conversation and, when muting archived an Inbox
 * conversation, puts it back in the status it had before. The restore carries
 * the unmuted head's version, so a newer change by someone else wins.
 */
export async function undoInboxMute({ before, archived, unmute, restore }: {
  before: Pick<EmailTriageV2, "queue" | "disposition" | "priority" | "flags" | "reason" | "dueAt">;
  archived: boolean;
  unmute: () => Promise<unknown>;
  restore: (patch: EmailTriagePatch) => Promise<unknown>;
}): Promise<void> {
  const unmuted = await unmute() as UnmutedHead | undefined;
  if (!archived || !unmuted?.updatedAt) return;
  await restore({
    queue: before.queue, disposition: before.disposition, priority: before.priority, flags: before.flags,
    reason: before.reason, dueAt: before.dueAt ?? null,
    expectedUpdatedAt: unmuted.updatedAt, expectedConversationHeadId: unmuted.conversationHeadId ?? unmuted.id,
  });
}
