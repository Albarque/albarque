import type { BulkMessageActionBody } from "@/lib/api/email-messages";
import { mailStatusAfterBulkAction, mailStatusAfterEmailCommand } from "@/lib/email-command-status";
import { inboxAccountIds, normalizeInboxQuery, storedInboxWorkflows } from "@/lib/inbox-query";
import type { ProductTransport } from "@/lib/product-transport/types";
import type { BulkEmailMessageAction, EmailMessageCommand, InboxMessageListItem, InboxMessageListResponse, InboxViewCounts, MailStatus, RoutedEmailMessage } from "@/lib/types";
import { clearCachedInboxLabels, clearInboxCacheForUser, emptyInboxCounts, fenceInboxReadCaches, fetchInboxPage, getCachedInboxCountSnapshot, getCachedInboxPage, getCachedInboxUnreadCounts, inboxCacheKey, inboxCountScopeKey, refreshInboxUnreadCounts, setCachedInboxCountSnapshot, setCachedInboxUnreadCounts, warmInboxPage, type InboxCountSnapshot, type InboxPage, type InboxQuery, type InboxReadApis } from "../inbox-cache";
import { InboxReadState } from "../inbox-read-state";
import { applyBulkReadToPage, bulkSelectionIncludes, navigationCountsAfterBulkRead, notUpdatedMessageIds, readTargets, reconcileCommandResult } from "./inbox-command-effects";
import { buildFallbackInboxPage, getMessageTriage, previewInboxFilter } from "./inbox-fallback-projection";
import { inboxWorkflowViews } from "./inbox-format";
import { inboxMuteArchives, runInboxMuteCommand, type InboxMuteCommand } from "./inbox-mute";
import { InboxPageStore } from "./inbox-page-store";
import type { InboxBulkSelection } from "./inbox-types";
import { runInboxCommand } from "./run-inbox-command";
/**
 * The Inbox projection: the pages, counts and read state a mounted Inbox shows, and the requests that
 * keep them current. It has no React in it. A hook subscribes to it; the route surface renders what it
 * publishes and calls load, loadMore, prefetch and the commands: one-message commands, bulk actions and
 * read changes. Each command shows its change at once and puts it back if saving fails.
 *
 * Every response, whichever path asked for it, is accepted by one rule, `isCurrentInboxResponse`.
 */

/**
 * What the store reads and writes through: the list, count and command operations of the product
 * transport, which is HTTP in the app. Tests pass an in-memory adapter.
 */
export type InboxProjectionTransport = {
  mailMessages: InboxReadApis["mailMessages"] &
    Pick<ProductTransport["mailMessages"], "runEmailMessageCommand" | "runBulkMessageAction" | "markEmailMessageOpened">;
  mailInbox: InboxReadApis["mailInbox"];
};
export type InboxStartupPage = { key: string; payload: InboxMessageListResponse } | undefined;
type CountSnapshotState = { scope: string; snapshot: InboxCountSnapshot } | null;
export type InboxProjectionState = {
  userId: string;
  page: InboxPage;
  /** The query the page belongs to. */
  pageQuery: InboxQuery;
  pageKey: string;
  firstLoadComplete: boolean;
  hasRemoteData: boolean;
  loading: boolean;
  loadingMore: boolean;
  loadMoreError: string | null;
  error: string | null;
  countError: boolean;
  liveUpdateNotice: boolean;
  countSnapshot: CountSnapshotState;
  /** Messages whose pin or unpin is being saved; a second one waits. */
  pendingPins: ReadonlySet<string>;
  /** The bulk action being saved, or null. */
  bulkActionBusy: BulkEmailMessageAction | null;
};
/** What a request knew when it started. Fields it leaves out are not checked. */
export type InboxRequestTicket = {
  readRevision: number;
  /** The foreground load it belongs to; a later load or a cancel makes it stale. */
  generation?: number;
  /** The query whose page it writes; switching to another query makes it stale. */
  queryKey?: string;
  /** The cache it writes to; clearing the cache makes it stale. */
  cacheEpoch?: number;
  signal?: AbortSignal;
  /** A newer read of the same query was asked for while this one ran. */
  superseded?: boolean;
};
export type InboxProjectionClock = {
  alive: boolean;
  generation: number;
  activeQueryKey: string;
  readRevision: number;
  cacheEpoch: number;
};
/** The one stale-response rule, for loads, more pages, prefetches and count refreshes alike. */
export function isCurrentInboxResponse(ticket: InboxRequestTicket, clock: InboxProjectionClock) {
  return clock.alive && !ticket.signal?.aborted && !ticket.superseded &&
    ticket.readRevision === clock.readRevision &&
    (ticket.generation === undefined || ticket.generation === clock.generation) &&
    (ticket.queryKey === undefined || ticket.queryKey === clock.activeQueryKey) &&
    (ticket.cacheEpoch === undefined || ticket.cacheEpoch === clock.cacheEpoch);
}
/** Adds the next page, skipping messages the list already has. */
export function mergeInboxPage(current: InboxPage, next: InboxPage): InboxPage {
  const seen = new Set(current.messages.map((message) => message.id));
  return {
    ...current,
    messages: [...current.messages, ...next.messages.filter((message) => !seen.has(message.id))],
    hasPinned: next.hasPinned,
    hasUnpinned: next.hasUnpinned,
    nextCursor: next.nextCursor,
  };
}
function inboxQueryHasCountFilters(query: InboxQuery) {
  return Boolean(query.snoozed || query.muted) || query.category.length > 0 || Boolean(query.accountId || query.accountIds?.length) ||
    query.flag !== "all" || query.flagged || query.priority !== "all" || Boolean(query.q);
}
function inboxCountsChanged(previous: InboxViewCounts, next: InboxViewCounts) {
  return inboxWorkflowViews.some((view) => previous[view.id] !== next[view.id]);
}
function isAbortError(error: unknown) {
  return error instanceof DOMException && error.name === "AbortError";
}
function moveUnreadCounts(base: InboxViewCounts, after: InboxViewCounts, before: InboxViewCounts) {
  const unreadCounts = { ...base };
  for (const workflow of inboxWorkflowViews) {
    unreadCounts[workflow.id] = Math.max(0, unreadCounts[workflow.id] + after[workflow.id] - before[workflow.id]);
  }
  return unreadCounts;
}
export type InboxProjectionOptions = {
  userId: string;
  transport: InboxProjectionTransport;
  initialQuery: InboxQuery;
  /** Workspace mail shown until the first page arrives, or when it fails. */
  fallbackMessages: RoutedEmailMessage[];
  mailSetupReady: boolean;
  /** Background refreshes are skipped while the page is hidden. */
  isHidden?: () => boolean;
};
/** When the surface allows a load to start at all. */
export type InboxLoadGates = { active: boolean; readerOpen: boolean; preferencesReady: boolean };
export type InboxProjectionEvents = {
  /** A page of rows arrived for the active query. */
  rowsLoaded?: () => void;
  /** A load failed with a message the User has not been told about yet. */
  error?: (message: string) => void;
};
/**
 * What the surface does around a command: the selection and open message it owns, list animation,
 * the category badges, confirmation and feedback. The surface sets it on every render.
 */
