"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import { useEffect, useMemo, useRef, useState } from "react";
import type { RoutedEmailMessage } from "@/lib/types";
import type { useToast } from "@/components/primitives/Toast";
import type { InboxQuery } from "./inbox-cache";
import { InboxProjectionStore } from "./inbox/inbox-projection-store";
type InboxProjectionOptions = {
  userId: string;
  active: boolean;
  readerMessageId: string | undefined | null;
  inboxPreferencesReady: boolean;
  mailSetupReady: boolean;
  initialInboxQuery: InboxQuery;
  activeInboxQuery: InboxQuery;
  emailMessages: RoutedEmailMessage[];
  onRowsLoaded: () => void;
  toast: ReturnType<typeof useToast>["toast"];
};
/**
 * Connects a mounted Inbox to its projection store. The store owns the pages, counts, read state,
 * requests and commands; this hook hands it the surface's inputs, re-renders on its snapshots, and
 * turns its error events into toasts. The surface sets the store's command host itself.
 */
export function useInboxProjection({
  userId, active, readerMessageId, inboxPreferencesReady, mailSetupReady,
  initialInboxQuery, activeInboxQuery, emailMessages, onRowsLoaded, toast,
}: InboxProjectionOptions) {
  const transport = useProductTransport();
  // One store per signed-in owner; the initial query and transport only seed it.
  const store = useMemo(
    () => new InboxProjectionStore({ userId, transport, initialQuery: initialInboxQuery, fallbackMessages: emailMessages, mailSetupReady }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [userId],
  );
  store.setActiveQuery(activeInboxQuery);
  store.setGates({ active, readerOpen: Boolean(readerMessageId), preferencesReady: inboxPreferencesReady });
  store.setFallbackMessages(emailMessages);
  store.setEvents({
    rowsLoaded: onRowsLoaded,
    error: (message) => toast({ tone: "error", body: message, durationMs: 6000 }),
  });
  // Not useSyncExternalStore: it renders store changes in a synchronous pass of their own, apart from
  // the surface's state set in the same tick, and the list and reader then render a half-updated
  // frame. Plain state keeps them in one batch. The snapshot is read again on subscribing, so a change
  // made between render and subscription is not lost.
  const [published, setState] = useState(store.getSnapshot);
  // A new owner's first render precedes the subscription change. Never filter the previous owner's rows.
  const state = published.userId === userId ? published : store.getSnapshot();
  useEffect(() => {
    const publish = () => setState(store.getSnapshot());
    const unsubscribe = store.subscribe(publish);
    // Close the gap between render and subscription without scheduling a redundant update.
    if (state !== store.getSnapshot()) publish();
    return unsubscribe;
  }, [store, state]);

  useEffect(() => store.attach(), [store]);
  useEffect(() => { store.cancelPagination(); }, [activeInboxQuery, store]);
  const wasActive = useRef(active);
  useEffect(() => {
    const resumed = active && !wasActive.current;
    wasActive.current = active;
    if (!active) store.cancelRequests();
    // Keep the global badge while forcing current rows and counts on return.
    if (resumed) store.resume();
  }, [active, store]);

  const view = store.view(activeInboxQuery, state);
  const api = useMemo(() => ({
    loadInbox: (options?: { background?: boolean; passive?: boolean }) => store.load(options),
    loadInboxRef: { current: (options?: { background?: boolean; passive?: boolean }) => { void store.load(options); } },
    loadMoreInbox: () => store.loadMore(),
    prefetchInboxPage: (query: InboxQuery, priority?: "intent") => store.prefetch(query, priority),
    clearInboxCache: () => store.clearCache(),
    /** Drops the cached pages and counts and loads the active query again. */
    reloadInbox: (options?: { background?: boolean; passive?: boolean }) => store.reload(options),
    acceptStartupPage: store.acceptStartupPage.bind(store),
    refreshNavigationCounts: () => store.refreshNavigationCounts(),
    noteExternalMessageChange: () => store.noteExternalMessageChange(),
    setInboxLiveUpdateNotice: (value: boolean) => store.setLiveUpdateNotice(value),
    retryInbox: () => store.retry(),
  }), [store]);

  return {
    ...api,
    inboxStore: store,
    inboxPageRef: store.pageRef,
    inboxFirstLoadComplete: state.firstLoadComplete,
    inboxPageHasRemoteData: state.hasRemoteData,
    inboxLoading: state.loading,
    inboxLoadingMore: state.loadingMore,
    inboxLoadMoreError: state.loadMoreError,
    inboxError: state.error,
    inboxCountError: state.countError,
    inboxLiveUpdateNotice: state.liveUpdateNotice,
    pendingPinMessageIds: state.pendingPins,
    bulkActionBusy: state.bulkActionBusy,
    inboxPageStore: store.pages,
    readState: store.readState,
    activeInboxQueryRef: store.activeQueryRef,
    displayedInboxPage: view.page,
    inboxQueryReady: view.ready,
    displayedInboxUnreadCounts: view.unreadCounts,
    /** Totals for the same scope, including read conversations. */
    displayedInboxCounts: view.counts,
    foregroundLoading: store.foregroundLoading,
  };
}
