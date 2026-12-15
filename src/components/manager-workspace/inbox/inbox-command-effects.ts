import { appendEmailDraftSignature } from "@/lib/manual-email-drafting-preferences";
import type { EmailLabelWithCounts, EmailThreadItem, InboxMessageDetail, InboxMessageListItem, InboxViewCounts, MailStatus } from "@/lib/types";
import { emptyInboxCounts, type InboxPage } from "../inbox-cache";
import { getMessageTriage, inboxMessageDrafts } from "./inbox-fallback-projection";
import type { InboxBulkSelection } from "./inbox-types";
/**
 * What an Inbox command does to the lists the User is looking at, decided without React.
 * `InboxRouteSurface` still sequences the requests, rollbacks and toasts; this module answers the
 * questions it used to work out inline: which copies a read change reaches, where the selection goes
 * when a message leaves the list, how a saved message merges into a row, and how the unread counts move.
 */

/** The deliveries a read-state change reaches: every copy of a grouped message, or the message itself. */
export function readTargets(message: InboxMessageListItem): InboxMessageListItem[] {
  return message.deliveryCopies?.length
    ? message.deliveryCopies.map(copy => ({ ...message, ...copy, deliveryCopies: undefined,
        openedAt: copy.isUnread ? undefined : message.openedAt }))
    : [message];
}
export function bulkSelectionIncludes(selection: InboxBulkSelection, messageId: string) {
  return selection.mode === "query" ? !selection.excludedIds.has(messageId) : selection.ids.has(messageId);
}
/** The message ids a bulk read request reports as not updated, whether it failed or was skipped. */
export function notUpdatedMessageIds(result: { errors?: Array<{ messageId: string }>; skipped?: string[] }) {
  return new Set([...(result.errors ?? []).map(error => error.messageId), ...(result.skipped ?? [])]);
}
/**
 * Where the selection goes when messages leave the list: unchanged unless the selected message is
 * among them, then the first message that stays, or `null` when none does.
 */
export function selectionAfterRemoval(messages: InboxMessageListItem[], selectedId: string | null, removedIds: ReadonlySet<string>) {
  if (!selectedId || !removedIds.has(selectedId)) return selectedId;
  return messages.find(message => !removedIds.has(message.id))?.id ?? null;
}
/** Where the selection goes when one row drops out in place: the row after it, else the row before. */
export function neighbourSelection(messages: InboxMessageListItem[], removedId: string) {
  const index = messages.findIndex(message => message.id === removedId);
  return messages[index + 1]?.id ?? messages[index - 1]?.id ?? null;
}
/** Moves the unread count of every category the message carries; the same array comes back when it carries none. */
export function adjustCategoryUnread(labels: EmailLabelWithCounts[], message: InboxMessageListItem, delta: number) {
  const applied = new Set((message.triage?.labels ?? [])
    .filter(label => label.assignmentState === undefined || label.assignmentState === "applied")
    .map(label => label.id));
  if (applied.size === 0) return labels;
  return labels.map(label => applied.has(label.id)
    ? { ...label, counts: { ...label.counts, unread: label.counts.unread + delta } }
    : label);
}
/** Merges the saved result of a status command into a row or open message, keeping its own labels. */
export function reconcileCommandResult<T extends InboxMessageListItem>(current: T, updated: InboxMessageListItem, headId: string): T {
  const { labels, suggestedLabels, dismissedLabels } = getMessageTriage(current);
  return { ...current, conversationHeadId: headId,
    workflowState: updated.workflowState, updatedAt: updated.updatedAt,
    triage: { ...getMessageTriage(updated), labels, suggestedLabels, dismissedLabels } };
}
/** Merges saved label changes into a row or open message; a conversation member keeps its own timestamp. */
export function reconcileSavedLabels<T extends InboxMessageListItem>(current: T, saved: Parameters<typeof getMessageTriage>[0]): T {
  const { labels, suggestedLabels, dismissedLabels } = getMessageTriage(saved);
  const triage = getMessageTriage(current);
  const updatedAt = current.conversationHeadId && current.conversationHeadId !== current.id
    ? triage.updatedAt : getMessageTriage(saved).updatedAt;
  return { ...current, updatedAt, triage: { ...triage, updatedAt, labels, suggestedLabels, dismissedLabels } };
}
/**
 * Applies a change to the drafts of an open message and brings the conversation shown with it into
 * line: a draft that changed is rewritten in the thread, a draft that is gone drops out of it, and a
 * draft that belongs to another message of the conversation is left alone.
 */