export type InboxCommandHost = {
  /** The statuses the list shows, and whether it is the Snoozed or Muted view. */
  view: { statuses: MailStatus[]; snoozed: boolean; muted: boolean };
  /** Captures the selection and open message; the function returned puts them back. */
  captureSelection(): () => void;
  /** Moves the bulk selection and the open message off messages that left the list. */
  messagesLeftView(messageIds: string[], before: InboxMessageListItem[]): void;
  /** Moves the open message to a neighbour when this message dropped out of the list in place. */
  messageDroppedInPlace(messageId: string, before: InboxMessageListItem[]): void;
  /** Records where list rows are, so a pin moving a row can animate from there. */
  captureLayout(): void;
  /** Applies a saved result to copies outside the pages: the cached detail and a deep-linked message. */
  reconcileOutsidePages(messageId: string, reconcile: <T extends InboxMessageListItem>(message: T) => T): void;
  refreshCategoryCounts(): void;
  /** Moves the unread count of the categories a message carries. */
  adjustCategoryUnread(message: InboxMessageListItem, delta: number): void;
  /** Asks the User to confirm a destructive action on `count` messages. */
  confirmDestructive(count: number): boolean;
  clearSelection(): void;
  notify(message: { tone: "success" | "warning" | "error"; body: string; durationMs: number }): void;
};
const idleHost: InboxCommandHost = {
  view: { statuses: [], snoozed: false, muted: false },
  captureSelection: () => () => undefined,
  messagesLeftView: () => undefined,
  messageDroppedInPlace: () => undefined,
  captureLayout: () => undefined,
  reconcileOutsidePages: () => undefined,
  refreshCategoryCounts: () => undefined,
  adjustCategoryUnread: () => undefined,
  confirmDestructive: () => false,
  clearSelection: () => undefined,
  notify: () => undefined,
};
type MarkerCommand = Extract<EmailMessageCommand, "flag" | "unflag" | "pin" | "unpin">;
type MarkerAction = Extract<BulkEmailMessageAction, "flag" | "unflag" | "pin" | "unpin">;
const isMarkerCommand = (command: EmailMessageCommand): command is MarkerCommand =>
  command === "flag" || command === "unflag" || command === "pin" || command === "unpin";
const isMarkerAction = (action: BulkEmailMessageAction): action is MarkerAction =>
  action === "flag" || action === "unflag" || action === "pin" || action === "unpin";
const isReadAction = (action: BulkEmailMessageAction): action is "mark_read" | "mark_unread" =>
  action === "mark_read" || action === "mark_unread";
/** How long a change made here hides its own realtime echo. */
const REALTIME_ECHO_MS = 5_000;
type LoadOptions = { background?: boolean; passive?: boolean };
export class InboxProjectionStore {
  readonly userId: string;
  readonly readState = new InboxReadState();
  /** The page fan-out: active page, the query-keyed cache and the module cache. */
  readonly pages: InboxPageStore;
  /** A ref-shaped view of the active page, for code that reads it outside a render. */
  readonly pageRef: { readonly current: InboxPage };
  readonly activeQueryRef: { current: InboxQuery };
  /** The foreground load still running, or null. Ref-shaped for the same reason. */
  readonly foregroundLoading = { current: null as number | null };

  private state: InboxProjectionState;
  private readonly listeners = new Set<() => void>();
  private readonly transport: InboxProjectionTransport;
  private readonly isHidden: () => boolean;
  private activeQuery: InboxQuery;
  private gates: InboxLoadGates = { active: false, readerOpen: false, preferencesReady: false };
  private fallbackMessages: RoutedEmailMessage[];
  private events: InboxProjectionEvents = {};
  private host: InboxCommandHost = idleHost;
  /** Messages changed here, until when their realtime echo is ignored. */
  private readonly echoes = new Map<string, number>();
  private generation = 0;
  private cacheEpoch = 0;
  private runningLoad: { ticket: InboxRequestTicket; key: string; revision: number } | null = null;
  private refreshQueued = false;
  private loadController: AbortController | null = null;
  private loadMoreController: AbortController | null = null;
  private readonly prefetching = new Set<string>();
  private exactCountScope: string | null;
  private pendingExternalRefresh = false;
  private startupPage: InboxStartupPage = undefined;
  private lastNotifiedError: string | null = null;

