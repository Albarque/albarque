"use client";
import { AutonomousDiscovery } from "./AutonomousDiscovery";
import type { Route } from "next";
import { useProductTransport } from "@/lib/product-transport/context";
import { actionsForUpdate } from "@/lib/shared-update-actions";
import { TodayActivityFeed, type TodayActivityRow } from "./TodayActivityFeed";
import { useCompletedEmailRequests } from "./use-completed-email-requests";
import type { CompletedEmailRequest } from "@/lib/email-types";
import { TodayCalendarColorGroup } from "./TodayCalendarColorGroup";
import { emailPrimaryAction, todayActionKinds } from "@/lib/today-activity";
import { SharedUpdateActionStatus } from "../manager-workspace/SharedUpdateActionStatus";
import { calendarSpansWholeDays } from "@/lib/calendar-time-meaning";
import { todayEmailAction, todayRequestTaskTitle } from "@/lib/today-sections";
import { Children, useCallback, useContext, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { CalendarDays, CheckCircle2, ChevronRight, Mail, MoreHorizontal, RefreshCw } from "lucide-react";
import { useLocale } from "next-intl";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { emailPresentationKeys } from "@/lib/email-attention";
import { loadClientResource } from "@/lib/client-resource-cache";
import type { ScheduleDay } from "@/lib/today-schedule";
import { acknowledgeUpdateRead } from "@/lib/update-read-receipts";
import { todayCalendarHref, type TodayProjectAttention } from "@/lib/today-model";
import type { ChatMessage, InboxMessageListItem, ReviewPacketSummary, WorkspaceTask } from "@/lib/types";
import { RecurringPublicationLinks } from "../manager-workspace/RecurringPublicationLinks";
import { recurringFindingHref } from "@/lib/recurring-run-link";
import { navigateClient, useAppNavigation, useClientSearchParams } from "@/lib/client-navigation";
import { patchTaskCommand } from "@/lib/workspace-mutations";
import { localizedCopy } from "@/lib/preferences";
import { useManagerWorkspace } from "../manager-workspace/ManagerWorkspaceProvider";
import { SourceNoteLink } from "../manager-workspace/NoteActions";
import { WorkspacePageHeader } from "../manager-workspace/page-header";
import { ActionMenu } from "../manager-workspace/inbox/action-menu";
import dynamic from "next/dynamic";
import { TodayItemConversation } from "./TodayItemConversation";
import { OlderEmailReview } from "./OlderEmailReview";
import { AutoClosedMail } from "./AutoClosedMail";
import { todayDetailWindow, todayFeed, todayProjectAction, todayTaskDeadline, type TodayArchiveItem, type TodayDetail, type TodayFeedControls, type TodayFeedNotes, type TodayFeedOpen, type TodayFeedWords, type TodayItemTarget } from "./today-feed";
import { createTodayItemCommands } from "./today-item-commands";
import { TodayDetailWindow } from "./TodayDetailWindow";
import { TodayDiscoveryNotice, TodayDiscoverySettings } from "./TodayDiscoveryWatch";
import { TodayDiscoveryTrial } from "./TodayDiscoveryTrial";
import { discoveryFeedback } from "./discovery-feedback";
import { TodayItemActions } from "./TodayItemActions";
import { TodayChat, type TodayChatTarget } from "./TodayChat";
import { useAiCapabilities } from "../manager-workspace/AiFeatureNotice";
import { useMailAccounts } from "../email/use-mail-accounts";
import type { Workspace } from "@/lib/types";
import { eventKey, wordFollowUps } from "./today-projection";
import { PrimarySurfaceLoading } from "../manager-workspace/PrimarySurfaceLoading";
import { TodayProjectionControlContext, useOptionalTodayProjection, useTodayProjection } from "./today-projection-context";
import { TodayProjectionProvider } from "./today-projection-provider";
import { changeHiddenPreviews, seeTodayItem, type TodayCard } from "./today-state";
import { useOptionalToast } from "../primitives/Toast";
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
  const navigateApp = useAppNavigation();
  const { approvalsApi } = useProductTransport();
  const { todayActions } = useProductTransport();
  const { workspaceOps } = useProductTransport();
  const { email } = useProductTransport();
  const { mailMessages } = useProductTransport();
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
  const actionFilter = todayActionKinds.find(kind => kind === search.get("action")) ?? "all";
  function activityHref(kind: typeof todayActionKinds[number]) {
    const query=new URLSearchParams(search.toString());query.set("action",kind);
    query.delete("view");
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
  const [scheduleChoice, setScheduleChoice] = useState<{ date: string; day: ScheduleDay }>();
  const [settledSchedule, setSettledSchedule] = useState<{ date: string; day: ScheduleDay }>();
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
  // What Today is saving now, kept for the life of the surface so a second press waits for the first.
  const [pending] = useState(() => ({ tasks: new Set<string>(), proposals: new Set<string>() }));
  const { schedule, groupedInbox, visibleMail, olderEmails, previewUpdates, colorGroups } = projection;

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
  const newCount = (card: TodayCard) => {
    const count = unseen(card).length;
    return count ? l(`${count} new`, `${count} 项新内容`, `新着 ${count} 件`) : undefined;
  };
  const colorDate = (event: { startsAt: string; allDay: boolean }, detailed = false) => {
    const date = new Date(event.allDay ? event.startsAt.slice(0, 10) + "T00:00:00" : event.startsAt);
    return new Intl.DateTimeFormat(locale, {
      month: "short", day: "numeric",
      ...(date.getFullYear() !== referenceTime.getFullYear() ? { year: "numeric" } : {}),
      ...(detailed && !event.allDay ? { hour: "numeric", minute: "2-digit" } : {}),
    }).format(date);
  };

  // The feed decides what each row says and does; the page words it and draws it.
  const feedWords: TodayFeedWords = {
    reviewOverdueTarget: l("Review the overdue target", "查看逾期目标", "期限超過の目標を確認"),
    reviewHandoff: l("Review handoff", "查看项目交接", "引き継ぎを確認"),
    projectUpdated: l("Project updated", "项目更新", "プロジェクト更新"),
    projectTargetOverdue: l("Project target is overdue.", "项目目标已逾期。", "プロジェクトの目標期限が過ぎています。"),
    milestone: l("Milestone", "里程碑", "マイルストーン"),
    project: l("Project", "项目", "プロジェクト"),
    todo: l("To-do", "待办事项", "ToDo"),
    fromNote: l("From a note", "来自笔记", "ノートから"),
    inboxFollowUp: l("Inbox follow-up", "收件箱跟进", "受信トレイのフォローアップ"),
    manualTodo: l("Manual to-do", "手动待办", "手動のToDo"),
    fromUpdate: l(`From ${manager.assistantName}’s update`, `来自 ${manager.assistantName} 的动态`, `${manager.assistantName} のアップデート`),
    due: l("Due", "截止", "期限"),
    stillOpenEarlier: l("Still open from earlier in this thread", "此会话中较早的请求仍未处理", "このスレッドの以前の依頼が未対応"),
    couldNotSort: l("Couldn't sort automatically, check this", "无法自动分类，请查看", "自動で分類できませんでした。確認してください"),
    confirmAccount: sender => l(`Confirm your account information with ${sender}`, `确认您在${sender}的账户信息`, `${sender}のアカウント情報を確認`),
    calendarColorMismatch: title => l(`“${title}” uses a different color from your calendar scheme.`,
      `「${title}」使用的颜色与日历配色方案不同。`, `「${title}」の色がカレンダーの配色ルールと異なります。`),
    previouslyCompleted: l("Previously completed item", "先前完成的项目", "以前に完了した項目"),
    date: value => formatDate(value, locale),
    colorDate: event => colorDate(event),
    list: values => new Intl.ListFormat(locale).format(values),
  };
  const feed = todayFeed({
    projection, completed: completedMail.requests, state: today, proposals, sharedActions: sharedUpdateActions.actions,
    focusSources, assessment, tasks: manager.workspace.tasks,
  }, feedWords);
  const projectAction = (project: TodayProjectAttention) => todayProjectAction(project, feedWords);
  const commands = createTodayItemCommands({
    changeToday, mail: mailMessages, approvals: approvalsApi,
    saveTaskStatus: (task, patch) => manager.persistWorkspaceMutation(patchTaskCommand(task.id, patch)),
    proposals, setProposals, ownerId: manager.userId,
    toasts: { toast, dismiss: dismissToast },
    words: {
      markedDone: l("Marked as done", "已标为完成", "完了にしました"),
      undo: l("Undo", "撤销", "元に戻す"),
      dismissedFromToday: l("Dismissed from Today", "已从今天移除", "今日から非表示にしました"),
      couldNotUpdateTodo: l("Could not update the to-do. Try again.", "无法更新待办事项，请重试。", "ToDoを更新できませんでした。もう一度お試しください。"),
      couldNotDismissProposal: l("Could not dismiss the proposal. Reopen it and try again.", "无法忽略建议，请重新打开后重试。", "提案を非表示にできませんでした。開き直して再試行してください。"),
    },
    pending,
  });
  function openRow(target: TodayFeedOpen) {
    if ("update" in target) return openUpdate(target.update);
    if (target.seen) {
      const { card, keys } = target.seen;
      changeToday(state => keys.reduce((next, key) => seeTodayItem(next, card, key), state));
    }
    setDetail(target.detail);
  }
  function itemActions(target: TodayItemTarget) {
    return <TodayItemActions hideDone={Boolean(target.proposal)} title={target.title} pinned={target.pinned}
      assistantName={manager.assistantName}
      onChat={aiReady && target.chat ? () => setChatTarget({ key: target.key, title: target.title, requestId: Date.now() }) : undefined}
      onPin={() => commands.togglePin(target)}
      onDone={() => commands.done(target)}
      onDismiss={() => commands.dismiss(target)} />;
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

  const anyLoading = calendarLoading || inboxLoading || proposalsLoading || projectsLoading || updatesLoading;
  const anyError = calendarError || inboxError || proposalsError || projectsError || updatesError;
  const quiet =
    !anyLoading &&
    !anyError &&
    feed.counts.doNext === 0 &&
    schedule.length === 0 &&
    feed.counts.open === 0;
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

  const [preparingProject, setPreparingProject] = useState<string>();
  const draftProjectReply = async (project: TodayProjectAttention) => {
    if (!project.conflictReply || preparingProject) return;
    setPreparingProject(project.id);
    try {
      const {messageId} = await todayActions.projectConflictDraft(project.id, project.conflictReply.messageId);
      setDetail({kind:"email",emailId:messageId,project});
    } catch {
      toast({body:l("Could not prepare the reply. Refresh Today and try again.","未能准备回复。请刷新今日页面后重试。","返信を準備できませんでした。今日の画面を更新して再試行してください。")});
    } finally {
      setPreparingProject(undefined);
    }
  };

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

  function rowStatus(notes: TodayFeedNotes) {
    return <>
      {notes.completedToday && <span className="om-today-activity-meta">{l("Completed today · Moves to Done tomorrow", "今天已完成 · 明天移至已完成", "今日完了 · 明日「完了」へ移動")}</span>}
      {notes.calendar && <span className="om-today-activity-meta">{[notes.calendar.date && formatDate(notes.calendar.date, locale),
        notes.calendar.review === "change" ? l("Review calendar change", "查看日程变更", "予定変更を確認")
          : notes.calendar.review === "invitation" ? l("Review invitation", "查看邀请", "招待を確認") : l("Review calendar entry", "查看日程提案", "予定案を確認"),
      ].filter(Boolean).join(" · ")}</span>}
      {notes.proposals && <span className="om-today-activity-meta om-today-row-proposals">{l(notes.proposals.count === 1 ? "1 proposal" : `${notes.proposals.count} proposals`, `${notes.proposals.count} 项建议`, `提案 ${notes.proposals.count} 件`)}
        {": "}{notes.proposals.subjects}</span>}
      {notes.sharedActions && <SharedUpdateActionStatus actions={notes.sharedActions} />}
    </>;
  }
  function rowControls(controls: TodayFeedControls) {
    switch (controls.type) {
      case "item": return itemActions(controls.item);
      case "completion": return completionActions(controls.request, controls.today);
      case "draft-reply": {
        const { project } = controls;
        return <button type="button" className="om-button om-button-secondary" disabled={Boolean(preparingProject)}
          onClick={()=>void draftProjectReply(project)}>{l("Draft reply to","起草回复给","返信案を作成：")} {controls.sender}</button>;
      }
      case "publication": return <RecurringPublicationLinks publication={controls.message.recurringPublication!} onVisit={() => acknowledgePublication(controls.message.id)} />;
    }
  }
  const activityRows = feed.activity.map(({ open, controls, notes, ...row }): TodayActivityRow => ({
    ...row,
    ...(row.message ? { onDelivery: (id: string) => { markSeen("mail", row.key); setDetail({ kind: "email", emailId: id, conversation: true }); } } : {}),
    status: rowStatus(notes),
    actions: controls && rowControls(controls),
    onOpen: () => openRow(open),
  }));
  function restoreArchived(item: TodayArchiveItem) {
    if (item.type === "done") void commands.reopen(item.key);
    else if (item.type === "task") void commands.setTaskCompletion(item.task, "open");
    else if (item.type === "dismissed") void commands.restore(item.key);
  }
  const doneLabel = l("Done", "已完成", "完了");
  const detailView = detail && todayDetailWindow(detail, { readerMessage, groupedInbox }, {
    projectNextStep: l("Project next step", "项目下一步", "プロジェクトの次の対応"),
    todo: l("To-do", "待办事项", "ToDo"),
    calendarEvent: l("Calendar event", "日历活动", "カレンダーの予定"),
    updateFromAlba: l("Update from Alba", "来自 Alba 的动态", "Albaからのアップデート"),
    email: l("Email", "邮件", "メール"),
    backToProject: l("Back to project", "返回项目", "プロジェクトに戻る"),
    backToEventDates: l("Back to event dates", "返回活动日期", "予定の日付に戻る"),
  });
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
    const items = showDone ? feed.done : feed.dismissed;

    return <div className="om-today" data-subview="archive">
      <WorkspacePageHeader
        eyebrow={showDone ? l("Completed items", "已完成的项目", "完了した項目") : l("Items removed from Today", "从今天移除的内容", "今日から非表示にした項目")}
        actions={<Link href="/today" className="om-button om-button-secondary" onClick={event => followClientLink(event, "/today")}>
          {l("Back to Today", "返回今天", "今日に戻る")}
        </Link>} />
      <div className="om-main-scroll om-today-scroll"><div className="om-today-content">
        <section className="om-today-dismissed-list" aria-label={l("Newest first", "最新优先", "新しい順")}>
          {items.length === 0 && <p className="om-today-status">{showDone
            ? l("No completed items.", "没有已完成的项目。", "完了した項目はありません。")
            : l("No dismissed items.", "没有已移除的内容。", "非表示の項目はありません。")}</p>}
          {items.map(item => item.type === "confirmation" ? <article key={item.key}>
            <button type="button" className="om-today-archive-open" onClick={() => setDetail({ kind: "email", emailId: item.request.id })}>
              <strong>{item.request.title}</strong><time dateTime={item.at}>{formatDate(item.at, locale)}</time>
            </button>
            {completionActions(item.request, false)}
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
            {!item.key.startsWith("proposal:") && <button type="button" className="om-button om-button-secondary" onClick={() => restoreArchived(item)}>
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
              {doneLabel} {feed.counts.done > 0 && <span className="om-today-count">{feed.counts.done}</span>}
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
                { key: "dismissed", className: "om-button om-button-quiet", label: `${l("Dismissed", "已移除", "非表示")}${feed.counts.dismissed ? ` ${feed.counts.dismissed}` : ""}`, onSelect: () => navigateClient("/today?view=dismissed") }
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
          <div className="om-today-grid">
            <TodayActivityFeed rows={activityRows} name={manager.assistantName} now={referenceTime} loading={updatesLoading||inboxLoading||proposalsLoading}
              history={null}
              errors={[updatesError,inboxError,proposalsError]} retry={reload} filter={actionFilter}
              emptyState={quiet ? (
                <div className="om-today-quiet">
                  <h3>{l("Nothing needs immediate attention.", "暂时没有需要立即处理的事项。", "今すぐ対応が必要なことはありません。")}</h3>
                  {noMailbox && <>
                    <p>{l("Connect your mail and Today shows the messages that need you.", "连接邮箱后，“今天”会显示需要你处理的邮件。", "メールを接続すると、対応が必要なメールが「今日」に表示されます。")}</p>
                    <Link className="om-button om-button-primary" href={"/settings/email" as Route} onClick={event => followClientLink(event, "/settings/email", navigateApp)}>{l("Connect your mail", "连接邮箱", "メールを接続")}</Link>
                  </>}
                </div>
              ) : undefined}
              onFilter={kind=>navigateClient(activityHref(kind))}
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
              count={feed.counts.doNext}
              countDetail={newCount("work")}
              loading={projectsLoading}
              error={projectsError}
              empty={l("No work due now.", "现在没有待处理的工作。", "現在対応が必要な作業はありません。")}
              onRetry={reload}
              viewAllHref="/projects"
              viewAllLabel={l("View all", "查看全部", "すべて表示")}
            >
              {feed.doNext.map(row => (
                <div className="om-today-work-row" key={row.key}
                  data-pinned={row.pinned}>
                  <TodayRow
                    title={row.title}
                    meta={row.meta}
                    unread={row.unread}
                    onClick={() => openRow(row.open)}
                    label={row.label}
                    sourceKind={row.sourceKind}
                    sourceTitle={row.sourceTitle}
                  />
                  {itemActions(row.item)}
                </div>
              ))}
            </TodaySection>
          </div>
        </div>
      </div>
      {active && detail && detailView && <TodayDetailWindow
        title={detailView.title}
        closeLabel={l("Close", "关闭", "閉じる")}
        onClose={() => setDetail(undefined)}
        wide={detailView.wide}
        managerName={detailView.attributed ? manager.assistantName : undefined}
        back={detailView.back && { label: detailView.back.label, onClick: () => setDetail(detailView.back!.to) }}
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
function TodayUpdateTaskDetail({ task, managerName }: { task: WorkspaceTask; managerName: string }) {
  const { todayActions } = useProductTransport();
  const locale = useLocale();
  const l = (en: string, cn: string, ja: string) => localizedCopy(locale, en, cn, ja);
  const [showOriginal, setShowOriginal] = useState(false);
  const deadline = todayTaskDeadline(task, { due: l("Due", "截止", "期限"), date: value => formatDate(value, locale) });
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
        {!loading && !error && !itemCount ? <p className="om-today-status om-today-empty">{empty}</p> : null}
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
function followClientLink(event: ReactMouseEvent<HTMLAnchorElement>, href: string, navigate: (href: string) => void = navigateClient) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  navigate(href);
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
