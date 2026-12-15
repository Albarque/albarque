import type { EmailTriagePriority, InboxMessageListItem, InboxSort } from "./types";
export function compareInboxMessages(left: InboxMessageListItem, right: InboxMessageListItem, sort: InboxSort) {
  const segmentDelta = Number(right.isPinned === true) - Number(left.isPinned === true);
  if (segmentDelta !== 0) return segmentDelta;
  if (sort === "priority") {
    const priorityDelta = inboxPriorityRank(right.triage?.priority) - inboxPriorityRank(left.triage?.priority);
    if (priorityDelta !== 0) return priorityDelta;
  }
  return (right.conversationActivityAt ?? right.receivedAt).localeCompare(left.conversationActivityAt ?? left.receivedAt) || right.id.localeCompare(left.id);
}
export function inboxPriorityRank(priority?: EmailTriagePriority | null) {
  if (priority === "high") return 3;
  if (priority === "medium") return 2;
  if (priority === "low") return 1;
  return 0;
}