  constructor(options: InboxProjectionOptions) {
    const { userId, initialQuery, mailSetupReady } = options;
    this.userId = userId;
    this.transport = options.transport;
    this.isHidden = options.isHidden ?? (() => typeof document !== "undefined" && document.visibilityState === "hidden");
    this.activeQuery = initialQuery;
    this.fallbackMessages = options.fallbackMessages;
    const store = this;
    this.pageRef = { get current() { return store.state.page; } };
    this.activeQueryRef = { get current() { return store.activeQuery; }, set current(query) { store.activeQuery = query; } };
    const cachedPage = getCachedInboxPage(userId, initialQuery);
    const cachedCounts = getCachedInboxCountSnapshot(userId, initialQuery);
    const countScope = inboxCountScopeKey(userId, initialQuery);
    this.exactCountScope = cachedCounts ? countScope : null;
    this.state = {
      userId,
      page: cachedPage ?? this.fallbackPage(initialQuery),
      pageQuery: initialQuery,
      pageKey: inboxCacheKey(initialQuery),
      firstLoadComplete: !mailSetupReady || Boolean(cachedPage && (cachedPage.countsExact || cachedPage.messages.length > 0)),
      hasRemoteData: Boolean(cachedPage),
      loading: false,
      loadingMore: false,
      loadMoreError: null,
      error: null,
      countError: false,
      liveUpdateNotice: false,
      countSnapshot: cachedCounts ? { scope: countScope, snapshot: cachedCounts } : null,
      pendingPins: new Set(),
      bulkActionBusy: null,
    };
    this.pages = new InboxPageStore({
      userId,
      // While the next query loads, commands still transform the backing page under its own key.
      getActiveQuery: () => this.state.pageQuery,
      getActivePage: () => this.state.page,
      commitActivePage: (next) => this.commitPage(typeof next === "function" ? next(this.state.page) : next),
    });
  }

  // Subscription.

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  getSnapshot = () => this.state;

  private set(patch: Partial<InboxProjectionState>) {
    // Like React state, a value that did not change publishes nothing and renders nothing.
    const keys = Object.keys(patch) as Array<keyof InboxProjectionState>;
    if (keys.every(key => Object.is(this.state[key], patch[key]))) return;
    this.state = { ...this.state, ...patch };
    for (const listener of [...this.listeners]) listener();
  }

  private commitPage(page: InboxPage) {
    if (page !== this.state.page) this.set({ page });
  }

  private commitCountSnapshot(countSnapshot: CountSnapshotState) {
    this.set({ countSnapshot });
  }

  // Inputs the surface owns. They change during render and do not notify.

  setActiveQuery(query: InboxQuery) {
    this.activeQuery = query;
  }

  setGates(gates: InboxLoadGates) {
    this.gates = gates;
  }

  setFallbackMessages(messages: RoutedEmailMessage[]) {
    this.fallbackMessages = messages;
  }

  setEvents(events: InboxProjectionEvents) {
    this.events = events;
  }

  setHost(host: InboxCommandHost) {
    this.host = host;
  }

  /** Starts accepting responses; the returned function stops it and cancels every request. */
  attach() {
    this.readState.active = true;
    return () => {
      this.readState.active = false;
      this.runningLoad = null;
      this.refreshQueued = false;
      this.loadController?.abort();
      this.loadMoreController?.abort();
      this.loadMoreController = null;
    };
  }

  private clock(): InboxProjectionClock {
    return {
      alive: this.readState.active,
      generation: this.generation,
      activeQueryKey: inboxCacheKey(this.activeQuery),
      readRevision: this.readState.revision,
      cacheEpoch: this.cacheEpoch,
    };
  }

  private isCurrent(ticket: InboxRequestTicket) {
    return isCurrentInboxResponse(ticket, this.clock());
  }

  private fallbackPage(query: InboxQuery) {
    return buildFallbackInboxPage(this.fallbackMessages, query.workflows, query.category, inboxAccountIds(query));
  }

  // What the surface shows for a query.

  /** The page and counts for `query`: exact pages win over local matches while the request runs. */
  view(query: InboxQuery, state = this.state) {
    const key = inboxCacheKey(query);
    const scope = inboxCountScopeKey(this.userId, query);
    const page = state.pageKey === key ? state.page : this.pages.getPage(key) ?? getCachedInboxPage(this.userId, query);
    const preview = !page && state.hasRemoteData ? previewInboxFilter(state.page, state.pageQuery, query) : null;
    const counts = state.countSnapshot?.scope === scope
      ? state.countSnapshot.snapshot
      : getCachedInboxCountSnapshot(this.userId, query) ?? null;
    return { page: page ?? preview, ready: Boolean(page), unreadCounts: counts?.unreadCounts ?? null, counts: counts?.counts ?? null };
  }

  setLiveUpdateNotice(value: boolean) {
    if (this.state.liveUpdateNotice !== value) this.set({ liveUpdateNotice: value });
  }

  noteExternalMessageChange() {
    this.pendingExternalRefresh = true;
  }

  // Cancelling and clearing.

  cancelPagination() {
    this.loadMoreController?.abort();
    this.loadMoreController = null;
    if (this.state.loadingMore || this.state.loadMoreError !== null) this.set({ loadingMore: false, loadMoreError: null });
  }

  /** Stops every request; anything already sent is ignored when it comes back. */
  cancelRequests() {
    this.loadController?.abort();
    this.generation++;
    this.runningLoad = null;
    this.refreshQueued = false;
    this.foregroundLoading.current = null;
    if (this.state.loading) this.set({ loading: false });
    this.cancelPagination();
  }

  clearCache() {
    this.pages.clearPages();
    this.cancelPagination();
    this.cacheEpoch++;
    this.commitCountSnapshot(null);
    this.exactCountScope = null;
    clearInboxCacheForUser(this.userId);
  }

  /** Drops every cached page and count, then loads the active query again. */
  reload(options: LoadOptions = {}) {
    this.clearCache();
    return this.load(options);
  }

  /** The Inbox came back into view: drop rows and counts, but keep the navigation badge. */
  resume() {
    const unreadCounts = getCachedInboxUnreadCounts(this.userId);
    this.clearCache();
    if (unreadCounts) setCachedInboxUnreadCounts(this.userId, unreadCounts);
    clearCachedInboxLabels(this.userId);
  }

  fenceReadCaches() {
    fenceInboxReadCaches(this.userId);
  }

  publishNavigationCounts(counts: InboxViewCounts) {
    setCachedInboxUnreadCounts(this.userId, counts);
  }

  refreshNavigationCounts() {
    return refreshInboxUnreadCounts(this.transport, this.userId);
  }

