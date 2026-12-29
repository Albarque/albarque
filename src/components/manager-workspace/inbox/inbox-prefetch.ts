import { MAX_INBOX_CATEGORIES, visibleMailStatuses, type InboxQuery } from "@/lib/inbox-query";
import { cycleInboxChip, inboxEffectivePicks, inboxQueryForChipSelections, sortingKey } from "@/lib/inbox-view-selection";
import type { EmailLabelSummary } from "@/lib/types";
import { inboxCacheKey } from "../inbox-cache";
import { nextFolderSelection } from "./inbox-folder-nav";

export function inboxPrefetchQuery(active: InboxQuery, statuses: string[], categories: string[], leftOut: ReadonlySet<string>) {
  const next = inboxEffectivePicks({ statuses, categories }, leftOut, active.q);
  return inboxQueryForChipSelections(active, next.statuses, next.categories);
}

/** Warm the same selections a click will make, including the leave-outs restored by a reset. */
export function candidateInboxPrefetchQueries(
  active: InboxQuery,
  statuses: string[],
  categories: string[],
  labels: Pick<EmailLabelSummary, "kind" | "slug" | "isPinned">[],
  leftOut: ReadonlySet<string>,
  sidebar: boolean,
) {
  const pick = (current: string[], value: string) => sidebar ? nextFolderSelection(current, value, false) : cycleInboxChip(current, value);
  const selected = (current: string[], value: string) => current.includes(value) || current.includes("!" + value);
  const custom = labels.filter(label => label.kind === "custom" && !leftOut.has(sortingKey("category", label.slug)));
  const previewUnpinned = sidebar && !custom.some(label => label.isPinned);
  const categoryOrder = custom.filter(label => selected(categories, label.slug) ||
    (categories.length < MAX_INBOX_CATEGORIES && (label.isPinned || previewUnpinned)));
  const queries: InboxQuery[] = [];
  const seen = new Set([inboxCacheKey(active)]);
  function add(nextStatuses: string[], nextCategories: string[]) {
    const query = inboxPrefetchQuery(active, nextStatuses, nextCategories, leftOut);
    const key = inboxCacheKey(query);
    if (seen.has(key)) return;
    seen.add(key);
    queries.push(query);
  }

  add([], categories);
  add(statuses, []);
  add([], []);
  for (const [index, status] of visibleMailStatuses.entries()) {
    add(pick(statuses, status), categories);
    const label = categoryOrder[index];
    if (label) add(statuses, pick(categories, label.slug));
  }
  return queries.slice(0, 8);
}
