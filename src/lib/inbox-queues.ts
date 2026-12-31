import { storedInboxWorkflows, type InboxQuery } from "./inbox-query";
import type { InboxViewCounts, MailStatus } from "./types";
export const processingQueues: MailStatus[] = ["suggestions", "important", "waiting", "fyi", "done"];
export const allInboxQueues: MailStatus[] = [...processingQueues, "spam", "trash"];
export function inboxQueueTotals(selected: MailStatus[], counts: InboxViewCounts | null, unreadCounts: InboxViewCounts | null, unreadOnly: boolean) {
  const scope = selected.length ? storedInboxWorkflows(selected) : allInboxQueues;
  const sum = (values: InboxViewCounts | null) => values ? scope.reduce((total, queue) => total + values[queue], 0) : null;
  return { matching: sum(unreadOnly ? unreadCounts : counts), unread: sum(unreadCounts) };
}

/** Count the whole selection, including pages the user has not loaded yet. */
export function inboxMatchingCount(
  query: InboxQuery,
  snapshot: { counts: InboxViewCounts; unreadCounts: InboxViewCounts },
) {
  if (!query.workflows.length) return 0;
  return inboxQueueTotals(query.workflows, snapshot.counts, snapshot.unreadCounts, query.unread).matching ?? 0;
}