  /** The startup request may carry the first page; show it at once if it is for this query. */
  acceptStartupPage(query: InboxQuery, firstPage: InboxStartupPage) {
    this.startupPage = firstPage;
    const key = inboxCacheKey(query);
    if (firstPage?.key !== key || !firstPage.payload.messages) return;
    const payload = firstPage.payload;
    // The normal load still owns counts, cache writes and refresh reconciliation.
    const counts = getCachedInboxCountSnapshot(this.userId, query);
    const page = this.readState.reconcile(this.pages.applyDraftOverrides({
      ...payload,
      messages: payload.messages,
      counts: counts?.counts ?? emptyInboxCounts(),
      unreadCounts: counts?.unreadCounts ?? emptyInboxCounts(),
      countsExact: Boolean(counts),
      hasPinned: payload.hasPinned ?? false,
      hasUnpinned: payload.hasUnpinned ?? false,
    }));
    this.set({ page, pageQuery: query, pageKey: key, hasRemoteData: true });
  }

  retry() {
    this.lastNotifiedError = null;
    void this.load();
  }

  // Loading.

  /** Loads the active query: cached rows first if there are any, then fresh rows and exact counts. */
  async load({ background = false, passive = false }: LoadOptions = {}) {
    const { active, readerOpen, preferencesReady } = this.gates;
    if (!active || readerOpen || !preferencesReady) return;
    if (background && this.isHidden()) return;
    const query = this.activeQuery;
    const key = inboxCacheKey(query);
    const running = this.runningLoad;
    if (background && running?.key === key && running.revision === this.readState.revision) {
      // A timer carries no new evidence. Source/action changes require one
      // later read so a pre-change snapshot cannot satisfy the refresh.
      if (!passive) {
        this.refreshQueued = true;
        running.ticket.superseded = true;
      }
      return;
    }
    this.refreshQueued = false;
    this.cancelPagination();

    const { readState, userId } = this;
    const countScope = inboxCountScopeKey(userId, query);
    const cachedPage = this.pages.getPage(key) ?? getCachedInboxPage(userId, query);
    const currentCounts = this.state.countSnapshot?.scope === countScope
      ? this.state.countSnapshot.snapshot
      : getCachedInboxCountSnapshot(userId, query);
    if (currentCounts && this.state.countSnapshot?.scope !== countScope) {
      this.commitCountSnapshot({ scope: countScope, snapshot: currentCounts });
    }
    const cached = cachedPage && currentCounts
      ? { ...cachedPage, counts: currentCounts.counts, unreadCounts: currentCounts.unreadCounts, countsExact: true }
      : cachedPage;
    if (cached) {
      if (cached !== cachedPage) this.pages.cachePage(query, cached);
      else this.pages.rememberPage(key, cached);
      if (currentCounts) {
        this.exactCountScope = countScope;
        if (!inboxQueryHasCountFilters(query)) setCachedInboxUnreadCounts(userId, currentCounts.unreadCounts);
      }
      this.set({ page: readState.reconcile(this.pages.applyDraftOverrides(cached)), pageQuery: query, pageKey: key, hasRemoteData: true });
    }
    // Unread changes the same state represented by workflow badges. Reuse a
    // snapshot for workflow-only navigation, but refresh it for this filter
    // so the badge and the current unread list cannot diverge.
    const canReuseExactCounts = Boolean(currentCounts) && !query.unread && !readState.needsExactCounts;
    this.loadController?.abort();
    const controller = new AbortController();
    this.loadController = controller;
    const requestId = ++this.generation;
    const readRevision = readState.revision;
    const ticket: InboxRequestTicket = { generation: requestId, queryKey: key, readRevision, signal: controller.signal };
    this.runningLoad = { ticket, key, revision: readRevision };
    if (!background) this.foregroundLoading.current = requestId;
    this.set({ ...(background ? {} : { loading: true }), error: null, countError: false });

    let receivedCounts = false;
    const loadCounts = () => {
      if (canReuseExactCounts || !this.isCurrent(ticket)) return;
      void this.transport.mailInbox.getInboxCountSnapshot(query, controller.signal).then((snapshot) => {
        if (!this.isCurrent(ticket)) return;
        receivedCounts = true;
        if (this.pendingExternalRefresh) {
          this.pendingExternalRefresh = false;
          if (inboxCountsChanged(currentCounts?.counts ?? this.state.page.counts, snapshot.counts) ||
              inboxCountsChanged(currentCounts?.unreadCounts ?? this.state.page.unreadCounts, snapshot.unreadCounts)) {
            this.setLiveUpdateNotice(true);
          }
        }
        if (readState.mutations.size === 0) readState.needsExactCounts = false;
        this.exactCountScope = countScope;
        setCachedInboxCountSnapshot(userId, query, snapshot);
        this.commitCountSnapshot({ scope: countScope, snapshot });
        if (!inboxQueryHasCountFilters(query)) setCachedInboxUnreadCounts(userId, snapshot.unreadCounts);
        // Merge only counts into the latest rows. Never replace them with a captured page.
        const page = this.pages.getPage(key);
        if (page) {
          const counted = { ...page, ...snapshot, countsExact: true };
          this.pages.cachePage(query, counted);
          this.commitPage(counted);
        }
      }).catch((error) => {
        if (this.isCurrent(ticket) && !isAbortError(error)) this.set({ countError: true });
      });
    };
    try {
      const startupPage = this.startupPage;
      this.startupPage = undefined;
      const startupPayload = startupPage?.key === key ? startupPage.payload : undefined;
      const fallbackCounts = currentCounts?.counts ?? cached?.counts ?? this.state.page.counts;
      const fallbackUnreadCounts = currentCounts?.unreadCounts ?? cached?.unreadCounts ?? this.state.page.unreadCounts;
      const firstPage = startupPayload?.messages ? {
        ...startupPayload,
        messages: startupPayload.messages,
        counts: fallbackCounts,
        unreadCounts: fallbackUnreadCounts,
        countsExact: canReuseExactCounts,
        hasPinned: startupPayload.hasPinned ?? false,
        hasUnpinned: startupPayload.hasUnpinned ?? false,
      } : fetchInboxPage(this.transport, query, {
        prefetchUserId: cached ? undefined : userId,
        fallbackCounts,
        fallbackUnreadCounts,
        fallbackCountsExact: canReuseExactCounts,
        includeCounts: false,
        signal: controller.signal,
      });
      // Give cold row requests priority. Cached rows can show while badges refresh.
      if (cached) loadCounts();
      let fresh = this.pages.applyDraftOverrides(await firstPage);
      if (!this.isCurrent(ticket)) return;
      // A bundle may have finished before the rows. Reuse it without waiting.
      const resolved = this.state.countSnapshot;
      if (resolved?.scope === countScope && (canReuseExactCounts || receivedCounts)) {
        fresh = { ...fresh, ...resolved.snapshot, countsExact: true };
      }
      fresh = readState.reconcile(fresh, false, readRevision);
      if (query.unread) fresh = readState.keepOpenedRows(this.state.page, fresh, key);
      if (fresh.countsExact && readState.mutations.size === 0) readState.needsExactCounts = false;
      this.lastNotifiedError = null;
      this.pages.cachePage(query, fresh);
      this.set({ page: fresh, pageQuery: query, pageKey: key, hasRemoteData: true });
      this.events.rowsLoaded?.();
    } catch (error) {
      if (isAbortError(error) || !this.isCurrent(ticket)) return;
      const message = error instanceof Error ? error.message : String(error);
      this.set({ error: message });
      if (this.lastNotifiedError !== message) {
        this.lastNotifiedError = message;
        this.events.error?.(message);
      }
      if (!cached) this.set({ page: this.fallbackPage(query), pageQuery: query, pageKey: key, hasRemoteData: false });
    } finally {
      if (!cached) loadCounts();
      if (this.runningLoad?.ticket === ticket) this.runningLoad = null;
      if (readState.active && this.generation === requestId) {
        const patch: Partial<InboxProjectionState> = { firstLoadComplete: true };
        if (this.foregroundLoading.current === requestId) {
          this.foregroundLoading.current = null;
          patch.loading = false;
        }
        if (!this.state.firstLoadComplete || patch.loading !== undefined) this.set(patch);
        if (this.refreshQueued && !controller.signal.aborted) void this.load({ background: true });
      }
    }
  }