export function reconcileMessageDrafts(
  current: InboxMessageDetail,
  update: (message: InboxMessageDetail) => InboxMessageDetail,
): InboxMessageDetail {
  const next = update(current);
  const ownedDraftIds = new Set(inboxMessageDrafts(current).map(draft => draft.id));
  const drafts = new Map(inboxMessageDrafts(next).map(draft => [draft.id, draft]));
  function reconcileItem<T extends EmailThreadItem>(item: T): T[] {
    // A conversation may include drafts belonging to other source messages.
    if (item.kind !== "draft" || !ownedDraftIds.has(item.id)) return [item];
    const draft = drafts.get(item.id);
    if (!draft) return [];
    return [{ ...item, subject: draft.subject, state: draft.state,
      bodyText: appendEmailDraftSignature(draft.suggestedReply, draft.composeSignature),
      bodyHtml: undefined, toEmails: draft.toEmails ?? [draft.toEmail],
      ccEmails: draft.ccEmails, bccEmails: draft.bccEmails,
      attachments: draft.attachments, occurredAt: draft.updatedAt }];
  }
  return { ...next, thread: (current.thread ?? []).flatMap(reconcileItem),
    ...(current.conversation ? { conversation: { ...current.conversation,
      messages: current.conversation.messages.flatMap(reconcileItem) } } : {}),
  };
}
export type BulkReadContext = {
  selection: InboxBulkSelection;
  markUnread: boolean;
  /** The statuses the current view covers, for a selection that spans the whole query. */
  viewStatuses: MailStatus[];
  /** Every status that has an unread count. */
  allStatuses: MailStatus[];
};
/**
 * Applies a bulk read or unread change to one cached page. `navigationDelta` collects how far the
 * navigation counts move; only the page the User is looking at, whose counts are exact, adds to it.
 */
export function applyBulkReadToPage(
  page: InboxPage,
  exactActiveCount: boolean,
  context: BulkReadContext,
  navigationDelta: InboxViewCounts,
  openedAt: string | undefined,
): InboxPage {
  const { selection, markUnread } = context;
  const changedLoadedCounts = emptyInboxCounts();
  const messages = page.messages.map(message => {
    if (!bulkSelectionIncludes(selection, message.id) || message.isUnread === markUnread) return message;
    changedLoadedCounts[message.workflowState] += 1;
    if (exactActiveCount) navigationDelta[message.workflowState] += markUnread ? 1 : -1;
    return { ...message, isUnread: markUnread, openedAt };
  });
  const unreadCounts = { ...page.unreadCounts };
  if (exactActiveCount && selection.mode === "query") {
    for (const workflow of context.viewStatuses) {
      const excluded = page.messages.filter(message => message.workflowState === workflow && selection.excludedIds.has(message.id));
      const excludedUnread = excluded.filter(message => message.isUnread).length;
      unreadCounts[workflow] = markUnread
        ? Math.max(0, page.counts[workflow] - excluded.length + excludedUnread)
        : excludedUnread;
    }
  } else {
    for (const workflow of context.allStatuses) {
      unreadCounts[workflow] = Math.max(0, unreadCounts[workflow] + (markUnread ? changedLoadedCounts[workflow] : -changedLoadedCounts[workflow]));
    }
  }
  return { ...page, messages, unreadCounts };
}
/**
 * Moves the navigation unread counts after a bulk read change. A selection that spans the whole
 * query reaches rows that are not loaded, so its effect is worked out from the page's totals.
 */
export function navigationCountsAfterBulkRead(
  current: InboxViewCounts,
  loadedDelta: InboxViewCounts,
  pageBefore: InboxPage,
  context: BulkReadContext,
): InboxViewCounts {
  const { selection, markUnread } = context;
  const delta = { ...loadedDelta };
  if (selection.mode === "query") {
    for (const workflow of context.viewStatuses) {
      const excluded = pageBefore.messages.filter(message => message.workflowState === workflow && selection.excludedIds.has(message.id));
      const excludedUnread = excluded.filter(message => message.isUnread).length;
      const selectedUnread = Math.max(0, pageBefore.unreadCounts[workflow] - excludedUnread);
      const selected = Math.max(0, pageBefore.counts[workflow] - excluded.length);
      const selectedRead = Math.max(0, selected - selectedUnread);
      delta[workflow] = markUnread ? selectedRead : -selectedUnread;
    }
  }
  const next = { ...current };
  for (const view of Object.keys(next) as MailStatus[]) next[view] = Math.max(0, next[view] + delta[view]);
  return next;
}
