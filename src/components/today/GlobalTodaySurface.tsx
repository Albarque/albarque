"use client";
import { AutonomousDiscovery } from "./AutonomousDiscovery";
import type { Route } from "next";
import { useProductTransport } from "@/lib/product-transport/context";
import { notifyContextualReviewChanged } from "@/lib/contextual-review-events";
import { actionsForUpdate, updateNewsPreview } from "@/lib/shared-update-actions";
import { TodayActivityFeed, type TodayActivityRow } from "./TodayActivityFeed";
import { useCompletedEmailRequests } from "./use-completed-email-requests";
import type { CompletedEmailRequest } from "@/lib/email-types";
import { TodayCalendarColorGroup } from "./TodayCalendarColorGroup";
import { calendarProposalEventKey, emailPrimaryAction, proposalCalendarChange, proposalPrimaryAction, todayActionKinds, triageFailedNeedsCheck } from "@/lib/today-activity";
import { SharedUpdateActionStatus } from "../manager-workspace/SharedUpdateActionStatus";
import { updateMessageParts } from "@/lib/update-message";
import { calendarSpansWholeDays } from "@/lib/calendar-time-meaning";
import { emailUpdateNoteFiles, emailUpdateNoteText } from "@/lib/update-note-files";
import { emailSenderKind } from "@/lib/email-sender-kind";
import { formatInboxSender } from "../manager-workspace/inbox/inbox-format";
import { todayEmailAction, todayRequestTaskTitle, todayManualTaskDate } from "@/lib/today-sections";
import { Children, useCallback, useContext, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { CalendarDays, CheckCircle2, ChevronRight, Mail, MoreHorizontal, RefreshCw } from "lucide-react";
import { useLocale } from "next-intl";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { emailHasState, emailPresentationKeys } from "@/lib/email-attention";
import { loadClientResource } from "@/lib/client-resource-cache";
import type { ScheduleDay } from "@/lib/today-schedule";
import { acknowledgeUpdateRead } from "@/lib/update-read-receipts";
import { todayCalendarHref, type TodayCalendarEvent, type TodayProjectAttention } from "@/lib/today-model";
import type { ChatMessage, InboxMessageListItem, ReviewPacketSummary, WorkspaceTask } from "@/lib/types";
import { RecurringPublicationLinks } from "../manager-workspace/RecurringPublicationLinks";
import { recurringFindingHref } from "@/lib/recurring-run-link";
import { navigateClient, useClientSearchParams } from "@/lib/client-navigation";
import { patchTaskCommand } from "@/lib/workspace-mutations";
import { localizedCopy } from "@/lib/preferences";
import { useManagerWorkspace } from "../manager-workspace/ManagerWorkspaceProvider";
import { SourceNoteLink } from "../manager-workspace/NoteActions";
import { WorkspacePageHeader } from "../manager-workspace/page-header";
import { ActionMenu } from "../manager-workspace/inbox/action-menu";
import dynamic from "next/dynamic";
import { proposalSubject } from "@/lib/today-thread";
import { TodayItemConversation } from "./TodayItemConversation";
import { OlderEmailReview } from "./OlderEmailReview";
import { AutoClosedMail } from "./AutoClosedMail";
import { emailIdsOf, requestQueueOf, runTodayInboxChange } from "./today-mail-sync";
import { applyTodayTransition, dismissTodayItem, finishTodayItem, reopenTodayItem, restoreTodayItem, toggleTodayItemPin, type TodayItem } from "./today-item-lifecycle";
import { TodayDetailWindow } from "./TodayDetailWindow";
import { TodayDiscoveryNotice, TodayDiscoverySettings } from "./TodayDiscoveryWatch";
import { TodayDiscoveryTrial } from "./TodayDiscoveryTrial";
import { discoveryFeedback } from "./discovery-feedback";
import { TodayItemActions } from "./TodayItemActions";
import { TodayChat, type TodayChatTarget } from "./TodayChat";
import { useAiCapabilities } from "../manager-workspace/AiFeatureNotice";
import { useMailAccounts } from "../email/use-mail-accounts";
import type { Workspace } from "@/lib/types";
import { projectTodayActivity, emailKey, eventKey, projectKey, proposalKey, taskKey, wordFollowUps } from "./today-projection";
import { PrimarySurfaceLoading } from "../manager-workspace/PrimarySurfaceLoading";
import { TodayProjectionControlContext, useOptionalTodayProjection, useTodayProjection } from "./today-projection-context";
import { TodayProjectionProvider } from "./today-projection-provider";
import { changeHiddenPreviews, recordTodayProposalOutcome, seeTodayItem, type DoneTodayItem, type TodayCard } from "./today-state";
import { useOptionalToast } from "../primitives/Toast";
type TodayDetail =
  | { kind: "proposal"; packet: ReviewPacketSummary }
  | { kind: "project"; project: TodayProjectAttention }
  | { kind: "task"; task: WorkspaceTask }
  | { kind: "email"; emailId: string; project?: TodayProjectAttention; conversation?: boolean }
  | { kind: "calendar"; event: TodayCalendarEvent }
  | { kind: "calendar-color"; groupKey: string; title: string }
  | { kind: "update"; message: ChatMessage; conversationId: string; colorGroup?: { groupKey: string; title: string } };
const loadInboxReader = () => import("../manager-workspace/InboxRouteSurface").then(module => module.InboxRouteSurface);
function EmailReaderLoading() {
  const locale = useLocale();
  return <div className="om-today-email-loading" role="status" aria-live="polite">
    {localizedCopy(locale, "Loading email…", "正在加载邮件…", "メールを読み込み中…")}
  </div>;
}
const InboxRouteSurface = dynamic(loadInboxReader, { loading: EmailReaderLoading });
const MOBILE_PREVIEW_LIMIT = 3;
export function GlobalTodaySurface(props: { active?: boolean }) {
  const hosted = useOptionalTodayProjection();
  const inProvider = useContext(TodayProjectionControlContext) !== null;
  // A provider above this surface may still be loading the projection. The surface waits for it
  // inside HostedTodaySurface, and never starts a second projection of its own.
  if (hosted || inProvider) return <HostedTodaySurface {...props} />;
  // Nothing above this surface hosts the projection (a standalone render), so it brings its own.
  return <TodayProjectionProvider control={{ open: props.active ?? true }}><HostedTodaySurface {...props} /></TodayProjectionProvider>;
}
function HostedTodaySurface(props: { active?: boolean }) {
  const manager = useManagerWorkspace();
  const ai = useAiCapabilities(manager.userId, "chat");
  const aiReady = ai?.available === true;
  // Capabilities load while the projection arrives, so the surface is ready as soon as it does.
  const projectionReady = useOptionalTodayProjection() !== null;
  if (!projectionReady) return <PrimarySurfaceLoading />;
  return <GlobalTodaySurfaceContent key={manager.userId} {...props} aiReady={aiReady} />;
}
function GlobalTodaySurfaceContent({ active = true, aiReady }: { active?: boolean; aiReady: boolean }) {
  const productTransport = useProductTransport();
  const { approvalsApi } = useProductTransport();
  const { todayActions } = useProductTransport();
  const { workspaceOps } = useProductTransport();
  const { email } = useProductTransport();
  const manager = useManagerWorkspace();
  const locale = useLocale();
  const search = useClientSearchParams(useSearchParams());
  const showDismissed = search.get("view") === "dismissed";
  const showDone = search.get("view") === "done";
  const showOlder = search.get("view") === "older";
  // A mailbox connected through OAuth returns here; drop the marker so a reload doesn't carry it.
  const [mailConnected] = useState(() => search.get("mail_oauth") === "connected");
  useEffect(() => {
    if (!mailConnected) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("mail_oauth");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  }, [mailConnected]);
  const expandedActivity = search.get("view") === "activity";
  const actionFilter = todayActionKinds.find(kind => kind === search.get("action")) ?? "all";
  function activityHref(kind: typeof todayActionKinds[number], expanded: boolean) {
    const query=new URLSearchParams(search.toString());query.set("action",kind);
    if(expanded)query.set("view","activity");else query.delete("view");
    return `/today?${query}`;
  }
  const host = useTodayProjection();
  const { today, changeToday, referenceTime, referenceDay, day, projection, focusSources, assessment,
    inboxMessages, pinnedEmails, proposals, setProposals, updateFeed, sharedUpdateActions, reload,
    calendarLoading, inboxLoading, proposalsLoading, projectsLoading, updatesLoading, failed, setFocusInput } = host;
  useEffect(() => {
    setFocusInput({ aiReady, paused: showDone || showDismissed });
  }, [setFocusInput, aiReady, showDone, showDismissed]);
  const { toast, dismiss: dismissToast } = useOptionalToast();
  const completedMail = useCompletedEmailRequests(todayActions, active && !showDismissed && !showOlder);
  const zh = locale.startsWith("zh");
  const l = useCallback((en: string, cn: string, ja: string) => localizedCopy(locale, en, cn, ja), [locale]);
  // The host says which source failed; the wording is chosen here.
  const calendarError = failed.calendar ? l("Could not load the connected calendar.", "无法加载已连接的日历。", "連携カレンダーを読み込めませんでした。") : "";
  const inboxError = failed.inbox === "pinned" ? l("Could not refresh pinned email. Try again.", "无法刷新置顶邮件，请重试。", "ピン留めしたメールを更新できませんでした。もう一度お試しください。")
    : failed.inbox ? l("Could not load Inbox.", "无法加载收件箱。", "受信トレイを読み込めませんでした。") : "";
  const proposalsError = failed.proposals ? l("Could not load Proposals.", "无法加载建议。", "提案を読み込めませんでした。") : "";
  const projectsError = failed.projects ? l("Could not load Projects.", "无法加载项目。", "プロジェクトを読み込めませんでした。") : "";
  const updatesError = failed.updates ? l("Could not load Activity history.", "无法加载活动历史。", "アクティビティ履歴を読み込めませんでした。") : "";
  // What a project row says. The projection keeps only the saved next step; the page words the rest.
  const projectAction = (project: TodayProjectAttention) => {
    if (project.reason === "target") return l("Review the overdue target", "查看逾期目标", "期限超過の目標を確認");
    if (project.reason === "milestone") return project.detail;
    return project.nextStep.trim() || project.detail.trim() || l("Review handoff", "查看项目交接", "引き継ぎを確認");
  };
  const [scheduleChoice, setScheduleChoice] = useState<{ date: string; day: ScheduleDay }>();
  const [settledSchedule, setSettledSchedule] = useState<{ date: string; day: ScheduleDay }>();
  const proposalDismissals=useRef(new Set<string>());
  const [detail, setDetail] = useState<TodayDetail>();
  const feedback = discoveryFeedback(today, changeToday);
  const [discoveryOpen, setDiscoveryOpen] = useState<false | "manual" | "settings" | "watch">(false);
  if (!active && discoveryOpen) setDiscoveryOpen(false);
  const closeDetail = useCallback(() => setDetail(undefined), []);
  // Mount the existing progressive reader from list data instead of waiting for
  // expensive conversation hydration before its body-only request can start.
  const readerMessage = detail?.kind === "email" && !detail.project
    ? inboxMessages.find(message => message.id === detail.emailId)
      ?? pinnedEmails.find(message => message.id === detail.emailId)
      ?? Object.values(today?.mailPins ?? {}).find(message => message.id === detail.emailId)
    : undefined;
  const [openingArchiveKey, setOpeningArchiveKey] = useState<string>();
  const archiveLookup = useRef<AbortController | null>(null);
  if (!active && openingArchiveKey) setOpeningArchiveKey(undefined);
  useEffect(() => () => { archiveLookup.current?.abort(); archiveLookup.current = null; }, [active]);
  const [chatTarget, setChatTarget] = useState<TodayChatTarget>();
  useEffect(() => {
    if (!active || detail?.kind !== "project") return;
    // Start the code and bounded read-only data loads while the excerpt is visible.
    void loadInboxReader().catch(() => undefined);
    const controller = new AbortController();
    for (const id of (detail.project.sourceIds ?? []).slice(0, 3)) {
      void loadClientResource(manager.userId, `email-message-detail:${id}`, signal =>
        email.message(id, {
          request: "Could not load the selected email.",
          missingMessage: "Could not load the selected email.",
        }, { signal }), { signal: controller.signal }).catch(() => undefined);
    }
    return () => controller.abort();
  }, [active, detail, manager.userId, email]);
  const completingTasks = useRef(new Set<string>());
  const { projectAttention, manualTasks, updateTasks, visibleWorkIds, schedule, groupedInbox, visibleMail, olderEmails,
    activeProposals, previewUpdates, colorGroups, doNextCount } = projection;
  const activity = projectTodayActivity(projection, completedMail.requests);
  const dismissed = today?.dismissed;
  const done = today?.done;
  const pinned = today?.pinned;

  const scheduleReady = !calendarLoading && !projectsLoading && !calendarError && !projectsError;
  if (scheduleReady && referenceDay && (settledSchedule?.date !== referenceDay || settledSchedule.day !== projection.defaultScheduleDay)) {
    setSettledSchedule({ date: referenceDay, day: projection.defaultScheduleDay });
  }
  const defaultDay = scheduleReady ? projection.defaultScheduleDay
    : settledSchedule && settledSchedule.date === referenceDay ? settledSchedule.day : "today";
  const selectedScheduleDay = scheduleChoice && scheduleChoice.date === referenceDay
    ? scheduleChoice.day : defaultDay;
  // The projection names a Relationship follow-up by the Relationship; word it here, then keep the schedule in order.
  const displayedSchedule = useMemo(() => wordFollowUps(
    selectedScheduleDay === "tomorrow" ? projection.scheduleTomorrow : schedule,
    relationship => l(`Follow up: ${relationship}`, `跟进：${relationship}`, `フォローアップ：${relationship}`),
  ), [selectedScheduleDay, projection.scheduleTomorrow, schedule, l]);

  const unseen = (card: TodayCard) => projection.unseen[card];
  const markSeen = (card: TodayCard, id: string) => changeToday(state => seeTodayItem(state, card, id));
  const markRowSeen = (key: string, members: string[] = [key]) =>
    changeToday(state => members.reduce((next, member) => seeTodayItem(next, "mail", member), state));
  /** Names the Proposals a row holds besides the one it is named after. */
  const proposalParts = (packets: ReviewPacketSummary[] = [], namedAfter?: string): Pick<TodayActivityRow, "also" | "status"> => {
    const rest = packets.filter(packet => packet.id !== namedAfter);
    if (!rest.length) return {};
    return {
      also: [...new Set(rest.map(proposalPrimaryAction))],
      status: <span className="om-today-activity-meta om-today-row-proposals">{l(rest.length === 1 ? "1 proposal" : `${rest.length} proposals`, `${rest.length} 项建议`, `提案 ${rest.length} 件`)}
        {": "}{rest.map(packet => proposalSubject(packet.title)).join(" · ")}</span>,
    };
  };
  const newCount = (card: TodayCard) => {
    const count = unseen(card).length;
    return count ? l(`${count} new`, `${count} 项新内容`, `新着 ${count} 件`) : undefined;
  };
  function restore(key: string, dismissedAt?: string) {
    void runTodayInboxChange(applyTodayTransition(changeToday, state => restoreTodayItem(state, key, dismissedAt)));
  }
  function pinsFirst(left: { key: string }, right: { key: string }) {
    return Number(Boolean(today?.pinned?.[right.key])) - Number(Boolean(today?.pinned?.[left.key]));
  }

  function reopenDone(key: string, completedAt?: string) {
    void runTodayInboxChange(applyTodayTransition(changeToday, state => reopenTodayItem(state, key, completedAt)));
  }

  function completionToast(reopen: () => void) {
    const toastId = toast({
      body: l("Marked as done", "已标为完成", "完了にしました"),
      actions: [{ label: l("Undo", "撤销", "元に戻す"), onClick: () => { reopen(); dismissToast(toastId); } }],
    });
  }

  async function setTaskCompletion(task: WorkspaceTask, status: WorkspaceTask["status"]) {
    const key = taskKey(task);
    if (completingTasks.current.has(key)) return;
    completingTasks.current.add(key);
    try {
      await manager.persistWorkspaceMutation(patchTaskCommand(task.id, {
        status, completedAt: status === "done" ? new Date().toISOString() : null,
      }));
      if (status === "done") {
        markSeen("work", key);
        completionToast(() => void setTaskCompletion(task, task.status));
      }
    } catch {
      toast({ body: l("Could not update the to-do. Try again.", "无法更新待办事项，请重试。", "ToDoを更新できませんでした。もう一度お試しください。") });
    } finally {
      completingTasks.current.delete(key);
    }
  }

  function rememberArchiveSource(key: string, emailId: string) {
    changeToday(state => {
      let next = state;
      const done = state.done[key];
      const dismissed = state.dismissed[key];
      if (done && done !== true && !done.emailId) next = { ...next, done: { ...next.done, [key]: { ...done, emailId } } };
      if (dismissed && !dismissed.emailId) next = { ...next, dismissed: { ...next.dismissed, [key]: { ...dismissed, emailId } } };
      return next;
    });
  }

  async function openArchivedEmail(item: { key: string; title: string; emailId?: string }) {
    archiveLookup.current?.abort();
    archiveLookup.current = null;
    const loaded = groupedInbox.find(message => emailPresentationKeys(message).includes(item.key));
    const legacyId = item.key.startsWith("email:") && !item.key.startsWith("email:delivery:") ? item.key.slice(6) : undefined;
    const emailId = item.emailId || loaded?.id || legacyId;
    if (emailId) {
      setOpeningArchiveKey(undefined);
      rememberArchiveSource(item.key, emailId);
      setDetail({ kind: "email", emailId });
      return;
    }
    const controller = new AbortController();
    archiveLookup.current = controller;
    setOpeningArchiveKey(item.key);
    try {
      const result = await todayActions.archivedEmailSource(item.key.slice("email:delivery:".length), item.title,
        l("Could not load the original email.", "无法加载原始邮件。", "元のメールを読み込めませんでした。"), controller.signal);
      if (controller.signal.aborted) return;
      if (!result.messageId) throw new Error("Original email source is unavailable.");
      rememberArchiveSource(item.key, result.messageId);
      setDetail({ kind: "email", emailId: result.messageId });
    } catch {
      if (!controller.signal.aborted) toast({ body: l("Could not find the original email. Try again or search Inbox by its subject.", "未能找到原始邮件。请重试，或在收件箱中按主题搜索。", "元のメールが見つかりませんでした。再試行するか、受信トレイで件名を検索してください。") });
    } finally {
      if (archiveLookup.current === controller) {
        archiveLookup.current = null;
        setOpeningArchiveKey(undefined);
      }
    }
  }

  function rowActions(card: "work" | "mail", key: string, title: string, task?: WorkspaceTask) {
    const proposal=card==="mail"?proposals.find(packet=>proposalKey(packet)===key):undefined;
    const email = card === "mail" ? groupedInbox.find(message => emailKey(message) === key) : undefined;
    return <TodayItemActions hideDone={Boolean(proposal)} title={title} pinned={email ? emailHasState(email, pinned) : Boolean(pinned?.[key])}
      assistantName={manager.assistantName}
      onChat={aiReady && focusSources.some(source => source.key === key) ? () => setChatTarget({ key, title, requestId: Date.now() }) : undefined}
      onPin={() => changeToday(state => toggleTodayItemPin(state, key, email).state)}
      onDone={task ? () => void setTaskCompletion(task, "done") : () => {
        const completedAt = new Date().toISOString();
        const item: TodayItem = { key, card, title, emailId: email?.id, emailIds: email ? emailIdsOf(email) : undefined, queue: email ? requestQueueOf(email) : undefined };
        void runTodayInboxChange(applyTodayTransition(changeToday, state => finishTodayItem(state, item, completedAt, { acknowledge: true })));
        completionToast(() => reopenDone(key, completedAt));
      }}
      onDismiss={() => {
        if(proposal){
          if(proposalDismissals.current.has(proposal.id))return;
          const eventKey=calendarProposalEventKey(proposal);
          const targets=eventKey?proposals.filter(p=>p.id===proposal.id||calendarProposalEventKey(p)===eventKey):[proposal];
          for(const target of targets)proposalDismissals.current.add(target.id);
          void Promise.allSettled(targets.map(target=>approvalsApi.actOnProposal(target.id,{action:"reject_selected",selectedMutationIds:target.mutations.map(m=>m.id),expectedUpdatedAt:target.updatedAt,mutationOnly:true}))).then(results=>{
            const rejected=results.flatMap((result,index)=>result.status==="fulfilled"?[result.value.proposal]:[]);
            if(!rejected.length){toast({body:l("Could not dismiss the proposal. Reopen it and try again.","无法忽略建议，请重新打开后重试。","提案を非表示にできませんでした。開き直して再試行してください。")});return;}
            const byId=new Map(rejected.map(item=>[item.id,item]));
            setProposals(current=>current.flatMap(item=>{const updated=byId.get(item.id);if(!updated)return [item];return ["approved","rejected","superseded"].includes(updated.status)?[]:[updated];}));
            for(const updated of rejected)recordTodayProposalOutcome({ownerId:manager.userId,id:updated.id,title:updated.title,status:updated.status,updatedAt:updated.updatedAt});
            notifyContextualReviewChanged();
          }).finally(()=>{for(const target of targets)proposalDismissals.current.delete(target.id);});
          return;
        }
        const dismissedAt = new Date().toISOString();
        const item: TodayItem = { key, title, card, emailId: email?.id, emailIds: email ? emailIdsOf(email) : undefined, queue: email ? requestQueueOf(email) : undefined };
        void runTodayInboxChange(applyTodayTransition(changeToday, state => dismissTodayItem(state, item, dismissedAt, { acknowledge: true })));
        const toastId = toast({
          body: l("Dismissed from Today", "已从今天移除", "今日から非表示にしました"),
          durationMs: 9000,
          actions: [{ label: l("Undo", "撤销", "元に戻す"), onClick: () => { restore(key, dismissedAt); dismissToast(toastId); } }],
        });
      }} />;
  }
  const anyLoading = calendarLoading || inboxLoading || proposalsLoading || projectsLoading || updatesLoading;
  const anyError = calendarError || inboxError || proposalsError || projectsError || updatesError;
  const quiet =
    !anyLoading &&
    !anyError &&
    doNextCount === 0 &&
    schedule.length === 0 &&
    activity.openCount === 0;
  const mailAccounts = useMailAccounts(active);
  const noMailbox = mailAccounts.loaded && !mailAccounts.error && mailAccounts.enabled && mailAccounts.accounts.length === 0;
  // One visit per day per user, once Today has loaded. Records only whether mail rows showed.
  const hasMailRows = visibleMail.length > 0;
  const visitSent = useRef<string | null>(null);
  useEffect(() => {
    if (!active || anyLoading || showDone || showDismissed || showOlder) return;
    const key = `${manager.userId}:${day}:${hasMailRows}`;
    if (visitSent.current === key) return;
    // A day already recorded with mail rows needs no second call.
    if (visitSent.current === `${manager.userId}:${day}:true`) return;
    visitSent.current = key;
    void workspaceOps.recordTodayVisit(hasMailRows).catch(() => undefined);
  }, [active, anyLoading, showDone, showDismissed, showOlder, manager.userId, day, hasMailRows, workspaceOps]);

  function acknowledgePublication(id: string) {
    markSeen("updates", id);
    const acknowledge = () => void acknowledgeUpdateRead(productTransport.updates, manager.userId,id).catch(()=>toast({body:l("Could not save read status.","无法保存已读状态。","既読状態を保存できませんでした。"),actions:[{label:l("Retry","重试","再試行"),onClick:acknowledge}]}));
    acknowledge();
  }
  function openUpdate(id: string, colorGroup?: { groupKey: string; title: string }) {
    const message = previewUpdates.find(item => item.id === id);
    if (!updateFeed || !message) return;
    const href = recurringFindingHref(message);
    if (href) navigateClient(href);
    else setDetail({ kind: "update", message, conversationId: updateFeed.id, colorGroup });
    acknowledgePublication(id);
    for(const action of actionsForUpdate(message,sharedUpdateActions.actions))if(action.state==="review")markSeen("mail",`proposal:${action.proposalId}`);
  }


  const unreadWorkKeys = new Set(unseen("work"));
  async function saveRequestAsTask(email: InboxMessageListItem, original: ChatMessage) {
    const { task } = await todayActions.saveRequestAsTask({
      messageId: original.id,
      emailId: email.id,
      title: todayRequestTaskTitle(email),
      notes: email.triage.summary,
      deadline: email.triage.dueAt,
    });
    manager.updateWorkspaceState(workspace => ({
      ...workspace,
      tasks: workspace.tasks.some(item => item.id === task.id) ? workspace.tasks.map(item => item.id === task.id ? task : item) : [...workspace.tasks, task],
    }));
    setDetail(current => current?.kind === "email" && current.emailId === email.id ? { kind: "task", task } : current);
  }

  const colorDate = (event: { startsAt: string; allDay: boolean }, detailed = false) => {
    const date = new Date(event.allDay ? event.startsAt.slice(0, 10) + "T00:00:00" : event.startsAt);
    return new Intl.DateTimeFormat(locale, {
      month: "short", day: "numeric",
      ...(date.getFullYear() !== referenceTime.getFullYear() ? { year: "numeric" } : {}),
      ...(detailed && !event.allDay ? { hour: "numeric", minute: "2-digit" } : {}),
    }).format(date);
  };

  const [preparingProject, setPreparingProject] = useState<string>();
  const draftProjectReply = async (project: TodayProjectAttention) => {
    if (!project.conflictReply || preparingProject) return;
    setPreparingProject(project.id);
    try {
      const response = await fetch(`/api/projects/${project.id}/conflict-draft`, {
        method: "POST", headers: {"content-type":"application/json"},
        body: JSON.stringify({messageId:project.conflictReply.messageId}),
      });
      if (!response.ok) throw new Error();
      const {messageId} = await response.json();
      setDetail({kind:"email",emailId:messageId,project});
    } catch {
      toast({body:l("Could not prepare the reply. Refresh Today and try again.","未能准备回复。请刷新今日页面后重试。","返信を準備できませんでした。今日の画面を更新して再試行してください。")});
    } finally {
      setPreparingProject(undefined);
    }
  };

  const proposalRows = new Map(activeProposals.map((packet): [string, Omit<TodayActivityRow, "unread">] => {
    const key = proposalKey(packet);
    const kind = proposalPrimaryAction(packet);
    const mutation = packet.mutations.length === 1 ? packet.mutations[0] : undefined;
    const event = kind === "proposal" && mutation ? proposalCalendarChange(mutation) : undefined;
    const title = event?.title?.trim() || packet.title;
    const invitation = /\binvitation\b|招待|邀请/iu.test(title);
    const review = mutation?.kind === "update_calendar_item"
      ? l("Review calendar change", "查看日程变更", "予定変更を確認")
      : invitation ? l("Review invitation", "查看邀请", "招待を確認") : l("Review calendar entry", "查看日程提案", "予定案を確認");
    // A date-only placeholder must keep the source's local day, including west of UTC.
    const date = event?.startsAt && (event.allDay || event.startsAt.length === 10)
      ? event.startsAt.slice(0, 10) + "T12:00:00" : event?.startsAt;
    return [packet.id, {
      key, kind, title, operation: kind === "conflict" ? "identity_conflict" : mutation?.kind,
      urgent: packet.priority === "high", at: packet.updatedAt, pinned: Boolean(pinned?.[key]),
      summary: event ? packet.summary.trim() : undefined,
      status: event && <span className="om-today-activity-meta">{[date && formatDate(date, locale), review].filter(Boolean).join(" · ")}</span>,
      onOpen: () => { markSeen("mail", key); setDetail({ kind: "proposal", packet }); },
      actions: rowActions("mail", key, title),
    }];
  }));
  const { confirmedToday, confirmedEarlier } = activity;

  function completionActions(request: CompletedEmailRequest, today: boolean) {
    return <div className="om-today-completion-actions">
      <Link href={`/inbox?message=${encodeURIComponent(request.confirmationId)}`} prefetch={false} onClick={event => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        setDetail({ kind: "email", emailId: request.confirmationId });
      }}>{l("View confirmation", "查看确认邮件", "確認メールを表示")}</Link>
      <button type="button" className="om-button om-button-secondary" disabled={completedMail.reopening.includes(request.id)}
        onClick={async () => {
          if (!await completedMail.reopen(request)) {
            toast({ body: l("Could not reopen the request. Try again.", "无法重新打开请求，请重试。", "依頼を再開できませんでした。もう一度お試しください。") });
          }
        }}>{today ? l("Undo", "撤销", "元に戻す") : l("Reopen", "重新打开", "未完了に戻す")}</button>
    </div>;
  }

  const activityRows: TodayActivityRow[] = [
    ...confirmedToday.map((request): TodayActivityRow => ({
      key: `confirmed:${request.id}`, kind: request.queue === "needs_reply" ? "reply" : "task",
      title: request.title, at: request.completedAt, unread: false, completed: true,
      onOpen: () => setDetail({ kind: "email", emailId: request.id }),
      status: <span className="om-today-activity-meta">{l("Completed today · Moves to Done tomorrow", "今天已完成 · 明天移至已完成", "今日完了 · 明日「完了」へ移動")}</span>,
      actions: completionActions(request, true),
    })),
    ...projectAttention.flatMap((project): TodayActivityRow[] => project.conflictReply ? [{
      key:`project-conflict:${project.id}`, kind:"conflict", title:project.detail, summary:project.title,
      at:project.updatedAt, urgent:false, unread:false, onOpen:()=>setDetail({kind:"project",project}),
      actions:<button type="button" className="om-button om-button-secondary" disabled={Boolean(preparingProject)}
        onClick={()=>void draftProjectReply(project)}>{l("Draft reply to","起草回复给","返信案を作成：")} {project.conflictReply.sender}</button>
    }] : []),
    ...activity.mail.map(({ message, key, unread, members, proposals: rowProposals }) => {
      const fileCount = emailUpdateNoteFiles(message, emailUpdateNoteText(message), true).length;
      const open = message.openRequest;
      const action = open
        ? `${l("Still open from earlier in this thread", "此会话中较早的请求仍未处理", "このスレッドの以前の依頼が未対応")} · ${open.suggestedAction || open.summary || open.subject}`
        : triageFailedNeedsCheck(message)
        ? `${l("Couldn't sort automatically, check this", "无法自动分类，请查看", "自動で分類できませんでした。確認してください")} · ${message.subject}`
        : todayEmailAction(message) || message.triage.summary || message.subject;
      const sender = emailSenderKind(message) === "automated" ? formatInboxSender(message, true) : "";
      const confirmAccount = /^review and confirm your (?:account )?information (?:through|via|using) the official (?:app or website|website or app)\.?$/i.test(action);
      const title = sender && confirmAccount
        ? l(`Confirm your account information with ${sender}`, `确认您在${sender}的账户信息`, `${sender}のアカウント情報を確認`)
        : sender && !action.toLowerCase().includes(sender.toLowerCase()) ? `${sender} · ${action}` : action;
      return {key,kind:emailPrimaryAction(message)!,message,operation:message.replyState==="draft_ready"?"review_reply":undefined,urgent:message.triage.priority==="high"||message.triage.flags.some(flag=>flag==="risk"||flag==="security"),onDelivery:(id:string)=>{markSeen("mail",emailKey(message));setDetail({kind:"email",emailId:id,conversation:true});},
      title,
      fileCount, deadline:message.triage.dueAt,
      deliveryProblem:message.replyState==="failed"||message.replyState==="delivery_problem",
      at:message.conversationActivityAt??message.receivedAt, unread,pinned:Boolean(pinned?.[emailKey(message)]),
      ...proposalParts(rowProposals),onOpen:()=>{markRowSeen(key,members);setDetail({kind:"email",emailId:message.id,conversation:true});},actions:rowActions("mail",emailKey(message),title)};
    }),
    ...activity.rows.map((row): TodayActivityRow => {
      if (row.type === "proposal") {
        const own = proposalRows.get(row.proposal.id)!, parts = proposalParts(row.proposals, row.proposal.id);
        return { ...own, ...parts, status: <>{own.status}{parts.status}</>, unread: row.unread,
          onOpen: () => { markRowSeen(row.key, row.members); setDetail({ kind: "proposal", packet: row.proposal }); } };
      }
      if (row.type === "color") {
        const { groupKey } = row;
        const group = colorGroups.get(groupKey)!;
        const title = group[0].event.title;
        const dates = [...new Set(group.map(({ event }) => colorDate(event)))];
        return {
          key: row.key, kind: "conflict", operation: "calendar_color",
          title: l(`“${title}” uses a different color from your calendar scheme.`,
            `「${title}」使用的颜色与日历配色方案不同。`, `「${title}」の色がカレンダーの配色ルールと異なります。`),
          summary: new Intl.ListFormat(locale).format(dates),
          at: group.map(({ message }) => message.createdAt ?? "").sort().at(-1) ?? "",
          unread: row.unread,
          onOpen: () => group.length === 1 ? openUpdate(group[0].message.id)
            : setDetail({ kind: "calendar-color", groupKey, title }),
        };
      }
      const { message, proposal } = row;
      const finding = message.updateFinding;
      const proposalRow = proposal && proposalRows.get(proposal.id);
      const calendarRow = row.presentsCalendarProposal ? proposalRow : undefined;
      return {
        key: row.key, kind: row.kind, operation: row.operation, urgent: row.urgent,
        pinned: proposal ? Boolean(pinned?.[row.key]) : undefined,
        title: calendarRow?.title || updateNewsPreview(finding?.summary || message.proactive?.highlight?.summary || updateMessageParts(message)[0]?.text || message.body, Boolean(message.calendarGap)),
        summary: calendarRow?.summary || (finding?.calendarReview ? finding.significance : undefined),
        deadline: (finding?.importance ?? message.proactive?.highlight?.importance)?.actionBy,
        at: message.createdAt ?? "", unread: row.unread,
        status: <>{calendarRow?.status}<SharedUpdateActionStatus actions={actionsForUpdate(message, sharedUpdateActions.actions)} /></>,
        actions: message.recurringPublication ? <RecurringPublicationLinks publication={message.recurringPublication} onVisit={() => acknowledgePublication(message.id)} /> : proposalRow?.actions,
        onOpen: () => openUpdate(message.id),
      };
    }),
  ];
  const doneTasks = manager.workspace.tasks.filter(task => (task.sourceType === "update" || task.sourceType === "note" || !task.sourceType && todayManualTaskDate(task)) && task.status === "done");
  const doneEntries = Object.entries(done ?? {}).filter(([key]) => !dismissed?.[key]);
  const doneCount = doneEntries.length + doneTasks.length + confirmedEarlier.length;
  const dismissedItems = Object.values(dismissed ?? {});
  const doneLabel = l("Done", "已完成", "完了");
  if (showOlder) return <div className="om-today" data-subview="older">
    <WorkspacePageHeader eyebrow={l("Review older items", "核对较早的项目", "以前の項目を確認")}
      title={l("To review", "待审阅", "要確認")}
      actions={<Link href="/today" className="om-button om-button-secondary" onClick={event => followClientLink(event, "/today")}>
        {l("Back to Today", "返回今天", "今日に戻る")}
      </Link>} />
    <div className="om-main-scroll om-today-scroll"><div className="om-today-content">
      <OlderEmailReview owner={manager.userId} messages={olderEmails} now={referenceTime}
        loading={inboxLoading} error={inboxError} onRetry={reload}
        onOpen={emailId => setDetail({ kind: "email", emailId })} />
    </div></div>
    {active && detail?.kind === "email" && <TodayDetailWindow title={l("Email", "邮件", "メール")}
      closeLabel={l("Close", "关闭", "閉じる")} onClose={() => setDetail(undefined)}>
      <div className="om-today-update-source"><InboxRouteSurface key={detail.emailId} readerMessageId={detail.emailId} readerMessage={readerMessage} /></div>
    </TodayDetailWindow>}
  </div>;

  if (showDone || showDismissed) {
    const legacyTitles = new Map<string, string>([
      ...projectAttention.map(project => [projectKey(project), projectAction(project)] as const),
      ...groupedInbox.flatMap(message => emailPresentationKeys(message).map(key => [key, message.subject] as const)),
      ...proposals.map(packet => [proposalKey(packet), packet.title] as const),
    ]);
    const items = showDone
      ? [
        ...confirmedEarlier.map(request => ({ key: `confirmed:${request.id}`, at: request.completedAt, confirmation: request })),
        ...doneEntries.map(([key, item]) => {
          const entry: DoneTodayItem = item === true ? {
            key,
            card: key.startsWith("email:") || key.startsWith("proposal:") ? "mail" : "work",
            title: legacyTitles.get(key) || l("Previously completed item", "先前完成的项目", "以前に完了した項目"),
          } : item;
          return { ...entry, at: entry.completedAt, onRestore: () => reopenDone(key) };
        }),
        ...doneTasks.map(task => ({
          key: taskKey(task), card: "work" as const, title: task.title, at: task.completedAt,
          onRestore: () => void setTaskCompletion(task, "open"),
        })),
      ]
      : dismissedItems.map(item => ({ ...item, at: item.dismissedAt, onRestore: () => restore(item.key) }));
    items.sort((a, b) => (b.at ?? "").localeCompare(a.at ?? ""));

    return <div className="om-today" data-subview="archive">
      <WorkspacePageHeader title={showDone ? doneLabel : l("Dismissed", "已移除", "非表示にした項目")}
        eyebrow={showDone ? l("Completed items", "已完成的项目", "完了した項目") : l("Items removed from Today", "从今天移除的内容", "今日から非表示にした項目")}
        actions={<Link href="/today" className="om-button om-button-secondary" onClick={event => followClientLink(event, "/today")}>
          {l("Back to Today", "返回今天", "今日に戻る")}
        </Link>} />
      <div className="om-main-scroll om-today-scroll"><div className="om-today-content">
        <section className="om-today-dismissed-list" aria-label={l("Newest first", "最新优先", "新しい順")}>
          {items.length === 0 && <p className="om-today-status">{showDone
            ? l("No completed items.", "没有已完成的项目。", "完了した項目はありません。")
            : l("No dismissed items.", "没有已移除的内容。", "非表示の項目はありません。")}</p>}
          {items.map(item => "confirmation" in item ? <article key={item.key}>
            <button type="button" className="om-today-archive-open" onClick={() => setDetail({ kind: "email", emailId: item.confirmation.id })}>
              <strong>{item.confirmation.title}</strong><time dateTime={item.at}>{formatDate(item.at, locale)}</time>
            </button>
            {completionActions(item.confirmation, false)}
          </article> : <article key={item.key}>
            {item.key.startsWith("email:") ? <button type="button" className="om-today-archive-open" aria-label={item.title}
              disabled={openingArchiveKey === item.key} aria-busy={openingArchiveKey === item.key}
              onClick={() => void openArchivedEmail(item)}>
              <strong>{item.title}</strong>{item.at && <time dateTime={item.at}>
                {new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(item.at))}
              </time>}
              {openingArchiveKey === item.key && <span role="status">{l("Opening email…", "正在打开邮件…", "メールを開いています…")}</span>}
            </button> : <div><strong>{item.title}</strong>{item.at && <time dateTime={item.at}>
              {new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(item.at))}
            </time>}</div>}
            <span className="om-today-dismissed-badge" data-source={item.card}>{item.card === "work"
              ? l("Do next", "接下来要做", "次にやること") : l("To review", "待审阅", "要確認")}</span>
            {!item.key.startsWith("proposal:") && <button type="button" className="om-button om-button-secondary" onClick={item.onRestore}>
              {showDone ? l("Reopen", "重新打开", "未完了に戻す") : l("Restore", "恢复", "復元")}
            </button>}
          </article>)}
        </section>
        {showDone && completedMail.failed && <p role="alert">{l("Could not load confirmed requests.", "无法加载已确认的请求。", "確認済みの依頼を読み込めませんでした。")}{" "}
          <button type="button" onClick={completedMail.refresh}>{l("Retry", "重试", "再試行")}</button>
        </p>}
        {showDone && <AutoClosedMail onOpen={emailId => setDetail({ kind: "email", emailId })} />}
      </div></div>
      {active && detail?.kind === "email" && <TodayDetailWindow title={l("Email", "邮件", "メール")}
        closeLabel={l("Close", "关闭", "閉じる")} onClose={() => setDetail(undefined)}>
        <div className="om-today-update-source"><InboxRouteSurface key={detail.emailId} readerMessageId={detail.emailId} readerMessage={readerMessage} /></div>
      </TodayDetailWindow>}
    </div>;
  }

  return (
    <div className="om-today">
      <WorkspacePageHeader
        className="om-today-main-header"
        eyebrow={l("Today", "今天", "今日")}
        title={new Intl.DateTimeFormat(locale, {
          weekday: "long",
          month: "long",
          day: "numeric",
        }).format(referenceTime)}
        actions={
          <>
            <button type="button" className="om-button om-button-quiet" onClick={() => { reload(); completedMail.refresh(); }} disabled={anyLoading}>
              <RefreshCw size={16} aria-hidden="true" />
              {l("Refresh", "刷新", "更新")}
            </button>
            <Link href="/today?view=done" className="om-button om-button-secondary" onClick={event => followClientLink(event, "/today?view=done")}>
              {doneLabel} {doneCount > 0 && <span className="om-today-count">{doneCount}</span>}
            </Link>
            <ActionMenu
              label={l("More Today actions", "更多今日操作", "今日のその他の操作")}
              iconOnly
              icon={<MoreHorizontal size={16} aria-hidden />}
              viewportAnchor="end"
              items={[
                ...(productTransport.discovery ? [{ key: "discovery", className: "om-button om-button-quiet",
                  label: l("Try a suggestion once", "试用一次建议", "提案を一度試す"), onSelect: () => setDiscoveryOpen("manual") },
                  { key: "discovery-settings", className: "om-button om-button-quiet",
                    label: l("Suggest automatically", "自动提供建议", "自動で提案する"), onSelect: () => setDiscoveryOpen("settings") }] : []),
                { key: "dismissed", className: "om-button om-button-quiet", label: `${l("Dismissed", "已移除", "非表示")}${dismissedItems.length ? ` ${dismissedItems.length}` : ""}`, onSelect: () => navigateClient("/today?view=dismissed") }
              ]}
            />
            {aiReady ? <TodayChat key={`${manager.userId}:${day}`} owner={manager.userId} day={day} sources={focusSources} target={chatTarget}
              onUpdated={() => { reload(); void workspaceOps.workspace.get<Workspace>().then(result => { if (result.workspace) manager.updateWorkspaceState(() => result.workspace!); }).catch(() => undefined); }} /> : null}
          </>
        }
      />
      {active && process.env.NEXT_PUBLIC_ALBARQUE_LOCAL === "1" && productTransport.discovery && <AutonomousDiscovery key={manager.userId} />}
      {active && discoveryOpen === "settings" && productTransport.discovery && <TodayDiscoverySettings feedback={feedback}
        key={manager.userId} api={productTransport.discovery} name={manager.assistantName}
        aiReady={aiReady} onClose={() => setDiscoveryOpen(false)} />}
      {active && (discoveryOpen === "manual" || discoveryOpen === "watch") && productTransport.discovery && <TodayDiscoveryTrial feedback={feedback}
        fromWatch={discoveryOpen === "watch"}
        key={manager.userId} api={productTransport.discovery} name={manager.assistantName}
        hidden={today?.hiddenPreviews ?? []}
        onHide={(key, hidden) => changeToday(state => changeHiddenPreviews(state, key, hidden))}
        onReset={() => changeToday(state => ({ ...state, hiddenPreviews: [] }))}
        onSaved={() => { void workspaceOps.workspace.get<Workspace>().then(result => {
          if (result.workspace) manager.updateWorkspaceState(() => result.workspace!);
        }).catch(() => undefined); }}
        aiReady={aiReady} onClose={() => setDiscoveryOpen(false)} />}
      <div className="om-main-scroll om-today-scroll">
        <div className="om-today-content">
          {active && !discoveryOpen && productTransport.discovery && <TodayDiscoveryNotice key={manager.userId} feedback={feedback}
            api={productTransport.discovery} name={manager.assistantName} hidden={today?.hiddenPreviews ?? []}
            onOpen={() => setDiscoveryOpen("watch")} />}
          <div className="om-today-grid" data-activity-expanded={expandedActivity||undefined}>
            <TodayActivityFeed rows={activityRows} name={manager.assistantName} now={referenceTime} loading={updatesLoading||inboxLoading||proposalsLoading}
              history={null}
              errors={[updatesError,inboxError,proposalsError]} retry={reload} filter={actionFilter}
              emptyState={quiet ? (
                <div className="om-today-quiet">
                  <h3>{l("Nothing needs immediate attention.", "暂时没有需要立即处理的事项。", "今すぐ対応が必要なことはありません。")}</h3>
                  {noMailbox && <>
                    <p>{l("Connect your mail and Today shows the messages that need you.", "连接邮箱后，“今天”会显示需要你处理的邮件。", "メールを接続すると、対応が必要なメールが「今日」に表示されます。")}</p>
                    <Link className="om-button om-button-primary" href={"/settings/email" as Route} onClick={event => followClientLink(event, "/settings/email")}>{l("Connect your mail", "连接邮箱", "メールを接続")}</Link>
                  </>}
                </div>
              ) : undefined}
              onFilter={kind=>navigateClient(activityHref(kind,expandedActivity))}
              expanded={expandedActivity} onExpand={()=>navigateClient(activityHref(actionFilter,!expandedActivity))}
              older={{ count: olderEmails.length, onOpen: () => navigateClient("/today?view=older") }} />
            <TodaySection
              guideId="schedule"
              title={l("Schedule", "日程", "予定")}
              icon={<CalendarDays size={19} aria-hidden="true" />}
              count={displayedSchedule.length}
              loading={calendarLoading || projectsLoading}
              error={[calendarError, projectsError].filter(Boolean).join(" ")}
              empty={selectedScheduleDay === "today"
                ? l("Nothing scheduled for today.", "今天没有日程安排。", "今日の予定はありません。")
                : l("Nothing scheduled for tomorrow.", "明天没有日程安排。", "明日の予定はありません。")}
              headerControls={<div className="om-today-schedule-switch" role="group" aria-label={l("Schedule day", "日程日期", "予定の日付")}>
                {(["today", "tomorrow"] as const).map(value => <button key={value} type="button"
                  aria-pressed={selectedScheduleDay === value}
                  onClick={() => setScheduleChoice({ date: day, day: value })}>
                  {value === "today" ? l("Today", "今天", "今日") : l("Tomorrow", "明天", "明日")}
                </button>)}
              </div>}
              onRetry={reload}
              viewAllHref="/calendar"
              viewAllLabel={l("Open Calendar", "打开日历", "カレンダーを開く")}
            >
              {displayedSchedule.map((event) => (
                <TodayRow
                  key={eventKey(event)}
                  title={event.title}
                  meta={[formatEventTime(event, locale, l), event.location].filter(Boolean).join(" · ")}
                  label={event.href?.startsWith("/relationships/") ? l("Relationship", "联系人", "関係") : event.href ? l("Project", "项目", "プロジェクト") : undefined}
                  onClick={() => { markSeen("schedule", eventKey(event)); setDetail({ kind: "calendar", event }); }}
                />
              ))}
            </TodaySection>



            <TodaySection
              guideId="work"
              title={l("Do next", "接下来要做", "次にやること")}
              description={l("Saved to-dos and project steps.", "已保存的待办和项目下一步。", "保存済みの ToDo とプロジェクトの次のステップ。")}
              icon={<CheckCircle2 size={19} aria-hidden="true" />}
              count={doNextCount}
              countDetail={newCount("work")}
              loading={projectsLoading}
              error={projectsError}
              empty={l("No work due now.", "现在没有待处理的工作。", "現在対応が必要な作業はありません。")}
              onRetry={reload}
              viewAllHref="/projects"
              viewAllLabel={l("View all", "查看全部", "すべて表示")}
            >
              {[
                ...projectAttention.map((project) => ({
                  key: projectKey(project),
                  title: projectAction(project),
                  meta: project.reason === "handoff"
                    ? (project.nextStep && project.detail !== project.nextStep ? project.detail : [project.detail.trim() && l("Review handoff", "查看项目交接", "引き継ぎを確認"), project.updatedAt && l("Project updated", "项目更新", "プロジェクト更新") + " " + formatDate(project.updatedAt, locale)].filter(Boolean).join(" · "))
                    : project.reason === "target"
                      ? l("Project target is overdue.", "项目目标已逾期。", "プロジェクトの目標期限が過ぎています。")
                      : `${l("Milestone", "里程碑", "マイルストーン")} · ${project.title}`,
                  label: l("Project", "项目", "プロジェクト"),
                  sourceKind: "project" as const,
                  sourceTitle: project.title,
                  href: undefined,
                  project,
                })),
                ...[...manualTasks, ...updateTasks].map(task => ({
                  key: taskKey(task),
                  title: task.title,
                  meta: taskDeadline(task, locale, l),
                  label: l("To-do", "待办事项", "ToDo"),
                  sourceKind: "default" as const,
                  sourceTitle: task.sourceType === "note" ? l("From a note", "来自笔记", "ノートから") :
                    !task.sourceType ? (task.sourceEmailMessageId ? l("Inbox follow-up", "收件箱跟进", "受信トレイのフォローアップ") : l("Manual to-do", "手动待办", "手動のToDo")) : l(`From ${manager.assistantName}’s update`, `来自 ${manager.assistantName} 的动态`, `${manager.assistantName} のアップデート`),
                  href: undefined,
                  task,
                })),
              ].filter(row => visibleWorkIds.includes(row.key)).sort((a, b) => {
                const aManual = "task" in a && (!a.task.sourceType || a.task.sourceType === "note");
                const bManual = "task" in b && (!b.task.sourceType || b.task.sourceType === "note");
                return pinsFirst(a, b) || Number(bManual) - Number(aManual) ||
                  (assessment ? assessment.work.findIndex(item => item.key === a.key) -
                    assessment.work.findIndex(item => item.key === b.key) : 0);
              }).map((row) => (
                <div className="om-today-work-row" key={row.key}
                  data-pinned={pinned?.[row.key] || undefined}>
                  <TodayRow
                    title={row.title}
                    meta={("project" in row && row.project.reason === "handoff" && !row.project.nextStep.trim()) ? row.meta : assessment?.work.find(item => item.key === row.key)?.reason || row.meta}
                    unread={unseen("work").includes(row.key)}
                    onClick={() => {
                      markSeen("work", row.key);
                      if ("project" in row) setDetail({ kind: "project", project: row.project });
                      if ("task" in row) setDetail({ kind: "task", task: row.task });
                    }}
                    label={row.label}
                    sourceKind={row.sourceKind}
                    sourceTitle={row.sourceTitle}
                    href={row.href}
                  />
                  {rowActions("work", row.key, row.title, "task" in row ? row.task : undefined)}
                </div>
              ))}
            </TodaySection>
          </div>
        </div>
      </div>
      {active && detail && <TodayDetailWindow
        title={detail.kind === "project" ? l("Project next step", "项目下一步", "プロジェクトの次の対応")
          : detail.kind === "task" ? l("To-do", "待办事项", "ToDo")
          : detail.kind === "calendar" ? l("Calendar event", "日历活动", "カレンダーの予定")
          : detail.kind === "calendar-color" ? detail.title
          : detail.kind === "proposal" ? detail.packet.source?.email?.subject || proposalSubject(detail.packet.title)
          : detail.kind === "update" ? detail.message.updateFinding?.sources.find(source => source.type === "email" && source.quotes?.some(quote => quote.trim().length >= 8 && source.body.includes(quote)))?.title
            || detail.message.calendarGap?.event.title
            || groupedInbox.find(source => source.id === detail.message.proactive?.sourceMessageId)?.subject
            || detail.message.citations?.find(source => source.id === detail.message.proactive?.sourceMessageId)?.label
            || l("Update from Alba", "来自 Alba 的动态", "Albaからのアップデート")
          : detail.kind === "email" && detail.conversation && readerMessage?.subject ? readerMessage.subject : l("Email", "邮件", "メール")}
        closeLabel={l("Close", "关闭", "閉じる")}
        onClose={() => setDetail(undefined)}
        wide={detail.kind === "proposal" || detail.kind === "update" || (detail.kind === "email" && detail.conversation)}
        managerName={detail.kind === "update" || detail.kind === "calendar-color" || detail.kind === "proposal" || (detail.kind === "email" && detail.conversation) ? manager.assistantName : undefined}
        back={detail.kind === "email" && detail.project ? {
          label: l("Back to project", "返回项目", "プロジェクトに戻る"),
          onClick: () => { if (detail.project) setDetail({ kind: "project", project: detail.project }); },
        } : detail.kind === "update" && detail.colorGroup ? {
          label: l("Back to event dates", "返回活动日期", "予定の日付に戻る"),
          onClick: () => { if (detail.colorGroup) setDetail({ kind: "calendar-color", ...detail.colorGroup }); },
        } : undefined}
      >
        {detail.kind === "proposal" && <TodayItemConversation target={{kind:"proposal",id:detail.packet.id}} preview={{title:detail.packet.title,proposalKind:detail.packet.mutations[0]?.kind,summary:detail.packet.summary,sources:[...(detail.packet.sources??[]).map(source=>({id:source.id,title:source.subject})),...(detail.packet.source?.email?[{id:detail.packet.source.email.id,title:detail.packet.source.email.subject}]:[])]}} readerMessages={groupedInbox} />}
        {detail.kind === "project" && <div className="om-today-detail-copy">
          <p className="om-today-attribution">{detail.project.title}</p>
          <h3>{projectAction(detail.project)}</h3>
          {detail.project.detail && detail.project.detail !== projectAction(detail.project) && (
            <blockquote>{detail.project.reason === "target"
              ? l("The project target date has passed.", "项目目标日期已过。", "プロジェクトの目標日を過ぎています。")
              : detail.project.detail}</blockquote>
          )}
          <div className="om-today-source-links">
            {(detail.project.sourceIds ?? []).map((emailId, index, sources) => (
              <button key={emailId} type="button" className="om-button om-button-secondary"
                onClick={() => setDetail({ kind: "email", emailId, project: detail.project })}>
                <Mail size={15} aria-hidden="true" />
                {sources.length === 1 ? l("Read source email", "查看来源邮件", "元のメールを読む")
                  : groupedInbox.find(message=>message.id===emailId)?.subject || l(`Source email ${index + 1}`, `来源邮件 ${index + 1}`, `元のメール ${index + 1}`)}
              </button>
            ))}
          </div>
          <Link className="om-button om-button-primary" href={detail.project.href as never}
            onClick={event => followClientLink(event, detail.project.href)}>
            {l("Open project", "打开项目", "プロジェクトを開く")}
          </Link>
        </div>}
        {detail.kind === "task" && <>
          <TodayUpdateTaskDetail key={detail.task.id} task={detail.task} managerName={manager.assistantName} />
          <SourceNoteLink item={detail.task} notes={manager.workspaceContentState === "loaded" ? manager.workspace.notes : undefined} />
        </>}
        {detail.kind === "email" && detail.conversation && <TodayItemConversation target={{kind:"email",id:detail.emailId}} onSaveTask={readerMessage && emailPrimaryAction(readerMessage) === "task" && todayEmailAction(readerMessage) && visibleMail.some(message => message.id === readerMessage.id)
          ? original => saveRequestAsTask(readerMessage, original) : undefined} preview={{title:readerMessage?.subject??l("Email","邮件","メール"),summary:readerMessage?.triage.summary??"",sources:[{id:detail.emailId,title:readerMessage?.subject??l("Original email","原始邮件","元のメール")}]}} readerMessages={readerMessage?[readerMessage]:groupedInbox} />}
        {detail.kind === "email" && !detail.conversation && <div className="om-today-update-source">
          <InboxRouteSurface key={detail.emailId} readerMessageId={detail.emailId} readerMessage={readerMessage} />
        </div>}
        {detail.kind === "calendar" && <div className="om-today-detail-copy">
          <h3>{detail.event.title}</h3>
          <SourceNoteLink item={manager.workspace.calendarItems.find(item => item.id === detail.event.id)} notes={manager.workspaceContentState === "loaded" ? manager.workspace.notes : undefined} />
          <dl className="om-today-event-facts"><dt>{l("When","时间","日時")}</dt><dd>{formatDate(detail.event.startsAt,locale)}<br/>{formatEventTime(detail.event,locale,l)}</dd>{detail.event.location&&<><dt>{l("Where","地点","場所")}</dt><dd>{detail.event.location}</dd></>}</dl>
          {detail.event.description && <p className="om-today-event-description">{detail.event.description}</p>}
          <Link className="om-button om-button-primary" href={todayCalendarHref(detail.event) as never}
            onClick={event => followClientLink(event, todayCalendarHref(detail.event))}>
            {detail.event.href?.startsWith("/relationships/") ? l("Open relationship", "打开联系人", "関係を開く") : detail.event.href ? l("Open project", "打开项目", "プロジェクトを開く")
              : l("Open in Calendar", "在日历中打开", "カレンダーで開く")}
          </Link>
        </div>}
        {detail.kind === "update" && <TodayItemConversation target={{kind:"update",id:detail.message.id}} selectedUpdate={detail.message} updateProposalKind={actionsForUpdate(detail.message,sharedUpdateActions.actions).find(action=>action.state==="review")?.kind} readerMessages={groupedInbox} />}
        {detail.kind === "calendar-color" && <div className="om-today-detail-copy">
          <TodayCalendarColorGroup onDone={closeDetail} key={detail.groupKey} messages={(colorGroups.get(detail.groupKey) ?? []).map(item => item.message)} onReview={message => openUpdate(message.id, { groupKey: detail.groupKey, title: detail.title })} />
        </div>}
      </TodayDetailWindow>}
    </div>
  );
}
function taskDeadline(task: WorkspaceTask, locale: string, l: (en: string, cn: string, ja: string) => string) {
  const deadline = task.deadlineDate ? task.deadlineDate + "T00:00:00" : task.deadlineAt ?? task.dueAt;
  if (!deadline || !Number.isFinite(Date.parse(deadline))) return "";
  return l("Due", "截止", "期限") + " " + formatDate(deadline, locale);
}
function TodayUpdateTaskDetail({ task, managerName }: { task: WorkspaceTask; managerName: string }) {
  const { todayActions } = useProductTransport();
  const locale = useLocale();
  const l = (en: string, cn: string, ja: string) => localizedCopy(locale, en, cn, ja);
  const [showOriginal, setShowOriginal] = useState(false);
  const deadline = taskDeadline(task, locale, l);
  const errorLabel = localizedCopy(locale, "Could not load to-do notes.", "无法加载待办备注。", "ToDoのメモを読み込めませんでした。");
  const [notes, setNotes] = useState<string>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void todayActions.taskNote(task.id, errorLabel, controller.signal).then(result => {
      if (!controller.signal.aborted) setNotes(result.taskNote?.bodyMd ?? "");
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, [errorLabel, task.id, todayActions]);

  const href = `/updates?message=${encodeURIComponent(task.sourceId ?? "")}`;
  return <div className="om-today-detail-copy">
    <ul className="om-today-task-summary">
      <li>{task.title}</li>
      {deadline && <li>{deadline}</li>}
      {notes && notes !== task.title && <li className="om-today-task-notes">{notes}</li>}
    </ul>
    {failed && <p role="alert">{errorLabel}</p>}
    {task.sourceEmailMessageId && !task.sourceType && (() => {
      const emailHref = "/inbox?message=" + encodeURIComponent(task.sourceEmailMessageId);
      return <Link className="om-button om-button-secondary" href={emailHref as never}
        onClick={event => followClientLink(event, emailHref)}>{l("Open original email", "打开原始邮件", "元のメールを開く")}</Link>;
    })()}
    {task.sourceType !== "note" && task.sourceId && <>
      <button type="button" className="om-button om-button-secondary" aria-expanded={showOriginal} onClick={() => setShowOriginal(value => !value)}>
        {showOriginal ? l("Hide original message","隐藏原始消息","元のメッセージを閉じる") : l(`Read ${managerName}’s original message`, `阅读 ${managerName} 的原始消息`, `${managerName} の元のメッセージを読む`)}
      </button>
      {showOriginal && <TodayItemConversation target={{ kind: "original", id: task.sourceId }} />}
    </>}
    {task.sourceType !== "note" && task.sourceId && !task.sourceEmailMessageId && <Link className="om-button om-button-secondary" href={href as never}
      onClick={event => followClientLink(event, href)}>{localizedCopy(locale, "Open source update", "打开来源动态", "元のアップデートを開く")}</Link>}
  </div>;
}
function TodaySection({
  guideId,
  title,
  icon,
  appearance,
  count,
  countDetail,
  attribution,
  description,
  loading = false,
  error = "",
  empty,
  onRetry,
  viewAllHref,
  viewAllLabel,
  footer,
  headerControls,
  children,
}: {
  guideId?: string;
  title: string;
  icon: ReactNode;
  appearance?: "updates" | "needs-action";
  count?: number;
  countDetail?: string;
  attribution?: string;
  description?: string;
  loading?: boolean;
  error?: string;
  empty: string;
  onRetry?: () => void;
  viewAllHref?: string;
  viewAllLabel?: string;
  footer?: ReactNode;
  headerControls?: ReactNode;
  children: ReactNode;
}) {
  const locale = useLocale();
  const text = (en: string, cn: string, ja: string) => localizedCopy(locale, en, cn, ja);
  const heading = attribution
    ? text(`Updates from ${attribution}`, `${attribution} 的动态`, `${attribution} からのアップデート`)
    : title;
  const itemCount = Children.count(children);
  const previewLimit = error ? MOBILE_PREVIEW_LIMIT - 1 : MOBILE_PREVIEW_LIMIT;
  const remaining = Math.max(count ?? 0, itemCount) - previewLimit;
  return (
    <section className="om-today-section" data-guide-card={guideId} data-appearance={appearance} data-header-controls={headerControls ? true : undefined} aria-label={title}>
      <header className="om-today-section-header">
        <div className="om-today-section-heading">
          {icon}
          <h2 title={heading}>{heading}</h2>
          {count !== undefined ? <span className="om-today-count">{count}</span> : null}
          {countDetail && <span className="om-today-new-count">{countDetail}</span>}
        </div>
        {headerControls}
        {viewAllHref ? (
          <Link className="om-today-view-all" aria-label={viewAllLabel ?? text("View all", "查看全部", "すべて表示")} href={viewAllHref as never} onClick={(event) => followClientLink(event, viewAllHref)}>
            <span>{viewAllLabel ?? text("View all", "查看全部", "すべて表示")}</span>
            <ChevronRight size={15} aria-hidden="true" />
          </Link>
        ) : null}
      </header>
      {description && <p className="om-today-section-description">{description}</p>}
      <div className="om-today-list" data-error={Boolean(error) || undefined}
        tabIndex={itemCount > MOBILE_PREVIEW_LIMIT ? 0 : undefined}
        role="group" aria-label={text(`${title} items`, `${title}条目`, `${title}の項目`)}>
        {error ? (
          <div className="om-today-error" role="alert">
            <span title={error}>{error}</span>
            {onRetry ? <button type="button" onClick={onRetry}>{text("Retry", "重试", "再試行")}</button> : null}
          </div>
        ) : null}
        {loading && !itemCount ? (
          <div className="om-today-skeleton-group" role="status" aria-label={text("Loading…", "正在加载…", "読み込み中…")}>
            <p className="om-today-status">{text("Loading…", "正在加载…", "読み込み中…")}</p>
            <div className="om-today-skeleton" />
            <div className="om-today-skeleton" />
          </div>
        ) : null}
        {!loading && !error && !itemCount ? <p className="om-today-status">{empty}</p> : null}
        <div className="om-today-rows">{children}</div>
      </div>
      <p className="om-today-overflow" aria-hidden={remaining <= 0 || undefined}>
        {remaining > 0 ? text(`+${remaining} more`, `另有 ${remaining} 项`, `ほか ${remaining} 件`) : null}
      </p>
      {footer}
    </section>
  );
}
function TodayRow({
  title,
  meta,
  label,
  sourceKind,
  sourceTitle,
  unread,
  done,
  important,
  showChevron = true,
  href,
  onClick,
}: {
  title: string;
  meta: string;
  label?: string;
  sourceKind?: "project" | "default";
  sourceTitle?: string;
  unread?: boolean;
  done?: boolean;
  important?: boolean;
  showChevron?: boolean;
  href?: string;
  onClick?: () => void;
}) {
  const locale = useLocale();
  const l = (en: string, cn: string, ja: string) => localizedCopy(locale, en, cn, ja);
  const content = (
    <>
      <span className="om-today-row-copy">
        {sourceTitle && sourceKind ? (
          <span className="om-today-row-header">
            <span className={`om-today-tag om-today-tag-${sourceKind}`}>
              <span className="om-today-tag-kind">{label}</span>
              <span className="om-today-tag-sep" aria-hidden="true"> · </span>
              <span className="om-today-tag-title">{sourceTitle}</span>
            </span>
          </span>
        ) : (
          label ? <span className="om-today-row-label">{label}</span> : null
        )}
        <span className={`om-today-row-title${sourceKind ? " om-today-bullet" : ""}`}>{title}</span>
        {meta || done ? <span className="om-today-row-meta">{[meta, done ? l("Done", "已完成", "完了") : ""].filter(Boolean).join(" · ")}</span> : null}
      </span>
      {important && <span className="om-today-priority">{l("Important", "重要", "重要")}</span>}
      {unread && <span className="om-today-unread">{l("New", "新", "新着")}</span>}
      {showChevron && <ChevronRight size={17} aria-hidden="true" />}
    </>
  );
  if (href) {
    return <Link className="om-today-row" href={href as never} onClick={(event) => { onClick?.(); followClientLink(event, href); }}>{content}</Link>;
  }
  return <button type="button" className="om-today-row" onClick={onClick}>{content}</button>;
}
function followClientLink(event: ReactMouseEvent<HTMLAnchorElement>, href: string) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  navigateClient(href);
}
function proposalMeta(
  packet: ReviewPacketSummary,
  locale: string,
  l: (en: string, cn: string, ja: string) => string,
) {
  const count = packet.sourceCount ?? packet.sources?.length ?? 0;
  return `${count} ${l(count === 1 ? "source" : "sources", "个来源", "件のソース")} · ${formatDate(packet.updatedAt, locale)}`;
}
function formatWorkTime(value: string, locale: string, l: (en: string, cn: string, ja: string) => string) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return `${l("Due", "截止", "期限")} ${new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" }).format(new Date(`${value}T12:00:00`))}`;
  }
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}
function formatEventTime(
  event: { startsAt: string; endsAt?: string; allDay: boolean },
  locale: string,
  l: (en: string, cn: string, ja: string) => string,
) {
  if (event.allDay || calendarSpansWholeDays(event.startsAt, event.endsAt)) return l("All day", "全天", "終日");
  const start = new Date(event.startsAt);
  if (!Number.isFinite(start.getTime())) return "";
  const formatter = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" });
  const end = event.endsAt ? new Date(event.endsAt) : undefined;
  return `${formatter.format(start)}${end && Number.isFinite(end.getTime()) ? `–${formatter.format(end)}` : ""}`;
}
function formatDate(value: string, locale: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" }).format(date);
}