  /** Loads the next page of the active query and adds the messages the list does not have yet. */
  async loadMore() {
    const current = this.state.page;
    const cursor = current.nextCursor;
    const query = this.activeQuery;
    const key = inboxCacheKey(query);
    if (!cursor || this.state.pageKey !== key || this.loadMoreController) return;
    const readRevision = this.readState.revision;
    const controller = new AbortController();
    this.loadMoreController = controller;
    const ticket: InboxRequestTicket = { generation: this.generation, queryKey: key, readRevision, signal: controller.signal };
    this.set({ loadingMore: true, loadMoreError: null });
    try {
      let nextPage = this.pages.applyDraftOverrides(await fetchInboxPage(this.transport, query, {
        cursor,
        fallbackCounts: current.counts,
        fallbackUnreadCounts: current.unreadCounts,
        fallbackCountsExact: current.countsExact,
        fallbackMarkerPresence: current,
        includeCounts: false,
        signal: controller.signal,
      }));
      if (!this.isCurrent(ticket)) return;
      nextPage = this.readState.reconcile(nextPage, false, readRevision);
      const merged = mergeInboxPage(this.state.page, nextPage);
      this.pages.cachePage(query, merged);
      this.commitPage(merged);
    } catch (error) {
      if (this.isCurrent(ticket) && !isAbortError(error)) {
        this.set({ loadMoreError: error instanceof Error ? error.message : String(error) });
      }
    } finally {
      if (this.loadMoreController === controller) {
        this.loadMoreController = null;
        this.set({ loadingMore: false });
      }
    }
  }

  /** Warms the first page of another query so switching to it shows rows at once. */
  async prefetch(query: InboxQuery, priority?: "intent") {
    const key = inboxCacheKey(query);
    // Hover or keyboard focus may get ahead of an unrelated idle read. Never queue a sweep.
    if (this.prefetching.has(key) || this.prefetching.size >= (priority === "intent" ? 2 : 1)) return;
    if (this.pages.getPage(key) || getCachedInboxPage(this.userId, query)) return;
    this.prefetching.add(key);
    const ticket: InboxRequestTicket = { readRevision: this.readState.revision, cacheEpoch: this.cacheEpoch };
    try {
      const countScope = inboxCountScopeKey(this.userId, query);
      const page = this.state.page;
      let warmed = this.pages.applyDraftOverrides(await warmInboxPage(this.transport, this.userId, query, {
        fallbackCounts: page.counts,
        fallbackUnreadCounts: page.unreadCounts,
        fallbackCountsExact: this.exactCountScope === countScope && page.countsExact === true,
        includeCounts: false,
      }));
      if (!this.isCurrent(ticket)) return;
      warmed = this.readState.reconcile(warmed, false, ticket.readRevision);
      if (!this.pages.getPage(key)) this.pages.cachePage(query, warmed);
    } catch {
      // Prefetch is opportunistic; foreground loading owns user-visible errors.
    } finally {
      this.prefetching.delete(key);
    }
  }

  /** Brings exact counts up to date after a change, keeping every page that is loaded. */
  async refreshExactCounts() {
    const current = this.state.page;
    const query = this.activeQuery;
    const key = inboxCacheKey(query);
    if (this.state.pageKey !== key) return;
    const ticket: InboxRequestTicket = { generation: this.generation, queryKey: key, readRevision: this.readState.revision };
    const [rawFirstPage, navigationUnreadCounts] = await Promise.all([
      fetchInboxPage(this.transport, query, {
        fallbackCounts: current.counts,
        fallbackUnreadCounts: current.unreadCounts,
        fallbackCountsExact: current.countsExact,
        includeCounts: true,
      }),
      refreshInboxUnreadCounts(this.transport, this.userId),
    ]);
    if (!this.isCurrent(ticket)) return;
    const firstPage = this.readState.reconcile(rawFirstPage, true, ticket.readRevision);
    const snapshot = { counts: firstPage.counts, unreadCounts: firstPage.unreadCounts };
    const merged = { ...this.readState.reconcile(this.state.page), ...snapshot, countsExact: true };
    setCachedInboxCountSnapshot(this.userId, query, snapshot);
    this.commitCountSnapshot({ scope: inboxCountScopeKey(this.userId, query), snapshot });
    this.commitPage(merged);
    this.pages.cachePage(query, merged);
    setCachedInboxUnreadCounts(this.userId, moveUnreadCounts(navigationUnreadCounts, firstPage.unreadCounts, rawFirstPage.unreadCounts));
  }

