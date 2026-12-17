"use client";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { useLocale } from "next-intl";
import { onChange } from "@/lib/change-events";
import { emailHasState } from "@/lib/email-attention";
import { localDateKey } from "@/lib/today-model";
import { useInboxRealtime } from "../manager-workspace/inbox/use-inbox-realtime";
import { useManagerWorkspace } from "../manager-workspace/ManagerWorkspaceProvider";
import { useSharedUpdateActions } from "../manager-workspace/use-shared-update-actions";
import type { TodayProjectionControl } from "./today-projection-context";
import { observeTodayProjection, reconcileToday, todayFocusSources, type TodaySources } from "./today-projection";
import { useProductTransport } from "@/lib/product-transport/context";
import { createTodaySourceLoader, type TodaySourceReads } from "./today-source-loader";
import { activityProposalSources } from "@/lib/today-activity";
import { emailIdsOf } from "./today-mail-sync";
import { resolveTodayProposal } from "./today-item-lifecycle";
import { newestEmailIds } from "@/lib/today-thread";
import { useTodayState } from "./today-state";
import { useTodayFocus } from "./use-today-focus";
/**
 * Hosts the Today projection above the Today page, so the page and the nav
 * badge read one result and Today need not stay mounted to keep the badge
 * live. Loading and freshness are in `today-source-loader`; reconciliation is
 * in `today-projection`. This file binds them to React and to the sources
 * that are still hooks: Today state, shared Update actions, Inbox realtime
 * and the focus assessment.
 */

