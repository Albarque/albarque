import { apiGet } from "@/lib/api/client";
import { listGoogleCalendarEvents } from "@/lib/api/calendar";
import * as emailMessagesApi from "@/lib/api/email-messages";
import * as emailLabelsApi from "@/lib/api/email-labels";
import * as inboxApi from "@/lib/api/inbox";
import { getEmailMessageDetail } from "@/lib/api/email-messages";
import { getUpdates, getUpdatesHistory } from "@/lib/api/manager";
import { onChange } from "@/lib/change-events";
import { addLocalDays, localDateKey, selectTodayProposals, startOfLocalDay, type TodayGoogleCalendarEvent, type TodayProject } from "@/lib/today-model";
import { loadTodayUpdatesHistory } from "@/lib/today-updates-history";
import type { ChatMessage, InboxMessageListItem, ReviewPacketSummary } from "@/lib/types";
import { shareUpdatesHistory, shareUpdatesState, subscribeUpdatesRefresh } from "@/lib/updates-refresh";
import { startVisiblePolling } from "@/lib/visible-polling";
import { defaultInboxQuery } from "../manager-workspace/inbox-cache";
import { loadEmailAttention, loadEmailAttentionPage } from "../manager-workspace/inbox/email-attention-loader";
/**
 * Loads the Today sources and keeps them fresh. Plain module: no React, no
 * rendering. Everything it reads comes through `TodaySourceReads`, so tests
 * drive it with in-memory reads and a fake clock.
 */