  /** Applies the read changes in flight to every page, and moves the badges by the same amount. */
  reconcileReadState() {
    const current = this.state.page;
    const next = this.readState.reconcile(current);
    this.commitPage(next);
    this.pages.reconcileCachedPages((page) => this.readState.reconcile(page));
    const navigationCounts = getCachedInboxUnreadCounts(this.userId);
    if (navigationCounts) {
      setCachedInboxUnreadCounts(this.userId, moveUnreadCounts(navigationCounts, next.unreadCounts, current.unreadCounts));
    }
    // Update only the active scope's delta; never restore an old count bundle.
    const counted = this.state.countSnapshot;
    if (counted) {
      const unreadCounts = moveUnreadCounts(counted.snapshot.unreadCounts, next.unreadCounts, current.unreadCounts);
      this.commitCountSnapshot({ ...counted, snapshot: { ...counted.snapshot, unreadCounts } });
    }
  }

  // Commands.

  /** Whether a realtime event for this message is the echo of a change made here. */
  ignoresRealtimeEvent(messageId: string) {
    const now = Date.now();
    for (const [id, expiresAt] of this.echoes) if (expiresAt <= now) this.echoes.delete(id);
    return this.state.pendingPins.has(messageId) || (this.echoes.get(messageId) ?? 0) > now;
  }

  private holdRealtimeEcho(messageId: string) {
    this.echoes.set(messageId, Date.now() + REALTIME_ECHO_MS);
  }

  private setPinPending(messageId: string, pending: boolean) {
    const pendingPins = new Set(this.state.pendingPins);
    if (pending) pendingPins.add(messageId);
    else pendingPins.delete(messageId);
    this.set({ pendingPins });
  }

  /** Whether moving a message to `status` takes it out of the list the User is looking at. */
  private leavesView(status: MailStatus) {
    return !this.host.view.statuses.includes(status === "waiting" ? "fyi" : status);
  }

  /**
   * Applies an optimistic change and returns its undo, which puts back the pages and the selection.
   * When the User has moved to another view meanwhile, the undo reloads instead, since the saved
   * pages are stale.
   */
  private change(apply: () => void) {
    const pages = this.pages.snapshot();
    const selectionKey = inboxCacheKey(this.activeQuery);
    const restoreSelection = this.host.captureSelection();
    apply();
    return () => {
      if (!this.readState.active) return;
      if (!this.pages.restore(pages)) {
        void this.load({ background: true });
        this.host.refreshCategoryCounts();
        return;
      }
      if (selectionKey === inboxCacheKey(this.activeQuery)) restoreSelection();
    };
  }

  /** Takes messages out of every page and moves the selection off them. */
  private removeFromView(messageIds: string[]) {
    const before = this.state.page.messages;
    this.pages.removeMessages(messageIds);
    this.host.messagesLeftView(messageIds, before);
  }

  private applyMarker(message: InboxMessageListItem, command: MarkerCommand) {
    const before = this.state.page.messages;
    this.cancelPagination();
    this.pages.applyMarkerCommand(message, command);
    // Unflagging in the Flagged view drops the row where it stands.
    if (command === "unflag" && this.activeQuery.flagged) this.host.messageDroppedInPlace(message.id, before);
  }

  /** Merges a saved status change into the pages, then into the copies the surface holds. */
  private mergeSaved(message: InboxMessageListItem, saved: InboxMessageListItem) {
    const headId = saved.conversationHeadId ?? saved.id;
    const reconcile = <T extends InboxMessageListItem>(current: T): T => reconcileCommandResult(current, saved, headId);
    this.pages.applyPageTransform((page) => ({
      ...page,
      messages: page.messages.map((current) => current.id === headId ? reconcile(current) : current),
    }));
    this.host.reconcileOutsidePages(message.id, reconcile);
  }

  /**
   * Shows a change at once, sends it, and puts the pages and selection back if sending fails. After a
   * successful send the cache is dropped and the view reloads in the background, unless `reload` is
   * false.
   */
  async applyCommand<T>(command: { optimistic?: () => void; send: () => Promise<T>; reload?: boolean }): Promise<T> {
    const undo = command.optimistic ? this.change(command.optimistic) : null;
    try {
      const saved = await command.send();
      if (command.reload !== false) void this.reload({ background: true });
      return saved;
    } catch (error) {
      undo?.();
      throw error;
    }
  }

  /**
   * One command on one message (flag, pin, archive, move and so on): show it, send it, then keep it and
   * merge what the server saved, or put it back when the send fails. A pin reorders the list, so it has
   * its own guard against a second one and its own rollback. `waitForSave` keeps a message that is
   * leaving the view on screen until the save succeeds. Resolves to the saved message, or nothing when a
   * pin for the message is already being saved.
   */
  async runMessageCommand(
    message: InboxMessageListItem,
    command: EmailMessageCommand,
    options: { statusSource?: InboxMessageListItem; waitForSave?: boolean } = {},
  ): Promise<InboxMessageListItem | undefined> {
    const pin = command === "pin" || command === "unpin";
    // The same rule the server applies; Inbox commands always act on the whole conversation.
    const targetStatus = mailStatusAfterEmailCommand(command, getMessageTriage(message), { conversation: true });
    if (pin && this.state.pendingPins.has(message.id)) return;
    let undo: (() => void) | null = null;
    if (pin) {
      this.host.captureLayout();
      this.setPinPending(message.id, true);
      this.applyMarker(message, command);
    } else if (isMarkerCommand(command)) {
      undo = this.change(() => this.applyMarker(message, command));
    } else if (!options.waitForSave && targetStatus && this.leavesView(targetStatus)) {
      undo = this.change(() => this.removeFromView([message.id]));
    }
    try {
      const saved = await runInboxCommand(this.transport.mailMessages, message, command, options.statusSource);
      if (pin) {
        this.holdRealtimeEcho(message.id);
        this.pages.reconcileMarkerMessage(saved);
      } else {
        if (targetStatus) this.mergeSaved(message, saved);
        void this.reload({ background: true });
      }
      return saved;
    } catch (error) {
      if (pin && this.readState.active) {
        this.host.captureLayout();
        this.pages.restorePin(message);
      } else {
        undo?.();
      }
      throw error;
    } finally {
      if (pin) this.setPinPending(message.id, false);
    }
  }