/** Supplies the reads for one User. By default the product transport's reads; tests and previews can supply their own. */
export type TodayReadsFactory = (owner: string) => TodaySourceReads;
function useTodayProjectionHost(control: TodayProjectionControl, readsFor?: TodayReadsFactory) {
  const manager = useManagerWorkspace();
  const transport = useProductTransport();
  const locale = useLocale();
  const enabled = control !== null;
  const open = control?.open === true;
  // The surface owns AI availability and its own view; it reports what the focus assessment needs.
  const [focusInput, setFocusInput] = useState({ aiReady: false, paused: false });
  const reportFocusInput = useCallback((next: { aiReady: boolean; paused: boolean }) =>
    setFocusInput(current => current.aiReady === next.aiReady && current.paused === next.paused ? current : next), []);
  const [today, changeToday] = useTodayState(manager.userId);
  // Loading and freshness live in a plain module; this hook only binds it to React.
  const [loader] = useState(() => createTodaySourceLoader(readsFor ? readsFor(manager.userId) : transport.today));
  // Ordinary state, not a synchronous external store: each source's arrival renders on the next
  // tick, so a Proposal can show on its own before its Update arrives, as the page always did.
  const [loaded, setLoaded] = useState(loader.getSnapshot);
  useEffect(() => {
    const publish = () => setLoaded(loader.getSnapshot());
    const unsubscribe = loader.subscribe(publish);
    // Close the gap between render and subscription without scheduling a redundant update.
    if (loaded !== loader.getSnapshot()) publish();
    return unsubscribe;
  }, [loader, loaded]);
  useEffect(() => { loader.setControl(enabled ? { open } : null); }, [loader, enabled, open]);
  useEffect(() => () => loader.setControl(null), [loader]);
  const pinnedEmailIds = Object.values(today?.mailPins ?? {}).filter(message => emailHasState(message, today?.pinned)).map(message => message.id).sort().join(",");
  useEffect(() => {
    loader.setPinned(pinnedEmailIds, Object.values(today?.mailPins ?? {}).filter(message => pinnedEmailIds.split(",").includes(message.id)));
  }, [loader, pinnedEmailIds, today]);
  useEffect(() => {
    const resolved = (event: Event) => {
      const result = (event as CustomEvent<{ ownerId: string; id: string; title: string; status: string; updatedAt: string }>).detail;
      if (result?.ownerId !== manager.userId || !["approved", "rejected"].includes(result.status)) return;
      // Usually already recorded by whoever resolved it; the transition is then a no-op and nothing is written.
      changeToday(state => resolveTodayProposal(state, result).state);
      loader.changeProposals(current => current.filter(packet => packet.id !== result.id));
      // A revised proposal can replace the row we originally loaded. Reconcile its predecessor too.
      loader.reload();
    };
    return onChange("proposalResolved", resolved);
  }, [loader, manager.userId, changeToday]);
  useInboxRealtime(manager.userId, Boolean(manager.userId && open), {
    scope: "today",
    ignoreMessage: () => false,
    invalidate: () => {},
    refresh: loader.refreshInbox,
    projectAttentionChanged: loader.refreshProjects,
    connectionChanged: loader.setRealtimeConnected,
    refreshOnVisibility: false,
  });

  const { referenceTime, projects, calendarEvents, inboxMessages, pinnedEmails, proposals, updates: updateFeed } = loaded;
  const referenceDay = localDateKey(referenceTime);
  const sharedUpdateActions = useSharedUpdateActions(updateFeed?.messages ?? []);
  // The loader says which source failed; the page chooses the wording.
  const { loading, failed } = loaded;
  const calendarLoading = loading.calendar, inboxLoading = loading.inbox;
  const proposalsLoading = loading.proposals, projectsLoading = loading.projects, updatesLoading = loading.updates;
  const calendarError = failed.calendar, inboxError = failed.inbox !== "";
  const proposalsError = failed.proposals, projectsError = failed.projects, updatesError = failed.updates;
  // Which mail belongs together depends on the whole mailbox, so the server decides it.
  const threadIds = useMemo(() => newestEmailIds([
    ...[...inboxMessages, ...pinnedEmails].map(message => ({ ids: emailIdsOf(message), at: message.receivedAt })),
    ...proposals.map(packet => ({ ids: activityProposalSources(packet), at: packet.updatedAt })),
  ]).join(","), [inboxMessages, pinnedEmails, proposals]);
  const [emailThreads, setEmailThreads] = useState<string[][]>([]);
  useEffect(() => {
    if (!enabled || !threadIds) return;
    const controller = new AbortController();
    // Without an answer each email keeps its own row, as it would if nothing were related.
    void transport.todayActions.relatedThreads(threadIds.split(","), controller.signal)
      .then(result => { if (!controller.signal.aborted) setEmailThreads(result.threads); }).catch(() => {});
    return () => controller.abort();
  }, [enabled, threadIds, transport.todayActions]);
  const { actions: updateActionList, hiddenMessageIds, knownMessageIds, ready: updateActionsReady, error: updateActionsError } = sharedUpdateActions;
  const sources = useMemo<TodaySources>(() => ({
    now: referenceTime, projects, calendarEvents, inboxMessages, pinnedEmails, proposals, emailThreads,
    updates: updateFeed,
    updateActions: { actions: updateActionList, hiddenMessageIds, knownMessageIds, ready: updateActionsReady, error: updateActionsError },
    workspace: { tasks: manager.workspace.tasks, calendarItems: manager.workspace.calendarItems, contacts: manager.workspace.contacts },
    state: today ?? undefined,
  }), [referenceTime, projects, calendarEvents, inboxMessages, pinnedEmails, proposals, emailThreads, updateFeed,
    updateActionList, hiddenMessageIds, knownMessageIds, updateActionsReady, updateActionsError,
    manager.workspace.tasks, manager.workspace.calendarItems, manager.workspace.contacts, today]);
  const day = localDateKey(referenceTime)!;
  const focusSources = todayFocusSources(sources);
  const focus = useTodayFocus(manager.userId, day, locale, focusSources, focusInput.aiReady && open && !focusInput.paused &&
    !projectsLoading && !inboxLoading && !projectsError && !inboxError);
  const assessment = focusInput.aiReady && focus.result && !focus.result.incomplete ? focus.result : undefined;
  // The focus hook rebuilds these objects every render; their content is the dependency.
  const focusKey = JSON.stringify([assessment, focus.reviewedSources]);
  const projection = useMemo(() => reconcileToday(sources, { assessment, reviewedSources: focus.reviewedSources }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sources, focusKey]);
  const workSettled = !projectsLoading && !projectsError;
  const mailSettled = !inboxLoading && !proposalsLoading && !inboxError && !proposalsError;
  const scheduleSettled = !calendarLoading && !projectsLoading && !calendarError && !projectsError;
  const updatesSettled = !updatesLoading && !updatesError;
  useEffect(() => {
    if (!today) return;
    changeToday(current => observeTodayProjection(current, projection,
      { work: workSettled, mail: mailSettled, schedule: scheduleSettled, updates: updatesSettled }));
  }, [today, changeToday, projection, workSettled, mailSettled, scheduleSettled, updatesSettled]);

  return {
    today, changeToday, referenceTime, referenceDay, day, projection, focusSources, assessment,
    inboxMessages, pinnedEmails, proposals, setProposals: loader.changeProposals, updateFeed, sharedUpdateActions, reload: loader.reload,
    calendarLoading, inboxLoading, proposalsLoading, projectsLoading, updatesLoading,
    failed,
    setFocusInput: reportFocusInput,
  };
}
export type TodayProjectionHost = ReturnType<typeof useTodayProjectionHost>;
/** What the runner reports to the provider: the host and the unseen count for one User. */
export type TodayProjectionPublication = { owner: string; host: TodayProjectionHost; unseen: { owner: string; count: number } };
export type TodayProjectionRunnerProps = {
  owner: string;
  enabled: boolean;
  open: boolean;
  reads?: TodayReadsFactory;
  publish: (publication: TodayProjectionPublication) => void;
};
/**
 * Runs the projection and publishes it to the provider in `today-projection-provider`, which holds
 * the contexts. This module is loaded on demand so that the loading code stays out of the shared
 * bundle every route downloads; nothing the layout imports may import it statically.
 *
 * It is memoized on purpose: it renders from its own state and republishes after each render, so a
 * re-render caused by its own publication would loop.
 */
export const TodayProjectionRunner = memo(function TodayProjectionRunner({ owner, enabled, open, reads, publish }: TodayProjectionRunnerProps) {
  const control = useMemo<TodayProjectionControl>(() => enabled ? { open } : null, [enabled, open]);
  const host = useTodayProjectionHost(control, reads);
  const count = host.projection.unseenTotal;
  // A layout effect, so the provider re-renders before the browser paints and consumers see the
  // new host in the same frame instead of one frame later.
  useLayoutEffect(() => {
    publish({ owner, host, unseen: { owner, count } });
  }, [publish, owner, host, count]);
  return null;
});