type UpdatesPage = { messages: ChatMessage[]; nextCursor: string | null; conversationId: string; readAt: string };
/** The seam: every read the Today projection needs. */
export type TodaySourceReads = {
  proposals(signal: AbortSignal): Promise<ReviewPacketSummary[]>;
  projects(signal: AbortSignal): Promise<TodayProject[]>;
  /** Connected-calendar events between two instants; `undefined` when the calendar cannot be read. */
  calendar(start: string, end: string, signal: AbortSignal): Promise<TodayGoogleCalendarEvent[] | undefined>;
  inboxFirstPage(signal: AbortSignal): Promise<{ messages: InboxMessageListItem[]; nextCursor?: string | null }>;
  /** Every attention page, reporting each page as it arrives. */
  inboxAll(signal: AbortSignal, onPage: (messages: InboxMessageListItem[]) => void): Promise<InboxMessageListItem[]>;
  emailDetail(id: string, signal: AbortSignal): Promise<InboxMessageListItem>;
  updatesState(signal: AbortSignal): Promise<{ conversationId: string; readAt: string; dismissedEventIds: string[] }>;
  updatesHistory(before: string | undefined, signal: AbortSignal): Promise<UpdatesPage>;
};
const todayInboxQuery = {
  ...defaultInboxQuery(["suggestions", "important"]),
  conversations: true,
  includeOutgoing: true,
};
/** The production Inbox operations: the HTTP layer itself, since this is the HTTP adapter of the Today reads. */
const httpMailApis = { mailMessages: emailMessagesApi, mailLabels: emailLabelsApi, mailInbox: inboxApi };
/** The production adapter: the product's HTTP routes, sharing in-flight Updates reads with other surfaces. */
export function createHttpTodayReads(owner: string): TodaySourceReads {
  const options = (signal: AbortSignal) => ({ cache: "no-store", signal }) as const;
  return {
    proposals: async () => [],
    projects: async signal => {
      const payload = await apiGet<{ projects?: TodayProject[] }>("/api/projects/attention", "Could not load Projects.", options(signal));
      if (!Array.isArray(payload.projects)) throw new Error("Could not load Projects.");
      return payload.projects;
    },
    calendar: async (start, end, signal) =>
      (await listGoogleCalendarEvents(start, end, signal, true))?.events as TodayGoogleCalendarEvent[] | undefined,
    inboxFirstPage: signal => loadEmailAttentionPage(httpMailApis, todayInboxQuery, signal),
    inboxAll: (signal, onPage) => loadEmailAttention(httpMailApis, todayInboxQuery, signal, onPage),
    emailDetail: (id, signal) => getEmailMessageDetail(id, {
      request: "Could not refresh pinned email.", missingMessage: "Could not refresh pinned email.",
    }, { signal }),
    updatesState: signal => shareUpdatesState(owner, "state", () => getUpdates(), signal),
    updatesHistory: (before, signal) => before
      ? getUpdatesHistory(before, signal)
      : shareUpdatesHistory(owner, "first-page", shared => getUpdatesHistory(undefined, shared), signal),
  };
}
export type TodaySourcesState = {
  referenceTime: Date;
  calendarEvents: TodayGoogleCalendarEvent[];
  inboxMessages: InboxMessageListItem[];
  pinnedEmails: InboxMessageListItem[];
  proposals: ReviewPacketSummary[];
  projects: TodayProject[];
  updates?: { id: string; messages: ChatMessage[]; readAt: string; dismissedEventIds: string[] };
  loading: { calendar: boolean; inbox: boolean; proposals: boolean; projects: boolean; updates: boolean };
  /** Which sources failed their latest read. Inbox says which part failed. */
  failed: { calendar: boolean; inbox: "" | "load" | "pinned"; proposals: boolean; projects: boolean; updates: boolean };
};
/** `null` leaves the loader idle. `open` says whether the User is looking at Today. */
export type TodayLoaderControl = { open: boolean } | null;
export function createTodaySourceLoader(reads: TodaySourceReads) {
  let state: TodaySourcesState = {
    referenceTime: new Date(),
    calendarEvents: [], inboxMessages: [], pinnedEmails: [], proposals: [], projects: [],
    loading: { calendar: true, inbox: true, proposals: true, projects: true, updates: true },
    failed: { calendar: false, inbox: "", proposals: false, projects: false, updates: false },
  };
  const listeners = new Set<() => void>();
  let batching = 0, dirty = false;
  const emit = () => {
    if (batching) { dirty = true; return; }
    for (const listener of [...listeners]) listener();
  };
  const set = (patch: Partial<TodaySourcesState>) => { state = { ...state, ...patch }; emit(); };
  const setLoading = (patch: Partial<TodaySourcesState["loading"]>) => set({ loading: { ...state.loading, ...patch } });
  const setFailed = (patch: Partial<TodaySourcesState["failed"]>) => set({ failed: { ...state.failed, ...patch } });
  const batch = (run: () => void) => {
    batching++;
    try { run(); } finally {
      if (--batching === 0 && dirty) { dirty = false; emit(); }
    }
  };

  // What the freshness rules depend on.
  let enabled = false, open = false, backgroundReady = false, realtimeConnected = false;
  let reloadVersion = 0, updatesReloadVersion = 0, inboxRefreshVersion = 0, projectsRefreshVersion = 0;
  let projectReadSequence = 0;
  let pinnedKey = "", pinnedSnapshots: InboxMessageListItem[] = [];
  // What survives a restart of a rule.
  let sourcesSettled = false, updateHistorySettled = false;
  let previousInbox: { open: boolean; inbox: number; overall: number } | undefined;

  const canRefresh = () => enabled && (open || backgroundReady);
  const referenceDay = () => localDateKey(state.referenceTime);

  // Each rule restarts when one of its dependencies changes, in the order below.
  type Rule = { deps: () => unknown[]; run: () => void | (() => void); last?: unknown[]; stop?: void | (() => void) };
  const rules: Rule[] = [];
  const rule = (deps: Rule["deps"], run: Rule["run"]) => { rules.push({ deps, run }); };
  let syncing = false, again = false;
  function sync() {
    if (syncing) { again = true; return; }
    syncing = true;
    try {
      do {
        again = false;
        for (const item of rules) {
          const next = item.deps();
          if (item.last && next.length === item.last.length && next.every((value, index) => Object.is(value, item.last![index]))) continue;
          item.stop?.();
          item.last = next;
          item.stop = item.run();
        }
      } while (again);
    } finally { syncing = false; }
  }

  // Finding IDs identify one review. Keep confirmed decisions when an older history read finishes later.
  const resolvedCalendarReviews = new Set<string>();
  const applyCalendarResolutions = (messages: ChatMessage[]) => messages.map(message => {
    const finding = message.updateFinding;
    return finding && !finding.dismissed && resolvedCalendarReviews.has(finding.id)
      ? { ...message, updateFinding: { ...finding, dismissed: true } }
      : message;
  });
  rule(() => [enabled], () => {
    if (!enabled) return;
    return onChange("calendarReviewResolved", event => {
      const id = (event as CustomEvent<string>).detail;
      resolvedCalendarReviews.add(id);
      const updates = state.updates;
      if (updates?.messages.some(message => message.updateFinding?.id === id && !message.updateFinding.dismissed)) {
        set({ updates: { ...updates, messages: applyCalendarResolutions(updates.messages) } });
      }
    });
  });

  // Pinned mail keeps its saved snapshot until the current message arrives.
  rule(() => [enabled, pinnedKey, reloadVersion], () => {
    if (!enabled) return;
    const controller = new AbortController();
    const snapshots = pinnedSnapshots;
    set({ pinnedEmails: snapshots });
    if (!snapshots.length) return () => controller.abort();
    void Promise.all(snapshots.map(async snapshot => {
      const message = await reads.emailDetail(snapshot.id, controller.signal);
      return { ...message, deliveryCopies: message.deliveryCopies ?? snapshot.deliveryCopies };
    })).then(messages => {
      if (!controller.signal.aborted) set({ pinnedEmails: messages });
    }).catch(() => {
      if (!controller.signal.aborted) setFailed({ inbox: "pinned" });
    });
    return () => controller.abort();
  });

  // With Today closed, wait before the first background read.
  rule(() => [enabled, open, backgroundReady], () => {
    if (!enabled) return;
    if (open) { if (!backgroundReady) { backgroundReady = true; again = true; } return; }
    if (backgroundReady) return;
    const timer = window.setTimeout(() => { backgroundReady = true; sync(); }, 15_000);
    return () => window.clearTimeout(timer);
  });

  // Routine source refresh, and the events that ask for one.
  rule(() => [canRefresh()], () => {
    if (!canRefresh()) return;
    let lastRefresh = Date.now();
    const reload = () => { lastRefresh = Date.now(); reloadVersion++; sync(); };
    const refresh = () => {
      if (document.hidden || Date.now() - lastRefresh < 1500) return;
      reload();
    };
    const stopPolling = startVisiblePolling(90_000, 180_000, refresh, refresh);
    document.addEventListener("visibilitychange", refresh);
    // A completed review can leave the queue during the passive refresh cooldown.
    const stopReload = onChange("review", reload);
    const stopUpdates = onChange("updates", refresh);
    return () => {
      stopPolling();
      document.removeEventListener("visibilitychange", refresh);
      stopReload();
      stopUpdates();
    };
  });

  // Mailbox changes; a short poll stands in while realtime is down.
  rule(() => [open, canRefresh(), realtimeConnected], () => {
    if (!canRefresh()) return;
    const refresh = () => { if (!document.hidden) { inboxRefreshVersion++; sync(); } };
    const stopPolling = open && !realtimeConnected ? startVisiblePolling(15_000, 15_000, refresh, refresh) : undefined;
    const stopMailbox = onChange("emailConversation", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      stopPolling?.();
      stopMailbox();
      document.removeEventListener("visibilitychange", refresh);
    };
  });

  // Inbox attention.
  rule(() => [open, canRefresh(), inboxRefreshVersion, reloadVersion], () => {
    if (!canRefresh() || document.hidden) return;
    const controller = new AbortController();
    const signal = controller.signal;
    setFailed({ inbox: "" });
    // A closed Today, or a mailbox change alone, reads only the first page.
    // Older obligations are reconciled when the User opens Today.
    const firstPageOnly = !open || (
      previousInbox?.open === true && previousInbox.overall === reloadVersion && previousInbox.inbox !== inboxRefreshVersion
    );
    previousInbox = { open, inbox: inboxRefreshVersion, overall: reloadVersion };
    const showFresh = (messages: InboxMessageListItem[]) => {
      if (signal.aborted) return;
      set({ inboxMessages: [...new Map([...state.inboxMessages, ...messages].map(message => [message.id, message])).values()] });
    };
    const snapshot = firstPageOnly
      ? reads.inboxFirstPage(signal).then(page => {
        if (!page.nextCursor) return page.messages;
        showFresh(page.messages);
        return undefined;
      })
      : reads.inboxAll(signal, showFresh);
    void snapshot.then(messages => {
      if (!signal.aborted && messages) set({ inboxMessages: messages });
    }).catch(() => {
      if (!signal.aborted) setFailed({ inbox: "load" });
    }).finally(() => {
      if (!signal.aborted) setLoading({ inbox: false });
    });
    return () => controller.abort();
  });

  async function readProjectAttention(signal: AbortSignal, publish: (apply: () => void) => void = apply => apply()) {
    const sequence = ++projectReadSequence;
    const current = () => !signal.aborted && sequence === projectReadSequence;
    setLoading({ projects: true });
    try {
      const projects = await reads.projects(signal);
      publish(() => {
        if (current()) batch(() => { set({ projects }); setFailed({ projects: false }); });
      });
    } catch {
      publish(() => { if (current()) setFailed({ projects: true }); });
    } finally {
      publish(() => { if (current()) setLoading({ projects: false }); });
    }
  }

  // A saved handoff needs only project attention and should not wait on other sources.
  rule(() => [canRefresh(), projectsRefreshVersion], () => {
    if (!canRefresh() || !projectsRefreshVersion || document.hidden) return;
    const controller = new AbortController();
    void readProjectAttention(controller.signal);
    return () => controller.abort();
  });

  // Proposals, project attention and the connected calendar.
  rule(() => [canRefresh(), reloadVersion, referenceDay()], () => {
    if (!canRefresh() || document.hidden) return;
    let live = true;
    const controller = new AbortController();
    batch(() => {
      set({ referenceTime: new Date() });
      setFailed({ calendar: false, inbox: "", proposals: false, projects: false });
      setLoading({ proposals: true, projects: true, calendar: true });
    });
    again = true; // The reference day may have just changed.

    const initialLoad = !sourcesSettled;
    const pending: Array<() => void> = [];
    const publish = (update: () => void) => {
      if (!live) return;
      if (initialLoad) update();
      else pending.push(update);
    };
    const stage = async <T,>(request: Promise<T>, apply: (value: T) => void, fail: () => void, finish: () => void) => {
      try {
        const value = await request;
        publish(() => apply(value));
      } catch {
        publish(fail);
      } finally {
        publish(finish);
      }
    };
    const start = startOfLocalDay(new Date());
    const end = addLocalDays(start, 2);
    void Promise.all([
      stage(reads.proposals(controller.signal).then(selectTodayProposals),
        proposals => set({ proposals }), () => setFailed({ proposals: true }), () => setLoading({ proposals: false })),
      readProjectAttention(controller.signal, publish),
      stage(reads.calendar(start.toISOString(), end.toISOString(), controller.signal).then(events => {
        if (!events) throw new Error("Calendar unavailable");
        return events;
      }), events => { if (Array.isArray(events)) set({ calendarEvents: events }); },
      () => setFailed({ calendar: true }), () => setLoading({ calendar: false })),
    ]).then(() => {
      if (!live) return;
      sourcesSettled = true;
      // A refresh replaces the previous snapshot only after every source settles.
      // Failed sources keep their previous data and report their own failure.
      batch(() => pending.forEach(update => update()));
    });
    return () => { live = false; controller.abort(); };
  });

  // Updates state and today's history. One owner: the source refresh above never reads this feed.
  rule(() => [open, canRefresh(), referenceDay(), updatesReloadVersion], () => {
    if (!canRefresh()) return;
    const controller = new AbortController();
    let inFlight = false;
    let changedWhileLoading = false;
    const refresh = async (sourceChanged = false) => {
      if (controller.signal.aborted || document.hidden) return;
      if (inFlight) {
        changedWhileLoading ||= sourceChanged;
        return;
      }
      inFlight = true;
      batch(() => { setLoading({ updates: true }); setFailed({ updates: false }); });
      try {
        const updates = await reads.updatesState(controller.signal);
        if (controller.signal.aborted || changedWhileLoading) return;
        if (!updates.conversationId) { set({ updates: undefined }); return; }
        const publishHistory = (page: UpdatesPage) => {
          if (controller.signal.aborted || changedWhileLoading) return;
          // A read marker may advance between metadata and history requests.
          const readAt = Date.parse(page.readAt) > Date.parse(updates.readAt) ? page.readAt : updates.readAt;
          set({ updates: { id: updates.conversationId, messages: applyCalendarResolutions(page.messages), readAt, dismissedEventIds: updates.dismissedEventIds } });
        };
        const page = await loadTodayUpdatesHistory(
          before => reads.updatesHistory(before, controller.signal),
          new Date(), true, updateHistorySettled ? undefined : publishHistory,
        );
        if (controller.signal.aborted || changedWhileLoading) return;
        publishHistory(page);
        updateHistorySettled = true;
      } catch {
        if (!controller.signal.aborted && !changedWhileLoading) setFailed({ updates: true });
      } finally {
        inFlight = false;
        if (!controller.signal.aborted) {
          if (changedWhileLoading) {
            changedWhileLoading = false;
            void refresh();
          } else setLoading({ updates: false });
        }
      }
    };
    void refresh();
    const unsubscribe = subscribeUpdatesRefresh(open ? 60_000 : 90_000, changed => { void refresh(changed); });
    return () => { controller.abort(); unsubscribe(); };
  });

  // The local clock, without fetching; focus and visibility also cover sleep and midnight.
  rule(() => [open], () => {
    if (!open) return;
    const tick = () => { if (!document.hidden) { set({ referenceTime: new Date() }); sync(); } };
    tick();
    const timer = window.setInterval(tick, 30_000);
    window.addEventListener("focus", tick);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", tick);
      document.removeEventListener("visibilitychange", tick);
    };
  });

  return {
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    getSnapshot: () => state,
    /** Switch the loader on, tell it whether Today is open, or leave it idle. */
    setControl(control: TodayLoaderControl) {
      enabled = control !== null;
      open = control?.open === true;
      sync();
    },
    /** The User's pinned mail, as saved. `key` changes when the set of pinned messages does. */
    setPinned(key: string, snapshots: InboxMessageListItem[]) {
      pinnedSnapshots = snapshots;
      if (key === pinnedKey) return;
      pinnedKey = key;
      sync();
    },
    setRealtimeConnected(connected: boolean) { realtimeConnected = connected; sync(); },
    /** A project handoff was saved: read project attention again. */
    refreshProjects() { projectsRefreshVersion++; sync(); },
    /** The mailbox changed: read Inbox attention again. */
    refreshInbox() { inboxRefreshVersion++; sync(); },
    /** Read every source again, Updates included. */
    reload() { reloadVersion++; updatesReloadVersion++; sync(); },
    /** Apply a known change to the loaded Proposals without waiting for the next read. */
    changeProposals(change: (current: ReviewPacketSummary[]) => ReviewPacketSummary[]) { set({ proposals: change(state.proposals) }); },
  };
}