  /** Snoozes the conversation until a time, or unsnoozes it with null. Never mirrored to the provider. */
  snoozeMessage(message: InboxMessageListItem, until: string | null) {
    const { snoozed } = this.host.view;
    return this.applyCommand({
      optimistic: (until ? !snoozed : snoozed) ? () => this.removeFromView([message.id]) : undefined,
      send: async () => {
        const payload = await this.transport.mailMessages.runEmailMessageCommand<InboxMessageListItem>(
          message.id, until ? "snooze" : "unsnooze", undefined, "Could not update snooze.", undefined, until ?? undefined,
        );
        if (!payload.message) throw new Error(payload.error ?? "Could not update snooze.");
        return payload.message;
      },
    });
  }

  /** Mutes or unmutes the whole conversation. Muting an Inbox conversation archives it. */
  muteMessage(message: InboxMessageListItem, command: InboxMuteCommand) {
    const leaves = command === "unmute" ? this.host.view.muted : inboxMuteArchives(message, command) && this.leavesView("done");
    return this.applyCommand({
      optimistic: leaves ? () => this.removeFromView([message.id]) : undefined,
      send: () => runInboxMuteCommand(this.transport.mailMessages.runEmailMessageCommand<InboxMessageListItem>, message, command),
    });
  }

  private applyBulkRead(action: "mark_read" | "mark_unread", selection: InboxBulkSelection) {
    const pageBefore = this.state.page;
    const navigationBefore = getCachedInboxUnreadCounts(this.userId);
    const context = {
      selection,
      markUnread: action === "mark_unread",
      viewStatuses: storedInboxWorkflows(this.activeQuery.workflows),
      allStatuses: inboxWorkflowViews.map((view) => view.id),
    };
    const openedAt = context.markUnread ? undefined : new Date().toISOString();
    const navigationDelta = emptyInboxCounts();
    this.pages.applyPageTransform((page, exact = { active: false, queryKey: "" }) =>
      applyBulkReadToPage(page, exact.active, context, navigationDelta, openedAt), {
      // The server knows the full match set. Never assume that every row in other filters matched.
      dropCachedEntry: selection.mode === "query" ? () => true : undefined,
    });
    if (navigationBefore) {
      this.publishNavigationCounts(navigationCountsAfterBulkRead(navigationBefore, navigationDelta, pageBefore, context));
    }
  }

  private applyBulkMarker(action: MarkerAction, messageIds: string[]) {
    this.cancelPagination();
    this.pages.applyBulkMarkerState(action, messageIds);
  }

