import { compareInboxMessages } from "@/lib/inbox-order";
import type { InboxMessageListItem, PendingEmailDraft } from "@/lib/types";
import { getCachedInboxUnreadCounts, inboxCacheKey, setCachedInboxUnreadCounts, setCachedInboxPage, updateCachedInboxPagesForUser, type InboxPage, type InboxQuery } from "../inbox-cache";
import { inboxMessageDrafts, withInboxMessageDraft, withoutInboxMessageDraft } from "./inbox-fallback-projection";
function updatePinInPage(
  page: InboxPage,
  queryKey: string,
  messageId: string,
  update: (message: InboxMessageListItem) => InboxMessageListItem,
): InboxPage {
  const previous = page.messages.find(message => message.id === messageId);
  if (!previous) return page;

  const message = update(previous);
  const messages = page.messages.filter(item => item.id !== messageId);
  const sort = queryKey.split("|", 2)[1] === "priority" ? "priority" : "newest";
  const insertBefore = messages.findIndex(item => compareInboxMessages(message, item, sort) < 0);
  messages.splice(insertBefore === -1 ? messages.length : insertBefore, 0, message);
  return {
    ...page,
    messages,
    hasPinned: messages.some(item => item.isPinned === true),
    hasUnpinned: messages.some(item => item.isPinned !== true),
  };
}
/**
 * InboxPageStore owns the Inbox page fan-out protocol: every optimistic or
 * reconciled page change must reach the active page, the in-memory
 * query-keyed cache, and the persisted module cache exactly once, with the
 * same pin-ordering and drop rules. Route surfaces subscribe to the active
 * page through the host callbacks; they never touch the caches directly.
 *
 * Framework-free and unit-testable: the host supplies the active query, the
 * current page, and a commit callback.
 */

export type InboxPageTransform = (
  page: InboxPage,
  context: { active: boolean; queryKey: string },
) => InboxPage;
export type InboxPageStoreHost = {
  userId: string;
  getActiveQuery: () => InboxQuery;
  getActivePage: () => InboxPage;
  /** Commit the next active page (state + ref mirror). May receive an updater. */
  commitActivePage: (
    next: InboxPage | ((current: InboxPage) => InboxPage),
  ) => void;
};
export type InboxPageFanOutOptions = {
  /** Also write the next active page into the in-memory cache. Default true. */
  cacheActive?: boolean;
  /** Persist the next active page to the module cache. Default true. */
  persistActive?: boolean;
  /** Which persisted module-cache pages receive the transform. Default "skip-active". */
  persistedScope?: "all" | "skip-active" | "none";
  /** Drop a non-active cached entry instead of transforming it. */
  dropCachedEntry?: (queryKey: string) => boolean;
};
export class InboxPageStore {
  /** Query-keyed in-memory page cache (was inboxCacheRef). */
  private cache = new Map<string, InboxPage>();
  /** Locally edited drafts that win over page state. */
  readonly draftOverrides = new Map<string, PendingEmailDraft>();
  /** Drafts hidden from the Inbox after save. */
  readonly collapsedDraftIds = new Set<string>();

  constructor(private readonly host: InboxPageStoreHost) {}

  getPage(key: string) {
    return this.cache.get(key);
  }

  rememberPage(key: string, page: InboxPage) {
    this.cache.set(key, page);
  }

  cachePage(query: InboxQuery, page: InboxPage) {
    this.rememberPage(inboxCacheKey(query), page);
    setCachedInboxPage(this.host.userId, query, page);
  }

  clearPages() {
    this.cache.clear();
  }

  reconcileCachedPages(reconcile: (page: InboxPage) => InboxPage) {
    for (const [key, page] of this.cache) this.cache.set(key, reconcile(page));
    updateCachedInboxPagesForUser(this.host.userId, reconcile);
  }

  snapshot() {
    return {
      activeKey: inboxCacheKey(this.host.getActiveQuery()),
      cache: new Map(this.cache),
      navigationUnreadCounts: getCachedInboxUnreadCounts(this.host.userId),
      page: this.host.getActivePage(),
    };
  }

