import { MAX_INBOX_CATEGORY_TOKENS, resolveInboxCategorySelection, resolveInboxStatusSelection, visibleMailStatuses, type InboxQuery } from "@/lib/inbox-query";
export function cycleInboxChip(selections: string[], value: string) {
  if (selections.includes(value)) return selections.map(entry => entry === value ? "!" + value : entry);
  if (selections.includes("!" + value)) return selections.filter(entry => entry !== "!" + value);
  return [...selections, value];
}
export function inboxQueryForChipSelections(query: InboxQuery, statuses: string[], categories: string[]): InboxQuery {
  const workflows = resolveInboxStatusSelection(statuses);
  return { ...query, workflows, category: resolveInboxCategorySelection(workflows, categories) };
}
/**
 * Category picks with label ids (from an address) written as slugs, the form the sidebar and the
 * hidden-category list use, so a hidden category picked by id is still seen as picked.
 */
export function categoryPicksAsSlugs(categories: string[], labels: ReadonlyArray<{ id: string; slug: string }>) {
  const slugs = new Map(labels.map(label => [label.id, label.slug]));
  const next = categories.map(entry => {
    const negated = entry.startsWith("!");
    const slug = slugs.get(negated ? entry.slice(1) : entry);
    return slug ? (negated ? "!" : "") + slug : entry;
  });
  return next.some((entry, index) => entry !== categories[index]) ? next : categories;
}
/**
 * The selection the Inbox runs with. Mail statuses left out of the Inbox (keys "status:fyi") are
 * excluded while nothing is picked. Hidden categories (keys "category:<slug>") are excluded from
 * every selection that doesn't name them, so their mail stays out until the category itself is
 * picked. A search shows everything.
 */
export function withInboxLeaveOuts(statuses: string[], categories: string[], leftOut: ReadonlySet<string>, searching = false) {
  if (searching || !leftOut.size) return { statuses, categories };
  const keys = Array.from(leftOut).sort();
  const nothingPicked = !statuses.length && !categories.length;
  const statusTokens = nothingPicked ? keys.filter(key => key.startsWith("status:")).map(key => key.slice(7))
    .filter(status => visibleMailStatuses.some(visible => visible === status)).map(status => "!" + status) : [];
  // Leaving out every status would leave an empty Inbox; that is never what was meant.
  const leftStatuses = statusTokens.length >= visibleMailStatuses.length ? statuses : statusTokens.length ? statusTokens : statuses;
  const named = new Set(categories.map(entry => entry.replace(/^!/, "")));
  const hiddenCategories = keys.filter(key => key.startsWith("category:")).map(key => key.slice(9))
    .filter(slug => slug.length > 0 && !named.has(slug)).map(slug => "!" + slug);
  return { statuses: leftStatuses, categories: [...categories, ...hiddenCategories].slice(0, MAX_INBOX_CATEGORY_TOKENS) };
}