  /**
   * A bulk action from the toolbar: confirm, show the change, save it, then keep it, correct it to what
   * the server reports, or put everything back when the save fails.
   */
  async runBulkAction(action: BulkEmailMessageAction, input: { selection: InboxBulkSelection; selectedCount: number; until?: string; labelId?: string }) {
    const { selection, selectedCount, until, labelId } = input;
    const { readState } = this;
    if (selectedCount === 0 || this.state.bulkActionBusy) return;
    const readAction = isReadAction(action);
    // Only read changes can span a whole query; every other action needs the messages named.
    if (selection.mode === "query" && !readAction) return;
    // An unread-only query contains no read messages to change, including on later pages.
    if (selection.mode === "query" && this.activeQuery.unread && action === "mark_unread") {
      this.host.clearSelection();
      return;
    }
    const visibleMessages = this.view(this.activeQuery).page?.messages ?? [];
    const messageIds = selection.mode === "ids"
      ? [...new Set(Array.from(selection.ids).flatMap(id => {
          const message = visibleMessages.find(message => message.id === id);
          return readAction && message ? readTargets(message).map(copy => copy.id) : [id];
        }))]
      : [];
    const destructive = action === "delete" || action === "mark_spam";
    if (destructive && !this.host.confirmDestructive(selectedCount)) return;
    const markerAction = isMarkerAction(action);
    const { snoozed, muted } = this.host.view;
    const snoozeLeaves = action === "snooze" ? !snoozed : snoozed;
    // Muting archives Inbox conversations and ends a snooze; unmuting leaves only the Muted view.
    const muteLeaves = action === "mute" ? this.leavesView("done") || snoozed : action === "unmute" && muted;
    if (action === "snooze" && !until) return;
    if ((action === "add_category" || action === "remove_category") && !labelId) return;
    const targetStatus = mailStatusAfterBulkAction(action);
    const priorReadMutations = new Map(readState.mutations);
    const priorReadRequests = readAction ? Array.from(readState.pending.values()) : [];
    const readMutations = readAction ? this.state.page.messages
      .filter(message => bulkSelectionIncludes(selection, message.id))
      .flatMap(readTargets)
      .filter((message, index, targets) => targets.findIndex(target => target.id === message.id) === index)
      .map(message => readState.begin(message, action === "mark_unread")) : [];
    let undo: (() => void) | null = null;
    if (readAction) {
      this.fenceReadCaches();
      this.applyBulkRead(action, selection);
      this.reconcileReadState();
    } else if (markerAction) {
      undo = this.change(() => this.applyBulkMarker(action, messageIds));
    } else if (action === "snooze" || action === "unsnooze" ? snoozeLeaves : muteLeaves || (targetStatus && this.leavesView(targetStatus))) {
      undo = this.change(() => this.removeFromView(messageIds));
    }
    this.set({ bulkActionBusy: action });
    try {
      if (readAction) {
        // A choice that follows a failed one starts from what the failed one was changing from.
        await Promise.all(priorReadRequests);
        for (const mutation of readMutations) {
          const previous = priorReadMutations.get(mutation.message.id);
          if (previous?.succeeded === false) mutation.message = {
            ...mutation.message, isUnread: previous.message.isUnread, openedAt: previous.message.openedAt,
          };
        }
      }
      if (!readState.active) return;
      const body: BulkMessageActionBody & { selection?: unknown } = {
        action,
        ...(selection.mode === "query"
          // The selection carries the list query itself, so it covers exactly the messages the list shows.
          ? { selection: { mode: "query", query: normalizeInboxQuery(this.activeQuery), excludedMessageIds: Array.from(selection.excludedIds) } }
          : { messageIds }),
        confirmed: destructive || undefined,
        ...(until ? { until } : {}),
        ...(labelId ? { labelId } : {}),
      };
      const payload = await this.transport.mailMessages.runBulkMessageAction(body);
      if (!readState.active) return;
      if (readAction) {
        const notUpdated = notUpdatedMessageIds(payload);
        for (const mutation of readMutations) readState.settle(mutation, !notUpdated.has(mutation.message.id));
        this.fenceReadCaches();
        this.reconcileReadState();
      }
      if (markerAction && undo && (payload.errors?.length || payload.skipped?.length)) {
        // Put the lists back, then apply the marker only to the messages that did change.
        undo();
        if (payload.updated?.length) this.applyBulkMarker(action, payload.updated);
      }
      const updated = payload.updatedCount ?? payload.updated?.length ?? 0;
      this.host.notify({
        tone: payload.errors?.length ? "warning" : "success",
        body: `${updated} email${updated === 1 ? "" : "s"} updated.`,
        durationMs: 4000,
      });
      this.host.clearSelection();
      if (readAction) {
        try {
          await this.refreshExactCounts();
        } catch (error) {
          this.host.notify({
            tone: "warning",
            body: `Read state was updated, but exact counts could not be refreshed: ${error instanceof Error ? error.message : String(error)}`,
            durationMs: 6000,
          });
        }
      } else {
        void this.reload();
      }
      this.host.refreshCategoryCounts();
    } catch (error) {
      if (!readState.active) return;
      if (readAction) {
        for (const mutation of readMutations) readState.settle(mutation, false);
        this.fenceReadCaches();
        this.reconcileReadState();
        void this.load({ background: true });
      } else {
        undo?.();
      }
      throw error;
    } finally {
      if (readState.active) this.set({ bulkActionBusy: null });
    }
  }

  // Read changes. Both show the change first and roll it back when the save fails; neither lets a
  // response overwrite a newer choice.

  /** After a read change settles: reload the rows and the category badges. */
  private afterReadChange() {
    void this.load({ background: true });
    this.host.refreshCategoryCounts();
  }

  /** The User's explicit read or unread choice for a message and every copy it groups. */
  async changeReadState(message: InboxMessageListItem, isUnread: boolean) {
    const { readState } = this;
    const targets = readTargets(message);
    // Explicit choices follow any pending automatic-open saves.
    const priorRequests = targets.flatMap(target => {
      const request = readState.pending.get(target.id);
      return request ? [request] : [];
    });
    await Promise.all(priorRequests);
    if (!readState.active) return;
    const mutations = targets.map(target => readState.begin(target, isUnread));
    this.fenceReadCaches();
    this.reconcileReadState();
    try {
      const result = await this.transport.mailMessages.runBulkMessageAction({
        action: isUnread ? "mark_unread" : "mark_read", messageIds: targets.map(target => target.id),
      });
      if (!readState.active) return;
      const failed = notUpdatedMessageIds(result);
      for (const mutation of mutations) readState.settle(mutation, !failed.has(mutation.message.id));
      if (failed.size) throw new Error("Some email copies could not be updated. Try again.");
    } catch (error) {
      for (const mutation of mutations) if (mutation.succeeded === undefined) readState.settle(mutation, false);
      throw error;
    } finally {
      if (readState.active) {
        this.fenceReadCaches();
        this.reconcileReadState();
        this.afterReadChange();
      }
    }
  }

  /** Opening a message marks each unread copy of it read, once, and rolls that back if the save fails. */
  openMessage(message: InboxMessageListItem) {
    for (const target of readTargets(message)) this.openDelivery(target);
  }

  private openDelivery(message: InboxMessageListItem) {
    const { readState } = this;
    if (message.isUnread !== true || readState.pending.has(message.id)) return;
    const mutation = readState.begin(message, false);
    // An unread-only view keeps the opened message listed, as read, until the view changes.
    if (this.activeQuery.unread) readState.retainOpened(message.id, inboxCacheKey(this.activeQuery));
    this.host.adjustCategoryUnread(message, -1);
    this.fenceReadCaches();
    this.reconcileReadState();
    this.holdRealtimeEcho(message.id);
    const request: Promise<void> = this.transport.mailMessages.markEmailMessageOpened(message.id)
      .then(({ openedAt }) => {
        if (!readState.active) return;
        if (readState.settle(mutation, true, openedAt)) {
          this.fenceReadCaches();
          this.reconcileReadState();
        }
      })
      .catch(() => {
        if (!readState.active || !readState.settle(mutation, false)) return;
        this.fenceReadCaches();
        this.echoes.delete(message.id);
        this.host.adjustCategoryUnread(message, 1);
        this.reconcileReadState();
        this.host.notify({ tone: "error", body: "Could not mark email as read. Try opening it again.", durationMs: 6000 });
      })
      .finally(() => {
        if (readState.pending.get(message.id) === request) readState.pending.delete(message.id);
        if (!readState.active) return;
        // The post-save fetch owns a new revision and canonical count bundle.
        this.afterReadChange();
      });
    readState.pending.set(message.id, request);
  }
}