  restore(snapshot: ReturnType<InboxPageStore["snapshot"]>) {
    const query = this.host.getActiveQuery();
    if (inboxCacheKey(query) !== snapshot.activeKey) {
      this.clearPages();
      updateCachedInboxPagesForUser(this.host.userId, () => undefined);
      return false;
    }
    this.host.commitActivePage(snapshot.page);
    this.cache = new Map(snapshot.cache);
    this.cache.set(snapshot.activeKey, snapshot.page);
    setCachedInboxPage(this.host.userId, query, snapshot.page);
    const originals = new Map(
      snapshot.page.messages.map((message) => [message.id, message]),
    );
    updateCachedInboxPagesForUser(this.host.userId, (page) => {
      let changed = false;
      const unreadCounts = { ...page.unreadCounts };
      const messages = page.messages.map((message) => {
        const original = originals.get(message.id);
        if (!original) return message;
        changed = true;
        if (message.isUnread !== original.isUnread) {
          unreadCounts[message.workflowState] = Math.max(
            0,
            unreadCounts[message.workflowState] + (original.isUnread ? 1 : -1),
          );
        }
        return original;
      });
      if (!changed) return page;
      const orderedMessages = [
        ...messages.filter((message) => message.isPinned === true),
        ...messages.filter((message) => message.isPinned !== true),
      ];
      return {
        ...page,
        messages: orderedMessages,
        unreadCounts,
        hasPinned: orderedMessages.some((message) => message.isPinned === true),
        hasUnpinned: orderedMessages.some(
          (message) => message.isPinned !== true,
        ),
      };
    });
    if (snapshot.navigationUnreadCounts)
      setCachedInboxUnreadCounts(
        this.host.userId,
        snapshot.navigationUnreadCounts,
      );
    return true;
  }

  /** The one fan-out protocol: active page + in-memory cache + persisted cache. */
  applyPageTransform(
    transform: InboxPageTransform,
    options: InboxPageFanOutOptions = {},
  ) {
    const activeKey = inboxCacheKey(this.host.getActiveQuery());
    const cacheActive = options.cacheActive !== false;
    const persistActive = options.persistActive !== false;
    const persistedScope = options.persistedScope ?? "skip-active";

    this.host.commitActivePage((current) => {
      const next = transform(current, { active: true, queryKey: activeKey });
      if (cacheActive) this.cache.set(activeKey, next);
      if (persistActive) {
        setCachedInboxPage(this.host.userId, this.host.getActiveQuery(), next);
      }
      return next;
    });

    for (const [key, page] of [...this.cache]) {
      if (cacheActive && key === activeKey) continue;
      if (options.dropCachedEntry?.(key)) {
        this.cache.delete(key);
        continue;
      }
      this.cache.set(key, transform(page, { active: false, queryKey: key }));
    }

    if (persistedScope !== "none") {
      updateCachedInboxPagesForUser(this.host.userId, (page, queryKey) => {
        if (persistedScope === "skip-active" && queryKey === activeKey) {
          return page;
        }
        if (options.dropCachedEntry?.(queryKey)) return undefined;
        return transform(page, { active: false, queryKey });
      });
    }
  }

  /** Server-confirmed pin state for one message across every cached page. */
  reconcileMarkerMessage(updatedMessage: InboxMessageListItem) {
    this.applyPageTransform((page, { queryKey }) =>
      updatePinInPage(page, queryKey, updatedMessage.id, message => ({
        ...updatedMessage,
        isUnread: message.isUnread,
        openedAt: message.openedAt,
      })), {
      cacheActive: false,
      persistActive: false,
      persistedScope: "all",
    });
  }

  restorePin(previous: InboxMessageListItem) {
    this.applyPageTransform((page, { queryKey }) =>
      updatePinInPage(page, queryKey, previous.id, message => ({
        ...message,
        isPinned: previous.isPinned,
        pinnedAt: previous.pinnedAt,
      })),
    );
  }

