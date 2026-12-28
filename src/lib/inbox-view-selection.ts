import { MAX_INBOX_CATEGORY_TOKENS, importLegacyInboxExclusions, inboxAccountScope, regularMailStatuses, resolveInboxCategorySelection, resolveInboxStatusSelection, splitLegacyStatusTokens, visibleInboxSelection, visibleMailStatuses, type InboxQuery } from "./inbox-query";
import type { EmailLabelSummary, EmailTriageFlag, EmailTriagePriority, InboxSort, MailStatus } from "./types";
/**
 * Inbox view selection: which mail the Inbox shows. One module owns the user's current pick of
 * mail statuses and categories, the "only this" view and Back, what is left out of the plain Inbox,
 * the mailbox, how all of it is written to and read from the address, the picks saved per account,
 * and the query the Inbox runs for it. It has no React in it. The Inbox page and the sidebar both go
 * through it; the hooks that follow its session state are in `use-inbox-view-selection`.
 *
 * Picks are chips: "fyi" shows a status, "!fyi" leaves it out; categories work the same way by slug.
 */
export type InboxPicks = { statuses: string[]; categories: string[] };

// ---------------------------------------------------------------------------------------------
// Picks

/** A chip's next state on a click: picked, then left out ("!value"), then not picked. */
export function cycleInboxChip(selections: string[], value: string) {
  if (selections.includes(value)) return selections.map(entry => entry === value ? "!" + value : entry);
  if (selections.includes("!" + value)) return selections.filter(entry => entry !== "!" + value);
  return [...selections, value];
}
/** Status picks without the Spam and Trash folders, which are mailboxes rather than picks. */
export function withoutMailFolders(statuses: string[]) {
  return statuses.filter(value => value !== "spam" && value !== "trash");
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
/** The picks the Inbox runs with: leave-outs apply unless something is searched. */
export function inboxEffectivePicks(picks: InboxPicks, leftOut: ReadonlySet<string>, search: string): InboxPicks {
  return withInboxLeaveOuts(picks.statuses, picks.categories, leftOut, search.trim().length > 0);
}

// ---------------------------------------------------------------------------------------------
// The query

/** `query` with its statuses and categories taken from picks, as a chip click would make it. */
export function inboxQueryForChipSelections(query: InboxQuery, statuses: string[], categories: string[]): InboxQuery {
  const workflows = resolveInboxStatusSelection(statuses);
  return { ...query, workflows, category: resolveInboxCategorySelection(workflows, categories) };
}
/** The mail statuses listed: the Spam or Trash folder when one is shown, otherwise the effective picks'. */
export function inboxMailStatuses(specialWorkflow: MailStatus | null, effective: InboxPicks): MailStatus[] {
  return specialWorkflow ? [specialWorkflow] : resolveInboxStatusSelection(effective.statuses);
}
export type InboxViewFilters = {
  accountIds: string[];
  /** The Snoozed or Muted view, which list their conversations from every section, Archived included. */
  snoozed: boolean;
  muted: boolean;
  flag: EmailTriageFlag | "all";
  flagged: boolean;
  unread: boolean;
  priority: EmailTriagePriority | "all";
  q: string;
  sort: InboxSort;
};
/** The query the Inbox runs for its mail statuses (`inboxMailStatuses`), effective picks and filters. */
export function inboxViewQuery(mailStatuses: MailStatus[], effective: InboxPicks, filters: InboxViewFilters): InboxQuery {
  const everySection = filters.snoozed || filters.muted;
  return {
    ...inboxAccountScope(filters.accountIds),
    workflows: everySection ? regularMailStatuses : mailStatuses,
    includeOutgoing: true,
    conversations: true,
    category: everySection ? [] : resolveInboxCategorySelection(mailStatuses, effective.categories),
    ...(filters.snoozed ? { snoozed: true } : {}),
    ...(filters.muted ? { muted: true } : {}),
    flag: filters.flag,
    flagged: filters.flagged,
    unread: filters.unread,
    priority: filters.priority,
    q: filters.q,
    sort: filters.sort,
  };
}
/**
 * The query search tools start from: what the user picked. The Inbox's own leave-outs ("!slug" for
 * hidden categories) would otherwise become explicit filters in a search, and in a saved search.
 */
export function inboxSearchToolsQuery(query: InboxQuery, pickedCategories: string[], effective: InboxPicks): InboxQuery {
  const picked = new Set(pickedCategories);
  const generated = new Set(effective.categories.filter(value => !picked.has(value)));
  return generated.size ? { ...query, category: query.category.filter(value => !generated.has(value)) } : query;
}

// ---------------------------------------------------------------------------------------------
// Mailbox

export type InboxMailboxView = "inbox" | "snoozed" | "muted" | "drafts" | "sent" | "spam" | "trash";
/** A Spam or Trash folder asked for the older way, as a `workflow` parameter. */
export function legacyInboxMailbox(params: { getAll(key: string): string[] }) {
  return params.getAll("workflow").find(value => value === "spam" || value === "trash");
}
/** The mailbox the Inbox shows for the `mailbox` parameter and a legacy folder workflow. */
export function inboxMailboxView(requested: string | null, legacy: string | undefined) {
  const mailboxView: InboxMailboxView = requested === "drafts" || requested === "sent" || requested === "spam" || requested === "trash" || requested === "snoozed" || requested === "muted"
    ? requested : legacy === "spam" || legacy === "trash" ? legacy : "inbox";
  return {
    mailboxView,
    outboundView: mailboxView === "drafts" || mailboxView === "sent" ? mailboxView : null,
    specialWorkflow: mailboxView === "spam" || mailboxView === "trash" ? mailboxView : null,
    /** Snoozed conversations only; they return to Inbox at their chosen time. */
    snoozedView: mailboxView === "snoozed",
    /** Muted conversations only, archived or not; unmuting one removes it from the view. */
    mutedView: mailboxView === "muted",
  };
}

// ---------------------------------------------------------------------------------------------
// The address

export type InboxParamUpdates = Record<string, string | string[] | null>;
/** The Inbox's own parameters, in the order the address lists them; any others follow in their own order. */
const CANONICAL_PARAMS = ["workflow", "excludeWorkflow", "mailView", "category", "priority", "flag", "flagged", "unread", "q", "sort", "refine", "categoryPicker"];
/**
 * The Inbox address after `updates`, the one writer of the Inbox page's address. A list replaces a
 * parameter's values (deduped, empty entries dropped) unless it is already the same; null, "" and
 * "all" remove a parameter; a string sets it.
 */
export function canonicalInboxHref(pathname: string, search: string, updates: InboxParamUpdates) {
  const next = new URLSearchParams(search);
  for (const [key, value] of Object.entries(updates)) {
    if (Array.isArray(value)) {
      const existing = next.getAll(key);
      const desired = Array.from(new Set(value.filter((entry) => Boolean(entry))));
      const same = existing.length === desired.length && existing.every((entry, index) => entry === desired[index]);
      if (!same) {
        next.delete(key);
        for (const entry of desired) next.append(key, entry);
      }
    } else if (value === null || value === "all" || value === "") {
      next.delete(key);
    } else {
      next.set(key, value);
    }
  }
  const ordered = new URLSearchParams();
  for (const key of CANONICAL_PARAMS) {
    for (const value of next.getAll(key)) ordered.append(key, value);
  }
  next.forEach((value, key) => {
    if (!CANONICAL_PARAMS.includes(key)) ordered.append(key, value);
  });
  const query = ordered.toString();
  return query ? `${pathname}?${query}` : pathname;
}
export type InboxAddressState = {
  picks: InboxPicks;
  /** A legacy Spam or Trash `workflow`, kept in the address until a mailbox is asked for. */
  legacyMailbox: string | undefined;
  requestedMailbox: string | null;
  priority: EmailTriagePriority | "all";
  flag: EmailTriageFlag | "all";
  flagged: boolean;
  unread: boolean;
  q: string;
  sort: InboxSort;
};
/** The address updates that write the Inbox's picks and filters, and drop the older spellings. */
export function inboxSelectionParams(state: InboxAddressState): InboxParamUpdates {
  const { statuses, categories } = state.picks;
  return {
    workflow: state.legacyMailbox && !state.requestedMailbox ? [state.legacyMailbox] : statuses.filter(value => !value.startsWith("!")),
    excludeWorkflow: statuses.filter(value => value.startsWith("!")).map(value => value.slice(1)),
    mailView: null,
    view: null,
    action: null,
    priority: state.priority,
    flag: state.flag,
    flagged: state.flagged ? "true" : null,
    unread: state.unread ? "true" : null,
    category: categories,
    q: state.q,
    sort: state.sort === "newest" ? null : state.sort,
    label: null,
  };
}
/** The address updates of a mailbox switch. A legacy folder address is rewritten as the picks. */
export function inboxMailboxParams(view: InboxMailboxView, legacyMailbox: string | undefined, statuses: string[]): InboxParamUpdates {
  return {
    mailbox: view === "inbox" ? null : view,
    ...(legacyMailbox ? { workflow: withoutMailFolders(statuses.filter(value => !value.startsWith("!"))) } : {}),
    message: null,
    refine: null,
  };
}
/** The address updates of an Inbox account filter (`inboxChipStorageKey`'s account key; "" for all). */
function inboxAccountParams(accountKey: string): InboxParamUpdates {
  return accountKey ? { accountId: accountKey.split(",") } : {};
}
/**
 * The address that opens the Inbox on picks, as the sidebar writes it off the Inbox page: the same
 * canonical form the Inbox page writes (`canonicalInboxHref`), so each view has one address. The
 * account filter (`accountKey`, "" for all accounts) stays in the address.
 */
export function inboxSelectionHref(statuses: string[], categories: string[], accountKey = "") {
  return canonicalInboxHref("/inbox", "", {
    workflow: statuses.filter(value => !value.startsWith("!")),
    excludeWorkflow: statuses.filter(value => value.startsWith("!")).map(value => value.slice(1)),
    category: categories,
    ...inboxAccountParams(accountKey),
  });
}
/**
 * The address that opens the Inbox on a search, as the sidebar writes it for a mailbox folder,
 * with `q` encoded as the Inbox page writes it (form encoding, `+` for spaces).
 */
export function inboxSearchHref(q: string, accountKey = "") {
  return canonicalInboxHref("/inbox", "", { q, ...inboxAccountParams(accountKey) });
}
/** Whether an address picks statuses or categories itself, so saved picks don't apply. */
export function hasInboxFilterParams(params: { has: (key: string) => boolean }) {
  return ["mailView", "workflow", "excludeWorkflow", "view", "category", "label"]
    .some((key) => params.has(key));
}
/** The older `mailView=inbox` address: the statuses that need attention. */
const attentionStatuses: MailStatus[] = ["suggestions", "important"];
/**
 * The picks the Inbox opens with: saved picks once they are migrated, otherwise the address's,
 * read from `query` (`readInboxQueryParams`) and the older `mailView` and `excludeWorkflow` spellings.
 */
export function initialInboxPicks(params: { get(key: string): string | null; getAll(key: string): string[] }, query: InboxQuery,
  saved: SavedInboxPicks | null | undefined): InboxPicks {
  const migrated = migratedInboxPicks(saved);
  if (migrated) return migrated;
  const mailView = params.get("mailView");
  return {
    statuses: visibleInboxSelection([
      ...(mailView === "following" ? ["fyi"] :
        mailView === "inbox" && !query.workflows.length ? attentionStatuses :
        withoutMailFolders(query.workflows)),
      ...params.getAll("excludeWorkflow").filter(value => visibleMailStatuses.some(status => status === value)).map(value => "!" + value),
    ]),
    categories: query.category,
  };
}

// ---------------------------------------------------------------------------------------------
// Picks saved per user and account scope

/** Where saved picks are kept: localStorage in the browser; tests pass their own. */
export type InboxSelectionStorage = Pick<Storage, "getItem" | "setItem">;
const browserStorage = (): InboxSelectionStorage => window.localStorage;
export type SavedInboxPicks = InboxPicks & {
  /** Saved after hidden categories moved into the picks; earlier entries still need that migration. */
  categoryDefaultsMigrated: boolean;
};
/** The storage key of the picks for a user and an account scope (sorted account ids, comma-joined; "" for all). */
export function inboxChipStorageKey(userId: string, accountKey: string) {
  return "om-inbox-chips:" + userId + ":" + accountKey;
}
export function readInboxChipSelections(userId: string, accountKey: string, storage: () => InboxSelectionStorage = browserStorage): SavedInboxPicks | null {
  try {
    const raw = storage().getItem(inboxChipStorageKey(userId, accountKey));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { statuses?: unknown; categories?: unknown; categoryDefaultsMigrated?: unknown };
    if (Array.isArray(parsed.statuses) && Array.isArray(parsed.categories)) {
      return {
        categoryDefaultsMigrated: parsed.categoryDefaultsMigrated === true,
        statuses: parsed.statuses.filter((value: unknown): value is string => typeof value === "string"),
        categories: parsed.categories.filter((value: unknown): value is string => typeof value === "string"),
      };
    }
  } catch {
    // Browser storage may be unavailable.
  }
  return null;
}
export function saveInboxChipSelections(userId: string, accountKey: string, statuses: string[], categories: string[],
  storage: () => InboxSelectionStorage = browserStorage) {
  try {
    storage().setItem(inboxChipStorageKey(userId, accountKey), JSON.stringify({
      statuses: withoutMailFolders(statuses),
      categories,
      categoryDefaultsMigrated: true,
    }));
  } catch {
    // Selections still work for the current session.
  }
}
/** Saved picks as the Inbox shows them, or null while they still need migrating. */
export function migratedInboxPicks(saved: SavedInboxPicks | null | undefined): InboxPicks | null {
  return saved?.categoryDefaultsMigrated ? { statuses: visibleInboxSelection(saved.statuses), categories: saved.categories } : null;
}
/**
 * The picks once Inbox preferences are read at startup: saved picks, else the current ones, else the
 * filters stored on the server; categories migrated by the server, or with legacy exclusions added
 * from the category settings. `save` says whether the result is to be saved as migrated.
 */
export function startupInboxPicks({ saved, current, filters, migratedCategories, labels }: {
  saved: SavedInboxPicks | null;
  current: InboxPicks;
  filters: string[] | null | undefined;
  migratedCategories: string[] | undefined;
  labels: EmailLabelSummary[] | null;
}): InboxPicks & { save: boolean } {
  const persisted = splitLegacyStatusTokens(filters ?? []);
  const statuses = saved?.statuses ?? (current.statuses.length ? current.statuses : persisted.statuses);
  const existingCategories = saved?.categories ?? (current.categories.length ? current.categories : persisted.categories);
  const categories = migratedCategories ?? (labels ? importLegacyInboxExclusions(existingCategories, labels) : existingCategories);
  return { statuses, categories, save: Boolean(migratedCategories || labels) };
}
/** The picks on switching to another account scope: its saved ones, migrated with `labels` when given. */
export function accountInboxPicks(saved: SavedInboxPicks | null, labels: EmailLabelSummary[] | null): InboxPicks & { save: boolean } {
  const statuses = saved?.statuses ?? [];
  const categories = saved?.categories ?? [];
  return labels ? { statuses, categories: importLegacyInboxExclusions(categories, labels), save: true } : { statuses, categories, save: false };
}

// ---------------------------------------------------------------------------------------------
// Leave-outs and hidden sidebar entries, remembered on this device

/** A set of strings kept in localStorage on this device, one per line, that components follow. */
export type InboxDeviceList = { read(): string; subscribe(listener: () => void): () => void };
function deviceSetStore(key: string) {
  const listeners = new Set<() => void>();
  let value: string | null = null;
  const read = () => {
    if (value !== null) return value;
    try {
      value = window.localStorage.getItem(key) ?? "";
    } catch {
      value = "";
    }
    return value;
  };
  return {
    read,
    set(entry: string, present: boolean) {
      const current = new Set(read().split("\n").filter(Boolean));
      if (present) current.add(entry); else current.delete(entry);
      value = Array.from(current).sort().join("\n");
      try {
        window.localStorage.setItem(key, value);
      } catch {
        // Still applies for this session.
      }
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    reset() {
      value = null;
    },
  };
}
/** The entry for a mail status or category in the hidden and left-out lists. */
export function sortingKey(kind: "status" | "category", value: string) {
  return `${kind}:${value}`;
}
/** Mail statuses and categories hidden from the sidebar. */
const hiddenSorting = deviceSetStore("albarque.sidebar.hiddenSorting");
/**
 * Mail statuses and categories left out of the plain Inbox (no status or category picked and no
 * search). Picking one still shows its mail.
 */
const inboxLeftOut = deviceSetStore("albarque.inbox.leftOut");
export const hiddenSortingList: InboxDeviceList = hiddenSorting;
export const inboxLeftOutList: InboxDeviceList = inboxLeftOut;
export function setSortingHidden(key: string, hidden: boolean) {
  hiddenSorting.set(key, hidden);
}
export function setLeftOutOfInbox(key: string, leftOut: boolean) {
  inboxLeftOut.set(key, leftOut);
}
/**
 * Hides a category from the Inbox: its mail leaves the Inbox and its counts unless the category
 * itself is picked, and it moves to the Hidden group at the end of Categories.
 */
export function setCategoryHidden(slug: string, hidden: boolean) {
  const key = sortingKey("category", slug);
  inboxLeftOut.set(key, hidden);
  if (!hidden) hiddenSorting.set(key, false);
}
/**
 * Keys (sortingKey) of the mail statuses and categories left out of the Inbox. A category hidden
 * from the sidebar before categories could be hidden from the Inbox counts as left out too.
 */
export function inboxLeftOutKeys(leftOut: ReadonlySet<string>, hidden: ReadonlySet<string>): ReadonlySet<string> {
  const hiddenCategories = Array.from(hidden).filter(key => key.startsWith("category:"));
  return hiddenCategories.length ? new Set([...leftOut, ...hiddenCategories]) : leftOut;
}

// ---------------------------------------------------------------------------------------------
// Session state the Inbox page and the sidebar share

function sessionValue<T>(initial: T) {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next: T) {
      if (value === next) return;
      value = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    reset() {
      value = initial;
    },
  };
}
function requestChannel<T>() {
  const listeners = new Set<(request: T) => void>();
  return {
    /** Hands a request to every listener. Returns whether one took it. */
    request(request: T) {
      for (const listener of listeners) listener(request);
      return listeners.size > 0;
    },
    listen(listener: (request: T) => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

/**
 * "Only this": one category shown by itself, with the picks it replaced, so Back can restore them.
 * Kept for this session only.
 */
export type InboxOnlyView = {
  category: string;
  before: InboxPicks;
  /** The user and Inbox account scope the picks belong to ("<user>|<accounts>"); Back applies only there. */
  accountKey: string;
};
const onlyView = sessionValue<InboxOnlyView | null>(null);
/** The scope "only this" picks belong to: the signed-in user and the account filter together. */
export function inboxOnlyViewScope(userId: string, accountKey: string) {
  return `${userId}|${accountKey}`;
}
export const getInboxOnlyView = onlyView.get;
export const setInboxOnlyView = onlyView.set;
export const subscribeInboxOnlyView = onlyView.subscribe;
/** Shows one category by itself. Switching from one "only this" to another keeps the picks from before the first. */
export function showOnlyInboxCategory(scope: string, category: string, before: InboxPicks) {
  const current = onlyView.get();
  const kept = current?.accountKey === scope ? current.before : null;
  onlyView.set({ category, before: kept ?? before, accountKey: scope });
}
/** Leaves "only this". Returns the picks to restore, which belong to `scope` only; another scope drops them. */
export function backFromOnlyInboxCategory(scope: string): InboxPicks | null {
  const view = onlyView.get();
  if (!view) return null;
  onlyView.set(null);
  return view.accountKey === scope ? view.before : null;
}

/**
 * The picks from before the last click on a sidebar category. The first click of a double-click
 * already changes them, and may open the Inbox, which replaces the sidebar list, so they are kept
 * here rather than in the list.
 */
let picksBeforeClick: { at: number; statuses: string[]; categories: string[] } | null = null;
export function setPicksBeforeClick(picks: InboxPicks) {
  picksBeforeClick = { at: Date.now(), ...picks };
}
/** The picks from before a click in the last 5 s (Windows' longest double-click time), or null. */
export function recentPicksBeforeClick(): InboxPicks | null {
  if (!picksBeforeClick || Date.now() - picksBeforeClick.at > 5000) return null;
  return { statuses: picksBeforeClick.statuses, categories: picksBeforeClick.categories };
}

/**
 * The mailbox the Inbox page is showing (sent, drafts…), or null for the Inbox itself and off the
 * Inbox page, so the sidebar can mark it. The Inbox page publishes it.
 */
const shownMailbox = sessionValue<string | null>(null);
export const getSidebarMailbox = shownMailbox.get;
export const setSidebarMailbox = shownMailbox.set;
export const subscribeSidebarMailbox = shownMailbox.subscribe;
/**
 * The account filter of the Inbox page while it is showing (`inboxChipStorageKey`'s account key),
 * and "" (all accounts) off it, where the Inbox opens on all accounts. The sidebar's picks, saved
 * picks and "only this" use it as their account scope, as the Inbox page does. The Inbox page publishes it.
 */
const shownAccounts = sessionValue("");
export const getSidebarInboxAccounts = shownAccounts.get;
export const setSidebarInboxAccounts = shownAccounts.set;
export const subscribeSidebarInboxAccounts = shownAccounts.subscribe;

/**
 * A mail status and category selection picked in the sidebar outside the Inbox page. `q`, when
 * present, replaces the Inbox search too (a mailbox folder is opened as a search).
 */
export type InboxSelectionRequest = InboxPicks & { q?: string };
const selectionRequests = requestChannel<InboxSelectionRequest>();
/** Hands a sidebar selection to the Inbox page when it is already loaded. Returns whether one took it. */
export const requestInboxSelection = selectionRequests.request;
export const onInboxSelectionRequest = selectionRequests.listen;
/**
 * Where the sidebar sends the user for a selection: a loaded Inbox takes it and writes it to the
 * address itself, so the sidebar only opens the Inbox; otherwise, and always while the Inbox page
 * shows another mailbox, the selection goes by address, within the account filter `accountKey`.
 */
export function inboxSelectionTarget(request: InboxSelectionRequest, otherMailbox: boolean, accountKey = "") {
  const href = request.q !== undefined ? inboxSearchHref(request.q, accountKey) : inboxSelectionHref(request.statuses, request.categories, accountKey);
  if (otherMailbox) return href;
  return requestInboxSelection(request) ? "/inbox" : href;
}
/** The desktop Inbox tab returns to the unfiltered list, including when the list is kept mounted off screen. */
const resetRequests = requestChannel<void>();
export const requestInboxReset = resetRequests.request;
export const onInboxResetRequest = resetRequests.listen;

const mailboxRequests = requestChannel<string>();
/** Hands a mailbox picked in the sidebar to the Inbox page when it is loaded. Returns whether one took it. */
export const requestInboxMailbox = mailboxRequests.request;
export const onInboxMailboxRequest = mailboxRequests.listen;

export function resetInboxViewSelectionForTests() {
  picksBeforeClick = null;
  hiddenSorting.reset();
  inboxLeftOut.reset();
  onlyView.reset();
  shownMailbox.reset();
  shownAccounts.reset();
}
