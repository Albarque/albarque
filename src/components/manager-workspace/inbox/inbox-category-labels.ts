import type { EmailLabelSummary, EmailLabelWithCounts, InboxMessageListItem } from "@/lib/types";
import { getCachedInboxLabels, warmInboxLabels, type InboxApis } from "../inbox-cache";
import type { InboxReadState } from "../inbox-read-state";
/**
 * Brings the category labels (with their counts) up to date: the cached ones at once, then the
 * fresh ones, unless a read change landed meanwhile and the counts would be stale. Skipped while a
 * read save is in flight. A failed refresh keeps the last labels.
 */
export async function refreshCategoryLabels(
  apis: InboxApis,
  userId: string,
  readState: InboxReadState,
  setLabels: (labels: EmailLabelWithCounts[]) => void,
) {
  if (readState.pending.size > 0) return;
  const revision = readState.revision;
  const cached = getCachedInboxLabels(userId);
  if (cached) setLabels(cached);
  try {
    const labels = await warmInboxLabels(apis, userId);
    if (readState.active && readState.revision === revision) setLabels(labels);
  } catch {
    // Keep the last available category counts if the refresh fails.
  }
}
/** The labels a message can be given: active, visible custom labels and the built-in ones, pinned first. */
export function availableInboxLabels(categoryLabels: EmailLabelWithCounts[], messages: InboxMessageListItem[]) {
  const byId = new Map<string, EmailLabelSummary>();
  for (const label of categoryLabels) {
    if (label.kind !== "custom" || (label.status === "active" && !label.isHidden)) byId.set(label.id, label);
  }
  for (const message of messages) {
    for (const label of message.triage?.labels ?? []) {
      if (label.status === "active" && !label.isHidden) byId.set(label.id, label);
    }
  }
  return Array.from(byId.values()).sort(
    (a, b) => Number(b.isPinned) - Number(a.isPinned) || a.name.localeCompare(b.name),
  );
}