  /** Optimistically remove messages from every page (e.g. archive/done). */
  removeMessages(messageIds: string[]) {
    const removedIds = new Set(messageIds);
    this.applyPageTransform(
      (page) => ({
        ...page,
        messages: page.messages.filter((message) => !removedIds.has(message.id)),
      }),
      { cacheActive: false, persistedScope: "none" },
    );
  }

  /** Optimistic flag/pin for one message, with flagged-view eviction on unflag. */
  applyMarkerCommand(
    message: InboxMessageListItem,
    command: "flag" | "unflag" | "pin" | "unpin",
  ) {
    const now = new Date().toISOString();
    const isFlagCommand = command === "flag" || command === "unflag";
    const markerEnabled = command === "flag" || command === "pin";
    if (!isFlagCommand) {
      this.applyPageTransform((page, { queryKey }) => {
        const next = updatePinInPage(page, queryKey, message.id, item => ({
          ...item,
          isPinned: markerEnabled,
          pinnedAt: markerEnabled ? (item.pinnedAt ?? now) : undefined,
        }));
        if (next === page) return page;
        const { nextCursor: _nextCursor, ...pageWithoutCursor } = next;
        return pageWithoutCursor;
      });
      return;
    }

    const removeFromFlaggedView =
      command === "unflag" && this.host.getActiveQuery().flagged === true;
    const updatePage: InboxPageTransform = (page, { active }) => {
      const pageUsesFlaggedFilter = active || false;
      let messages = page.messages.map((item) =>
        item.id === message.id
          ? {
              ...item,
              isFlagged: markerEnabled,
              flaggedAt: markerEnabled ? (item.flaggedAt ?? now) : undefined,
            }
          : item,
      );
      if (removeFromFlaggedView && pageUsesFlaggedFilter) {
        messages = messages.filter((item) => item.id !== message.id);
      }
      messages = [
        ...messages.filter((item) => item.isPinned === true),
        ...messages.filter((item) => item.isPinned !== true),
      ];
      const { nextCursor: _nextCursor, ...pageWithoutCursor } = page;
      const counts = { ...page.counts };
      if (removeFromFlaggedView && pageUsesFlaggedFilter) {
        counts[message.workflowState] = Math.max(
          0,
          counts[message.workflowState] - 1,
        );
      }
      return {
        ...pageWithoutCursor,
        counts,
        messages,
        hasPinned: messages.some((item) => item.isPinned === true),
        hasUnpinned: messages.some((item) => item.isPinned !== true),
      };
    };
    const dropStaleFlaggedVariant = (queryKey: string) =>
      command === "unflag" && queryKey.split("|")[4] === "flagged";
    this.applyPageTransform(updatePage, {
      dropCachedEntry: dropStaleFlaggedVariant,
    });
  }

  /** Optimistic flag/pin for a bulk selection, with flagged-view eviction on unflag. */
  applyBulkMarkerState(
    action: "flag" | "unflag" | "pin" | "unpin",
    messageIds: string[],
  ) {
    const targetIds = new Set(messageIds);
    const now = new Date().toISOString();
    const flagAction = action === "flag" || action === "unflag";
    const enabled = action === "flag" || action === "pin";
    const removeFromActive =
      action === "unflag" && this.host.getActiveQuery().flagged === true;
    const updatePage: InboxPageTransform = (page, { active }) => {
      let messages = page.messages.map((message) =>
        !targetIds.has(message.id)
          ? message
          : flagAction
            ? {
                ...message,
                isFlagged: enabled,
                flaggedAt: enabled ? (message.flaggedAt ?? now) : undefined,
              }
            : {
                ...message,
                isPinned: enabled,
                pinnedAt: enabled ? (message.pinnedAt ?? now) : undefined,
              },
      );
      if (removeFromActive && active) {
        messages = messages.filter((message) => !targetIds.has(message.id));
      }
      messages = [
        ...messages.filter((message) => message.isPinned === true),
        ...messages.filter((message) => message.isPinned !== true),
      ];
      const { nextCursor: _nextCursor, ...pageWithoutCursor } = page;
      const counts = { ...page.counts };
      if (removeFromActive && active) {
        for (const message of page.messages) {
          if (targetIds.has(message.id)) {
            counts[message.workflowState] = Math.max(
              0,
              counts[message.workflowState] - 1,
            );
          }
        }
      }
      return {
        ...pageWithoutCursor,
        counts,
        messages,
        hasPinned: messages.some((message) => message.isPinned === true),
        hasUnpinned: messages.some((message) => message.isPinned !== true),
      };
    };
    const dropStaleFlaggedVariant = (queryKey: string) =>
      action === "unflag" && queryKey.split("|")[4] === "flagged";
    this.applyPageTransform(updatePage, {
      dropCachedEntry: dropStaleFlaggedVariant,
    });
  }

