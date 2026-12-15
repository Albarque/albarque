import { storedInboxWorkflows } from "./inbox-query";
import type { InboxViewCounts, MailStatus } from "./types";
export const processingQueues: MailStatus[] = ["suggestions", "important", "waiting", "fyi", "done"];
export const allInboxQueues: MailStatus[] = [...processingQueues, "spam", "trash"];
export function inboxQueueTotals(selected: MailStatus[], counts: InboxViewCounts | null, unreadCounts: InboxViewCounts | null, unreadOnly: boolean) {
  const scope = selected.length ? storedInboxWorkflows(selected) : allInboxQueues;
  const sum = (values: InboxViewCounts | null) => values ? scope.reduce((total, queue) => total + values[queue], 0) : null;
  return { matching: sum(unreadOnly ? unreadCounts : counts), unread: sum(unreadCounts) };
}