  /** Apply a draft edit to the draft everywhere it appears, and remember the override. */
  updateDraft(
    draftId: string,
    updater: (draft: PendingEmailDraft) => PendingEmailDraft,
    fallbackDraft?: PendingEmailDraft,
  ) {
    let latestDraft: PendingEmailDraft | null = null;
    const updatePage: InboxPageTransform = (page) => ({
      ...page,
      messages: page.messages.map((message) => {
        const currentDraft = inboxMessageDrafts(message).find(
          (draft) => draft.id === draftId,
        );
        if (!currentDraft) return message;
        latestDraft = updater(
          this.draftOverrides.get(draftId) ?? currentDraft,
        );
        return withInboxMessageDraft(
          message,
          latestDraft,
        ) as InboxMessageListItem;
      }),
    });
    this.host.commitActivePage((current) =>
      updatePage(current, { active: true, queryKey: inboxCacheKey(this.host.getActiveQuery()) }),
    );
    for (const [key, page] of [...this.cache]) {
      this.cache.set(key, updatePage(page, { active: false, queryKey: key }));
    }
    if (!latestDraft) {
      const workspaceDraft = this.draftOverrides.get(draftId) ?? fallbackDraft;
      latestDraft = workspaceDraft ? updater(workspaceDraft) : null;
    }
    if (latestDraft) {
      this.draftOverrides.set(draftId, latestDraft);
    }
  }

  /** Remove a draft everywhere; collapse hides it until the next reload. */
  removeDraft(draftId: string, options: { collapse: boolean }) {
    if (options.collapse) this.collapsedDraftIds.add(draftId);
    this.draftOverrides.delete(draftId);
    const removeFromPage: InboxPageTransform = (page) => ({
      ...page,
      messages: page.messages.map((message) =>
        inboxMessageDrafts(message).some((draft) => draft.id === draftId)
          ? (withoutInboxMessageDraft(message, draftId) as InboxMessageListItem)
          : message,
      ),
    });
    this.host.commitActivePage((current) =>
      removeFromPage(current, { active: true, queryKey: inboxCacheKey(this.host.getActiveQuery()) }),
    );
    for (const [key, page] of [...this.cache]) {
      this.cache.set(key, removeFromPage(page, { active: false, queryKey: key }));
    }
    updateCachedInboxPagesForUser(this.host.userId, (page, queryKey) =>
      removeFromPage(page, { active: false, queryKey }),
    );
  }

  /** Re-apply draft overrides/collapses to a freshly loaded page. */
  applyDraftOverrides(page: InboxPage): InboxPage {
    if (this.draftOverrides.size === 0 && this.collapsedDraftIds.size === 0) {
      return page;
    }
    let changed = false;
    const messages = page.messages.map((message) => {
      let next = message as Parameters<typeof withoutInboxMessageDraft>[0];
      for (const draft of inboxMessageDrafts(message)) {
        if (this.collapsedDraftIds.has(draft.id)) {
          next = withoutInboxMessageDraft(next, draft.id);
          changed = true;
          continue;
        }
        const override = this.draftOverrides.get(draft.id);
        if (!override) continue;
        next = withInboxMessageDraft(next, override);
        changed = true;
      }
      return next as InboxMessageListItem;
    });
    return changed ? { ...page, messages } : page;
  }
}
