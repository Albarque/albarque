"use client";
import type { Workspace } from "@/lib/types";
import Image from "next/image";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { UpdateScheduleDeletionReview } from "./UpdateScheduleDeletionReview";
import scheduleStyles from "./schedule-removal.module.css";
import { useDurableChatComposer } from "./use-durable-chat-composer";
import { RecoveryNotice } from "./RecoveryNotice";
import { onManagerComposerKeyDown } from "@/lib/manager-composer-keyboard";
import { useSharedUpdateActions } from "./use-shared-update-actions";
import { actionsForUpdate, savedUpdateActionHref } from "@/lib/shared-update-actions";
import { SharedUpdateActionStatus } from "./SharedUpdateActionStatus";
import { mutationDestination } from "@/lib/contextual-review";
import { useOptionalToast } from "@/components/primitives/Toast";
import { UpdateCalendarComparison } from "./UpdateCalendarComparison";
import { useLayoutEffect, useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ArrowLeft, EyeOff, Paperclip, Send, X } from "lucide-react";
import dynamic from "next/dynamic";
import { localizedCopy, resolveLocale } from "@/lib/preferences";
import { explicitCcWording } from "@/lib/today-review-conversation";
import { acknowledgeUpdateRead } from "@/lib/update-read-receipts";
import { useProductTransport } from "@/lib/product-transport/context";
import { chatMessageKey, pendingUserMessage, reconcileManagerChatMessages } from "@/lib/manager-chat-messages";
import { createSubmissionIdentities } from "@/lib/submission-identity";
import { announceChange } from "@/lib/change-events";
import { chatActivityLabels, chatRunActive } from "@/lib/manager-chat-runs";
import { isTicketUpdate } from "@/lib/today-model";
import { hideHistoricalFollowUp, isPublishedUpdate, sourcesForUpdate, updateMessageParts } from "@/lib/update-message";
import { calendarAttachmentAccept, prepareCalendarAttachment, type CalendarReviewAttachment } from "@/lib/calendar-intake-attachments";
import type { ChatMessage, InboxMessageListItem } from "@/lib/types";
import type { ProactiveActionState } from "@/lib/proactive-actions";
import { SafeMessageMarkdown } from "./BriefingReport";
import { leadThreadEmail, sortThreadEntries, type TodayThreadProposal } from "@/lib/today-thread";
import type { TodayThread } from "../today/use-today-thread";
import { TodayProposalCard, proposalCardId } from "../today/TodayProposalCard";
import { TodayProposalList } from "../today/TodayProposalList";
import { TodayThreadEmailEntry, threadEmailHeadline } from "../today/TodayThreadEmailEntry";
import "../today/today-thread.css";
import { UpdateCalendarAction } from "./UpdateCalendarAction";
import { RecurringPublicationLinks } from "./RecurringPublicationLinks";
import { RecurringTaskMatches } from "./RecurringTaskMatches";
import { LatestUpdateEvidence } from "./LatestUpdateEvidence";
import { UpdateLinkedText } from "./UpdateLinkedText";
import { useManagerWorkspace } from "./ManagerWorkspaceProvider";
import { useManagerChatRuns } from "./use-manager-chat-runs";
function SourceLoading() {
  const locale = useLocale();
  return <div className="om-update-source-loading" role="status" aria-live="polite">
    <p>{localizedCopy(locale, "Loading source email…", "正在加载来源邮件…", "元のメールを読み込み中…")}</p>
    <div aria-hidden="true" className="om-update-source-skeleton" />
    <div aria-hidden="true" className="om-update-source-skeleton" />
    <div aria-hidden="true" className="om-update-source-skeleton" />
  </div>;
}
const ApprovalInbox=dynamic(()=>import("./ApprovalInbox").then(module=>module.ApprovalInbox));
const InboxRouteSurface = dynamic(() => import("./InboxRouteSurface").then(module => module.InboxRouteSurface), { loading: SourceLoading });
export function UpdateItemDetail({ message, conversationId, initialSourceId, onClose, standalone = false, initialProposalId, initialProposalKind, reviewOnly = false, readerMessages = [], readMessageId, anchorMessageId, latestFirst = false, opening, itemSources = [], noteActions, thread, threadEmailId }: {
  /** The whole correspondence behind this item. With it, the conversation becomes one timeline. */
  thread?: TodayThread; threadEmailId?: string;
  message: ChatMessage; conversationId: string; initialSourceId?: string; dismissed?: boolean; onClose?: () => void;
  itemSources?: Array<{id:string;title:string}>; noteActions?: ReactNode;
  latestFirst?: boolean; anchorMessageId?: string; opening?: { failed: boolean; retry: () => void };
  standalone?: boolean; readMessageId?: string; initialProposalId?: string; initialProposalKind?:string; reviewOnly?: boolean; readerMessages?: InboxMessageListItem[];
}) {
  const productTransport = useProductTransport();
  const { workspaceOps } = useProductTransport();
  const locale = useLocale(), t = useTranslations("managerConversation"), manager = useManagerWorkspace();
  const { conversations: conversationReads, updates: updatesReads, updateActions: updateActionsApi } = useProductTransport();
  const l = useCallback((en: string, zh: string, ja: string) => localizedCopy(locale, en, zh, ja), [locale]);
  const { toast } = useOptionalToast();
  function completeCalendarReview(status: "completed" | "kept_both" | "color_applied" | "color_kept") {
    toast({ tone: "success", durationMs: 4000, body: status === "completed"
      ? l("Combined into one event.", "已合并为一条日程。", "予定を1件にまとめました。")
        : status === "color_applied" ? l("Scheme color applied.", "已应用方案颜色。", "ルールの色を適用しました。")
        : status === "color_kept" ? l("Existing color kept.", "已保留现有颜色。", "現在の色を保持しました。")
        : l("Both events will stay.", "保留两条日程。", "2件とも残します。") });
    onClose?.();
  }
  const { updateWorkspaceState } = manager;
  const replyTargetId = anchorMessageId ?? message.id;
  const shared=useSharedUpdateActions([message]);
  const linkedActions=actionsForUpdate(message,shared.actions);
  const [showLinkedActionLoading, setShowLinkedActionLoading] = useState(false);
  if (useInputsChanged(shared.ready, shared.error, message.id)) { setShowLinkedActionLoading(false); }
  useEffect(() => {
    if (shared.ready || shared.error) return;
    const timer = setTimeout(() => setShowLinkedActionLoading(true), 500);
    return () => clearTimeout(timer);
  }, [shared.ready, shared.error, message.id]);
  const [newsHidden,setNewsHidden]=useState(false);
  const [showMergeComposer,setShowMergeComposer]=useState(false);
  const [reviewAction,setReviewAction]=useState<{id:string;kind:string}|undefined>(initialProposalId ? {id:initialProposalId,kind:initialProposalKind??"calendar"} : undefined);
  if (useInputsChanged(initialProposalId, initialProposalKind)) {
    if (initialProposalId) setReviewAction({id: initialProposalId, kind: initialProposalKind ?? "calendar"});
  }
  const [sourceId, setSourceId] = useState(initialSourceId);
  const [visitedSources, setVisitedSources] = useState<string[]>(initialSourceId ? [initialSourceId] : []);
  const sourceButtons = useRef(new Map<string, HTMLButtonElement>());
  const backButton = useRef<HTMLButtonElement>(null);
  const sourceReturnFocus = useRef<HTMLButtonElement | null>(null);
  function openSource(id: string, trigger?: HTMLButtonElement) {
    sourceReturnFocus.current = trigger ?? null;
    setVisitedSources(current => current.includes(id) ? current : [...current, id]);
    setSourceId(id);
  }
  useEffect(() => {
    if (sourceId) backButton.current?.focus({ preventScroll: true });
  }, [sourceId]);
  const { runs, enqueue, retry, refreshFailed } = useManagerChatRuns();
  const runsRef = useRef(runs);
  useLayoutEffect(() => { runsRef.current = runs; });
  const { draft: input, setDraft: setInput, snapshot, clearSubmitted, isScopeCurrent } = useDurableChatComposer(`albarque.update-draft.${manager.userId}.${conversationId}.${replyTargetId}`);
  const [files, setFiles] = useState<CalendarReviewAttachment[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]), [error, setError] = useState("");
  const [historyError, setHistoryError] = useState("");
  const [optimisticMessages, setOptimisticMessages] = useState<ChatMessage[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const original = latestFirst ? message : messages.find(isPublishedUpdate) ?? message;
  const threadMessages = reconcileManagerChatMessages(optimisticMessages, messages, runs).filter(item => item.id !== original.id);
  const isEarlier = (item: ChatMessage) => isPublishedUpdate(item) || Boolean(item.todayReview);
  const earlier = latestFirst ? threadMessages.filter(isEarlier) : [];
  const discussion = latestFirst ? threadMessages.filter(item => !isEarlier(item) &&
    !(standalone && item.role === "assistant" && !item.clientTurnId && item.body === message.body)) : threadMessages;
  const latestReview = messages.flatMap(item => item.reviewProposalIds ?? []).at(-1);
  if (useInputsChanged(latestReview) && latestReview) {
    setReviewAction({ id: latestReview, kind: "calendar" });
  }
  const [firstUnread] = useState(message.updateThread?.firstUnreadId);
  const readThrough = useRef<string | undefined>(undefined);
  const publicationId = readMessageId ?? (!standalone && isPublishedUpdate(message) ? message.id : undefined);
  useEffect(() => {
    if (!publicationId) return;
    const markRead = () => {
      if (document.hidden || readThrough.current === publicationId) return;
      readThrough.current = publicationId;
      void acknowledgeUpdateRead(productTransport.updates, manager.userId, publicationId).catch(() => { if (readThrough.current === publicationId) readThrough.current = undefined; });
    };
    markRead();
    window.addEventListener("focus", markRead);
    window.addEventListener("online", markRead);
    document.addEventListener("visibilitychange", markRead);
    return () => {
      window.removeEventListener("focus", markRead);
      window.removeEventListener("online", markRead);
      document.removeEventListener("visibilitychange", markRead);
    };
  }, [publicationId, manager.userId, productTransport.updates]);
  const scrolled = useRef(false);
  const [busy, setBusy] = useState(false), [preparing, setPreparing] = useState(false);
  const [currentRunId, setCurrentRunId] = useState<string>();
  const threadTurns = new Set(messages.flatMap(item => item.clientTurnId ? [item.clientTurnId] : []));
  const currentRun = runs.find(run => run.id === currentRunId) ?? runs.filter(run => run.conversationId === conversationId && threadTurns.has(run.clientTurnId)).sort((a,b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  const [retrying, setRetrying] = useState(false), [retryError, setRetryError] = useState("");
  const retryLock = useRef(false);
  const [dismissedRequest, setDismissedRequest] = useState<string>();
  const requestVersion = JSON.stringify([currentRun?.id,currentRun?.status,currentRun?.updatedAt,retryError]);
  async function retryRequest() {
    if (!currentRun?.retryable || retryLock.current) return;
    retryLock.current = true; setRetrying(true); setRetryError(""); setDismissedRequest(undefined);
    try { await retry(currentRun.id); }
    catch { if (mounted.current) setRetryError(t("backgroundFailed")); }
    finally { retryLock.current = false; if (mounted.current) setRetrying(false); }
  }
  const activeRun = runs.find(run => run.conversationId === conversationId && chatRunActive(run));
  const active = Boolean(activeRun);
  // An unconfirmed send keeps its request ID for as long as the same thing is sent again.
  const [identities] = useState(createSubmissionIdentities);
  const inputRef = useRef<HTMLTextAreaElement>(null), fileRef = useRef<HTMLInputElement>(null);
  const admission = useRef(false), fileLock = useRef(false), mounted = useRef(true);
  const [actions, setActions] = useState<ProactiveActionState["actions"]>([]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    if (!conversationId) return;
    let live = true, loading = false;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      if (!live || loading) return;
      loading = true;
      clearTimeout(timer);
      try {
        const payload = standalone ? await conversationReads.get(conversationId, undefined, controller.signal) : await updatesReads.messageHistory(replyTargetId, controller.signal);
        if (!live) return;
        const saved = reconcileManagerChatMessages([], payload.messages ?? [], runsRef.current);
        setMessages(saved);
        setHistoryError("");
        setOptimisticMessages(current => current.filter(local => !saved.some(item => item.clientTurnId === local.clientTurnId)));
      } catch { if (live) setHistoryError(t("errorLoadHistory")); }
      finally {
        loading = false;
        if (live && (active || submitting)) timer = setTimeout(() => void load(), document.hidden ? 10_000 : 2_000);
      }
    };
    const wake = () => { void load(); };
    void load();
    window.addEventListener("focus", wake);
    window.addEventListener("online", wake);
    document.addEventListener("visibilitychange", wake);
    if (currentRun?.status === "succeeded") {
      void workspaceOps.workspace.get<Workspace>().then(({ workspace }) => { if (workspace && live) updateWorkspaceState(() => workspace); }).catch(() => {});
      announceChange("updates");
    }
    return () => {
      live = false; controller.abort(); clearTimeout(timer);
      window.removeEventListener("focus", wake);
      window.removeEventListener("online", wake);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [conversationId, replyTargetId, currentRun?.status, active, submitting, standalone, t, conversationReads, updatesReads, workspaceOps, updateWorkspaceState]);
  useEffect(() => {
    const controller = new AbortController();
    if (message.proactive) void updateActionsApi.state(message.proactive.eventId, controller.signal)
      .then(response => { if (response.ok && !controller.signal.aborted) setActions(response.value.actions ?? []); }).catch(() => {});
    return () => controller.abort();
  }, [message, currentRun?.status, updateActionsApi]);
  useEffect(() => {
    if (latestFirst || scrolled.current || !messages.length) return;
    const id = firstUnread;
    const target = id ? document.getElementById("update-thread-message-" + id) : undefined;
    if (target) target.scrollIntoView?.({ block: "start" });
    scrolled.current = true;
  }, [latestFirst, messages, firstUnread]);
  // With the correspondence loaded, emails, chat and Proposals share one timeline in the order they happened.
  const history = latestFirst ? thread?.history : undefined;
  const threadLoading = latestFirst && Boolean(thread) && history === undefined;
  const leadEmail = history ? leadThreadEmail(history.entries, threadEmailId) : undefined;
  const threadProposals: TodayThreadProposal[] = history ? history.entries.flatMap(entry => entry.type === "proposal" ? [entry] : []) : [];
  const threadProposalIds = new Set(threadProposals.map(proposal => proposal.id));
  const openProposals = threadProposals.filter(proposal => proposal.state === "open");
  const refreshThread = thread?.refresh;
  useEffect(() => { if (latestReview) refreshThread?.(); }, [latestReview, refreshThread]);
  function jumpToProposal(id: string) {
    setSourceId(undefined);
    setReviewAction({ id, kind: threadProposals.find(proposal => proposal.id === id)?.kind ?? "calendar" });
    requestAnimationFrame(() => {
      const card = document.getElementById(proposalCardId(id));
      card?.scrollIntoView?.({ block: "start", behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      card?.focus({ preventScroll: true });
    });
  }
  // Open on what this item is about now; everything before it is above.
  const positioned = useRef(false), releaseStart = useRef<() => void>(undefined);
  const startId = history && !opening ? (threadEmailId || !initialProposalId || !threadProposalIds.has(initialProposalId)
    ? "update-thread-message-" + original.id : proposalCardId(initialProposalId)) : undefined;
  useLayoutEffect(() => {
    if (!startId || positioned.current) return;
    positioned.current = true;
    const log = document.getElementById(startId)?.closest<HTMLElement>(".om-update-conversation-log");
    if (!log) return;
    const place = () => document.getElementById(startId)?.scrollIntoView?.({ block: "start" });
    place();
    if (typeof ResizeObserver === "undefined") return;
    // Cards above load after this and would push the start away. Hold it until the User takes over.
    const observer = new ResizeObserver(place);
    for (const child of log.children) observer.observe(child);
    const events = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
    const dialog = log.closest<HTMLElement>("[role=dialog]") ?? log;
    const release = () => { observer.disconnect(); events.forEach(name => dialog.removeEventListener(name, release, true)); };
    events.forEach(name => dialog.addEventListener(name, release, { capture: true, passive: true }));
    releaseStart.current = release;
  }, [startId]);
  useEffect(() => () => releaseStart.current?.(), []);
  const calendarReview = message.updateFinding?.calendarReview;
  const isCalendarReview = Boolean(calendarReview);
  const hasScheduleReview = Boolean(calendarReview?.hasDeletionProposals && !message.updateFinding?.dismissed);
  const hideLabel = l("Hide update from Today","从今天隐藏动态","今日からアップデートを非表示");
  const hiddenFromToday = newsHidden || shared.hiddenMessageIds.includes(message.id);
  function publication(item: ChatMessage) {
    if (item.id === message.id && hasScheduleReview) return null;
    const detail = item.updateFinding ?? item.proactive?.highlight;
    const parts = updateMessageParts(item).filter(part =>
      !latestFirst || part.placement !== "nextStep" || !hideHistoricalFollowUp(item, readerMessages));
    const renderPart = (part: typeof parts[number]) => <UpdateLinkedText key={part.placement} text={latestFirst ? explicitCcWording(part.text) : part.text}
      links={detail?.relatedLinks ?? item.calendarGap?.relatedLinks} placement={part.placement} />;
    const noteSources = [...new Map([
      ...(item.id === message.id ? itemSources : []), ...sourcesForUpdate(item,l),
    ].map(source => [source.id, source])).values()];
    const showProse = !(item.id === message.id && item.updateFinding?.calendarComparison);
    const inlineSignificance = Boolean(item.updateFinding?.calendarReview);
    return <>
      <div className="om-update-thread-meta"><strong className="om-update-speaker">{manager.assistantName}</strong>
        {item.createdAt && <time dateTime={item.createdAt}>{new Intl.DateTimeFormat(locale,{dateStyle:"medium",timeStyle:"short"}).format(new Date(item.createdAt))}</time>}
        {latestFirst && item.id === message.id && !message.updateFinding?.calendarComparison && <>
          {!history && <SharedUpdateActionStatus actions={visibleLinkedActions} />}
          {!standalone && !hiddenFromToday && <button type="button" className="om-icon-button om-today-hide"
            title={hideLabel} aria-label={hideLabel} disabled={busy} onClick={() => void hideNews()}>
            <EyeOff size={16} aria-hidden="true" />
          </button>}
        </>}
      </div>
      {showProse && parts.filter(part => !latestFirst || inlineSignificance || part.placement !== "significance").map(renderPart)}
      {item.recurringTaskMatches && <RecurringTaskMatches matches={item.recurringTaskMatches} onFollowUp={item.recurringPublication ? undefined : instruction => {
        setInput(current => [current.trim(), instruction].filter(Boolean).join("\n\n"));
        requestAnimationFrame(() => inputRef.current?.focus());
      }} />}
      {item.recurringPublication && <RecurringPublicationLinks publication={item.recurringPublication} />}
      {latestFirst && showProse && !inlineSignificance && parts.some(part => part.placement === "significance") && <details className="om-update-note-details">
        <summary>{l("Details", "详情", "詳細")}</summary>
        {parts.filter(part => part.placement === "significance").map(renderPart)}
      </details>}
      {latestFirst && <div className="om-today-resources">
        <LatestUpdateEvidence item={item} sources={noteSources} readerMessages={readerMessages} locale={locale} onOpen={openSource} directEmailId={item.id === message.id && itemSources.length === 1 ? itemSources[0].id : undefined} />
        {item.id === original.id && noteActions}
      </div>}
      {!latestFirst && !!sourcesForUpdate(item,l).length && <div className="om-update-message-sources"><span>{l("Source", "来源", "出典")}: </span>
        {sourcesForUpdate(item,l).map(source => <button type="button" key={source.id} ref={button => { if (button) sourceButtons.current.set(source.id,button); else sourceButtons.current.delete(source.id); }} className="updates-source-link" onClick={event => openSource(source.id,event.currentTarget)}>{source.title}</button>)}
      </div>}
    </>;
  }
  async function attach(selected: File[]) {
    if (fileLock.current || !selected.length) return;
    if (files.length + selected.length > 3) { setError(l("Attach up to three files.", "最多附加三个文件。", "添付できるファイルは3個までです。")); return; }
    fileLock.current = true; setPreparing(true); setError("");
    try { const prepared = await Promise.all(selected.map(prepareCalendarAttachment)); if (mounted.current) setFiles(current => [...current, ...prepared]); }
    catch { if (mounted.current) setError(l("That attachment could not be read. Try a smaller image or a PDF, document, spreadsheet, or text file.", "无法读取此附件，请尝试较小的图片、PDF、文档、表格或文本文件。", "添付を読み込めませんでした。小さな画像、PDF、文書、表計算またはテキストファイルをお試しください。")); }
    finally { fileLock.current = false; if (mounted.current) setPreparing(false); }
  }
  // A decided Proposal is history. Ask about the selected open one, or the only one left.
  const discussedProposalId = !history ? reviewAction?.id
    : openProposals.find(proposal => proposal.id === reviewAction?.id)?.id ?? (openProposals.length === 1 ? openProposals[0].id : undefined);
  async function send(instruction?: string) {
    if (!conversationId || admission.current || retryLock.current || active || preparing) return;
    const submittedDraft = snapshot();
    const text = instruction ? instruction + (input.trim() ? "\n" + l("Additional details: ", "补充信息：", "追加情報：") + input.trim() : "") : input.trim();
    if (!text && !files.length) return;
    const question = text || l("Please read these attachments for this update.", "请结合这条动态阅读附件。", "このアップデートについて添付を確認してください。");
    const signature = JSON.stringify([message.id, question, files]);
    const clientTurnId = identities.identify("send", signature);
    const sentFiles = files;
    const optimistic = pendingUserMessage(clientTurnId, question, { chatAttachmentNames: files.map(file => file.name) });
    setOptimisticMessages(current => [...current.filter(item => item.clientTurnId !== clientTurnId), optimistic]);
    admission.current = true; setSubmitting(true); setBusy(true); setError("");
    try {
      const run = await enqueue({ mode: "chat", conversationId, replyToMessageId: replyTargetId,
        clientTurnId, userMessage: question, chatAttachments: files,
        ...(reviewOnly ? {reviewOnly:true, ...(discussedProposalId ? {reviewProposalId:discussedProposalId} : {})} : {}),
        locale: resolveLocale("auto", locale), clientTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
      if (!mounted.current || !isScopeCurrent(submittedDraft)) return;
      setCurrentRunId(run.id); identities.settle("send");
      if (!instruction) clearSubmitted(submittedDraft);
      setFiles(current => current.filter(file => !sentFiles.includes(file)));
    } catch (failure) {
      if (mounted.current) {
        setOptimisticMessages(current => current.filter(item => item.clientTurnId !== clientTurnId));
        setError(failure instanceof Error ? failure.message : t("managerRequestFailed"));
      }
    }
    finally { admission.current = false; if (mounted.current) { setBusy(false); setSubmitting(false); } }
  }
  const actionLabel = (kind: string) => ({ reply: l("Draft a reply", "起草回复", "返信を下書き"), task: l("Add to to-dos", "添加到待办", "ToDoに追加"), project: l("Add to projects", "添加到项目", "プロジェクトに追加"), relationship: l("Add to relationships", "添加到关系", "連絡先に追加"), contact: l("Add to relationships", "添加到关系", "連絡先に追加"), note: l("Save a note", "保存笔记", "ノートに保存"), calendar: l("Add to calendar", "添加到日历", "カレンダーに追加") }[kind]);
  const suggestions = [...new Map(actions.filter(action => action.state === "review" && action.kind !== "calendar" && (!latestFirst || action.kind !== "reply" || message.proactive?.highlight?.replyAppropriate) && !linkedActions.some(link=>link.kind===action.kind))
    .flatMap(action => { const label = actionLabel(action.kind); return label ? [[action.kind, { label, prompt: label + ": " + action.title }] as const] : []; })).values()];
  const calendarId = message.calendarGap?.sourceId ?? message.updateFinding?.id ?? message.proactive?.eventId;
  const calendarTarget = calendarId && (message.calendarGap || isTicketUpdate(message) || actions.some(action => action.kind === "calendar" && action.state === "review"))
    ? { id: calendarId, kind: (message.calendarGap ? "email" : message.updateFinding ? "finding" : "event") as "email" | "finding" | "event" } : undefined;
  const failed = currentRun?.status === "failed" || currentRun?.status === "interrupted";
  async function hideNews(){
    setBusy(true);
    try{
      const response=await updateActionsApi.hideNews(message.id);
      if(!response.ok)throw new Error();
      setNewsHidden(true);announceChange("updates");
    }catch{setError(l("Could not hide this update. Try again.","无法隐藏这条动态，请重试。","アップデートを非表示にできませんでした。再試行してください。"));}
    finally{setBusy(false);}
  }
  const visibleLinkedActions = isCalendarReview ? [] : linkedActions;
  const proposalsToReview = [...new Map(visibleLinkedActions.filter(action=>action.state==="review").map(action=>[action.proposalId,action])).values()];
  const updateActions = message.updateFinding?.calendarComparison ? <UpdateCalendarComparison color={message.updateFinding.calendarComparison.kind === "color"} onComplete={completeCalendarReview} assistantName={manager.assistantName} key={message.updateFinding.id} id={message.updateFinding.id} disabled={busy||active||preparing} onAsk={question=>{setShowMergeComposer(true);setInput(question);requestAnimationFrame(()=>inputRef.current?.focus());}}/> : (<div className="om-update-suggestions">
            {!isCalendarReview && !shared.ready&&(shared.error||showLinkedActionLoading)&&<span role={shared.error?"alert":"status"}>{shared.error?l("Linked actions could not be checked.","无法检查关联操作。","関連する対応を確認できませんでした。"):l("Checking linked actions…","正在检查关联操作…","関連する対応を確認中…")}{shared.error&&<button type="button" onClick={shared.refresh}>{l("Retry","重试","再試行")}</button>}</span>}
            {!latestFirst && !isCalendarReview && <SharedUpdateActionStatus actions={visibleLinkedActions} />}
            {hasScheduleReview && message.updateFinding && <UpdateScheduleDeletionReview
              key={message.id}
              id={message.updateFinding.id}
              disabled={busy || active || preparing}
              initialProposals={calendarReview?.deletionProposals}
              onRemoved={count => {
                toast({ tone: "success", durationMs: 4000, body: l(count === 1 ? "Removed 1 date from Google Calendar." : "Removed "+count+" dates from Google Calendar.",
                  "已从 Google 日历移除 "+count+" 个日期。", count+" 件の日付を Google カレンダーから削除しました。") });
                // Today reloads; a review with every proposed date removed is resolved and leaves Conflicts.
                announceChange("updates");
              }}
              checkedAt={message.createdAt}
              notes={message.updateFinding.nextStep}
              sourceLinks={<>
                <LatestUpdateEvidence item={message} sources={[...new Map([...itemSources,...sourcesForUpdate(message,l)].map(source => [source.id,source])).values()]} readerMessages={readerMessages} locale={locale} onOpen={openSource} />
                {message.updateFinding.significance && <details className="om-update-note-details">
                  <summary>{l("Assessment details","评估详情","確認の詳細")}</summary>
                  <UpdateLinkedText text={message.updateFinding.significance} links={message.updateFinding.relatedLinks} placement="significance" />
                </details>}
              </>} />}
            {standalone ? null : hiddenFromToday ?<span>{l("Hidden from Today; linked actions remain unchanged.","已从今天隐藏；关联操作未更改。","今日から非表示にしました。関連する対応は変更されません。")}</span> : (!latestFirst || hasScheduleReview) && <button type="button" className="om-button om-button-quiet" disabled={busy} onClick={()=>void hideNews()}>{hideLabel}</button>}
            {proposalsToReview.filter(action => action.proposalId !== reviewAction?.id && !threadProposalIds.has(action.proposalId)).map(action=><button key={action.proposalId} type="button" className="om-button om-button-secondary" onClick={()=>setReviewAction({id:action.proposalId,kind:action.kind})}>{proposalsToReview.length > 1 && action.title?.trim() ? action.title : action.kind==="calendar"?l("Review calendar proposal","审核日历建议","カレンダーの提案を確認"):l("Review proposal","审核建议","提案を確認")}</button>)}
            {visibleLinkedActions.map(action => {
              const href = savedUpdateActionHref(action);
              return href && <a key={action.id} className="om-button om-button-quiet" href={href}>{l("View saved item","查看已保存的内容","保存済みの項目を表示")}</a>;
            })}

            {message.updateFinding?.calendarComparison && <UpdateCalendarComparison color={message.updateFinding.calendarComparison.kind === "color"} onComplete={completeCalendarReview} assistantName={manager.assistantName} key={message.updateFinding.id} id={message.updateFinding.id} disabled={busy || active || preparing} onAsk={question => void send(question)} />}
            {!!message.updateFinding?.scheduleRisks?.length && <><button type="button" className="om-button om-button-secondary" disabled={busy || active || preparing} onClick={() => void send(l("Please check transportation between these events using current evidence. Compare useful options, include arrival and walking buffers, and tell me if timing or locations need confirmation. Do not book or change anything.", "请根据最新信息查询这些日程之间的交通，比较可行方案，考虑步行及提前到达的时间；如时间或地点不明确，请先确认。不要预订或更改日程。", "最新の情報で予定間の交通を確認してください。徒歩と到着までの余裕を含めて選択肢を比較し、日時や場所が不明なら確認してください。予約や予定変更はしないでください。"))}>{l("Check transport", "查询交通", "交通を確認")}</button><button type="button" className="om-button om-button-secondary" disabled={busy || active || preparing} onClick={() => void send(l("Help me compare practical alternatives for these events, such as earlier departure, remote attendance if offered, or a rescheduling draft. Check what is actually possible and propose changes for my review.", "请帮我比较这些日程的可行替代方案，例如提前出发、已提供的远程参加方式或改期草稿。先核实可行性，再提出供我审阅的建议。", "早めの出発、提供されている場合のオンライン参加、日程調整の下書きなど、現実的な代案を一緒に検討してください。実際に可能か確認し、変更は確認用に提案してください。"))}>{l("Explore alternatives", "比较其他方案", "代案を考える")}</button></>}
            {calendarTarget && shared.ready && !linkedActions.some(action=>action.kind==="calendar") && !isCalendarReview && !message.updateFinding?.calendarComparison && !message.updateFinding?.scheduleRisks?.length && <UpdateCalendarAction key={calendarTarget.id} {...calendarTarget} disabled={busy || active || preparing} />}
            {suggestions.map(action => <button key={action.label} type="button" className="om-button om-button-secondary" disabled={busy || active || preparing} onClick={() => void send(action.prompt)}>{action.label}</button>)}
          </div>);
  const calendarChangeReview = !history && standalone && reviewAction?.kind === "update_calendar_item";
  const lastAnswer = discussion.at(-1);
  const clarification = discussion.at(-2);
  const duplicateHint = lastAnswer?.role === "assistant" && lastAnswer.duplicateReviewId === reviewAction?.id &&
    lastAnswer.duplicateReviewId && clarification?.role === "user" ? clarification.body : undefined;
  const reviewFor = (id: string, kind: string, onDismiss: () => void) => <ApprovalInbox duplicateHint={id === reviewAction?.id ? duplicateHint : undefined} today={latestFirst} key={id}
    destination={mutationDestination(({calendar:"create_calendar_item",contact:"create_contact",project:"create_plan",task:"create_task",affiliation:"create_affiliation",opportunity:"create_opportunity",knowledge:"create_note"} as Record<string,string>)[kind]??kind)}
    reviewOnly followLinks={false} panelOpen proposalId={id} onDismiss={onDismiss}/>;
  // Until the history arrives, do not open a review that would have to be mounted again.
  const proposalReview = reviewAction && !threadLoading && reviewFor(reviewAction.id, reviewAction.kind, () => { setReviewAction(undefined); shared.refresh(); });
  const discussionItem = (item: ChatMessage) => <div key={chatMessageKey(item)}>
    {item.id === firstUnread && <div className="om-update-thread-unread">{l("New updates", "新动态", "新しいアップデート")}</div>}
    <article id={"update-thread-message-" + item.id} className={isPublishedUpdate(item) ? "om-update-thread-change" : item.role === "user" ? "om-update-user-message" : undefined}>
      {isPublishedUpdate(item) ? publication(item) : <>
        <strong className="om-update-speaker">{item.role === "assistant" ? manager.assistantName : l("You", "你", "あなた")}
          {item.createdAt && Number.isFinite(Date.parse(item.createdAt)) && <time className="om-update-speaker-time" dateTime={item.createdAt}>{new Intl.DateTimeFormat(locale,{dateStyle:"medium",timeStyle:"short"}).format(new Date(item.createdAt))}</time>}</strong>
        <SafeMessageMarkdown>{latestFirst && item.role === "assistant" ? explicitCcWording(item.body) : item.body}</SafeMessageMarkdown>
      </>}
      {item.id === message.id && updateActions}
      {item.chatAttachmentNames?.map((name,index) => <p key={name + index} className="om-calendar-review-file-name">{name}</p>)}
      {item.reviewProposalIds?.map(id=><button type="button" key={id} className="om-button om-button-secondary" onClick={()=>history ? jumpToProposal(id) : setReviewAction({id,kind:"calendar"})}>{l("Review revised proposal","审阅修改后的建议","修正された提案を確認")}</button>)}
      {item.inlineProposal && <button type="button" className="om-button om-button-secondary" onClick={() => void manager.handleInlineProposalAction(item.id,"approve")}>{l("Approve proposal", "批准提案", "提案を承認")}</button>}
    </article>
        </div>;
  const noteArticle = (item: ChatMessage, headline?: string) => <article key="note" className={latestFirst ? "om-update-latest-note" : undefined} id={"update-thread-message-" + original.id}>
    {headline && <p className="om-thread-email-headline">{headline}</p>}
    {publication(item)}
    {!latestFirst && noteActions && <div className="om-update-suggestions">{noteActions}</div>}
    {!opening && original.id === message.id && updateActions}
  </article>;
  function timeline() {
    if (!history) return null;
    const shownMessages = new Set(threadMessages.map(item => item.id));
    const wroteBefore = (at: string, direction: string) => history.entries.some(entry =>
      entry.type === "email" && entry.direction !== direction && Date.parse(entry.at) < Date.parse(at));
    type Placed = { type: "email" | "message" | "proposal"; id: string; at: string; node: ReactNode };
    const entries = history.entries.flatMap((entry): Placed[] => {
      if (entry.type === "email" && entry.id === leadEmail?.id) return [];
      if (entry.type === "message") {
        return shownMessages.has(entry.id) ? [] : [{ type: entry.type, id: entry.id, at: entry.at,
          node: discussionItem({ id: entry.id, role: entry.role, body: entry.body, createdAt: entry.at }) }];
      }
      return [{ type: entry.type, id: entry.id, at: entry.at, node: entry.type === "email"
        ? <TodayThreadEmailEntry key={entry.id} email={entry} reply={wroteBefore(entry.at, entry.direction)} managerName={manager.assistantName} onOpen={openSource} />
        : <TodayProposalCard key={entry.id} proposal={entry} selected={reviewAction?.id === entry.id}
          onSelect={() => setReviewAction(current => current?.id === entry.id ? current : { id: entry.id, kind: entry.kind })}>
          {reviewFor(entry.id, entry.kind, () => { refreshThread?.(); shared.refresh(); })}
        </TodayProposalCard> }];
    });
    // The note speaks about the newest email, so it stands where that email arrived.
    const said = leadEmail && standalone ? [leadEmail.summary, leadEmail.nextStep].filter(Boolean).join("\n\n") : "";
    const at = leadEmail?.at ?? (standalone ? history.entries[0]?.at : undefined) ?? original.createdAt ?? "";
    entries.push({ type: "email", id: original.id, at, node: noteArticle({ ...original, createdAt: at || undefined, ...(said ? { body: said } : {}) },
      leadEmail && threadEmailHeadline(leadEmail, wroteBefore(leadEmail.at, "incoming"), locale)) });
    const now = new Date().toISOString();
    for (const item of discussion) entries.push({ type: "message", id: item.id, at: item.createdAt ?? now, node: discussionItem(item) });
    return <>
      {history.truncated && <p className="om-thread-truncated">{l("Older messages are in Inbox.", "更早的邮件请在收件箱中查看。", "これより前のメールは受信トレイで確認できます。")}</p>}
      {sortThreadEntries(entries).map(entry => entry.node)}
    </>;
  }
  return <div className={"om-update-conversation"+(hasScheduleReview ? " "+scheduleStyles.reader : "")} data-latest-first={latestFirst || undefined} data-thread={history ? true : undefined}>
    {threadProposals.length > 0 && <TodayProposalList proposals={threadProposals} selectedId={reviewAction?.id} onJump={jumpToProposal} />}
    <section hidden={!sourceId} className="om-update-email-view">
      <div className="om-update-source-toolbar">
        <button ref={backButton} type="button" className="om-button om-button-quiet" onClick={() => {
          const trigger = sourceReturnFocus.current ?? (sourceId && sourceButtons.current.get(sourceId));
          setSourceId(undefined);
          requestAnimationFrame(() => trigger && trigger.focus({ preventScroll: true }));
        }}>
          <ArrowLeft size={15} aria-hidden="true" />
          {l(`Back to ${manager.assistantName}`, `返回与 ${manager.assistantName} 的对话`, `${manager.assistantName} との会話に戻る`)}</button>
        <span>{l("Source email", "来源邮件", "元のメール")}</span>
      </div>
      {visitedSources.map(id => <div key={id} hidden={sourceId !== id} className="om-update-source-reader">
        <InboxRouteSurface readerMessageId={id} readerMessage={readerMessages.find(message=>message.id===id)} />
      </div>)}
    </section>
    <div hidden={Boolean(sourceId)} className="om-update-conversation-content">
      <div className="om-update-conversation-log" role="log" aria-label={manager.assistantName}>
        {calendarChangeReview && proposalReview}
        {history ? timeline() : !calendarChangeReview && noteArticle(original)}
        {opening?.failed && <div role="alert" className="om-update-opening-status">
          <p>{l("Could not open the conversation. Your item is unchanged.", "无法打开对话，该项目未更改。", "会話を開けませんでした。項目は変更されていません。")}</p>
          <button type="button" className="om-button om-button-secondary" onClick={opening.retry}>{l("Retry", "重试", "再試行")}</button>
        </div>}
        {latestFirst && !history && !calendarChangeReview && proposalReview}
        {latestFirst && thread?.failed && <div role="alert" className="om-update-opening-status">
          <p>{l("Could not load the history of this item.", "无法加载此项目的历史记录。", "この項目の履歴を読み込めませんでした。")}</p>
          <button type="button" className="om-button om-button-secondary" onClick={thread.refresh}>{l("Retry", "重试", "再試行")}</button>
        </div>}
        {earlier.length > 0 && <details className="om-update-earlier">
          <summary>{l("Earlier updates", "此前的动态", "以前のアップデート")}</summary>
          {earlier.map(item => <article key={item.id} id={"update-thread-message-" + item.id}>{publication(item)}</article>)}
        </details>}
        {!history && discussion.map(discussionItem)}
        {!latestFirst && !calendarChangeReview && proposalReview}
        {(active || submitting || preparing) && <p role="status">{t(submitting ? "chatActivitySubmitting" : preparing ? "backgroundQueued" : activeRun?.status === "queued" ? "chatActivityQueued" : activeRun?.activity ? chatActivityLabels[activeRun.activity] : "chatActivityRunning")}</p>}
        {(error || historyError) && <p role="alert">{error || historyError}</p>}
        {refreshFailed && active && <p role="status">{t("backgroundRefreshFailed")}</p>}
        {retrying && <p role="status">{t("resendingRequest")}</p>}
        {failed && !retrying && dismissedRequest !== requestVersion && <RecoveryNotice message={retryError || t(currentRun.status === "interrupted" ? "backgroundInterrupted" : "backgroundFailed")} closeLabel={t("closeRequestNotice")} onClose={() => setDismissedRequest(requestVersion)}>
          {currentRun.retryable && <button type="button" className="om-button om-button-secondary" onClick={() => void retryRequest()}>{t("resendRequest")}</button>}
        </RecoveryNotice>}
      </div>
      {!message.recurringPublication && (!message.updateFinding?.calendarComparison||showMergeComposer||threadMessages.some(item=>item.role==="user"))&&<form className="om-update-conversation-composer" onSubmit={(event: FormEvent) => { event.preventDefault(); void send(); }}>
        {!!files.length && <ul className="om-calendar-review-files">{files.map((file, index) => <li key={file.name + index}>{file.contentType.startsWith("image/") && <Image unoptimized width={44} height={44} src={file.dataUrl} alt={file.name} />}<span>{file.name}</span><button type="button" aria-label={l("Remove attachment", "移除附件", "添付を削除")} onClick={() => setFiles(current => current.filter((_, at) => at !== index))}><X size={14} aria-hidden /></button></li>)}</ul>}
        <textarea disabled={Boolean(opening)} rows={latestFirst ? 1 : undefined} onKeyDown={onManagerComposerKeyDown} ref={inputRef} value={input} maxLength={24000} className="om-input"
          aria-label={l(`Message ${manager.assistantName}`, `给 ${manager.assistantName} 发消息`, `${manager.assistantName} にメッセージ`)}
          placeholder={l(`Message ${manager.assistantName}…`, `给 ${manager.assistantName} 发消息…`, `${manager.assistantName} にメッセージ…`)}
          onChange={event => setInput(event.target.value)}
          onPaste={event => { const images = Array.from(event.clipboardData.items).filter(item => item.kind === "file" && item.type.startsWith("image/")).map(item => item.getAsFile()).filter((file): file is File => Boolean(file)); if (images.length) { if (!event.clipboardData.getData?.("text/plain")) event.preventDefault(); void attach(images); } }} />
        <div className="om-update-composer-tools"><input ref={fileRef} type="file" hidden multiple accept={calendarAttachmentAccept} onChange={event => { void attach(Array.from(event.target.files ?? [])); event.target.value = ""; }} />
          <button type="button" className="om-button om-button-quiet" disabled={Boolean(opening) || preparing} aria-label={l("Attach files", "附加文件", "ファイルを添付")} onClick={() => fileRef.current?.click()}><Paperclip size={17} aria-hidden /></button>
          <button type="submit" className="om-button om-button-primary" disabled={Boolean(opening) || (!input.trim() && !files.length) || busy || active || preparing || retrying} aria-label={l("Send message", "发送消息", "メッセージを送信")}><Send size={17} aria-hidden /></button>
        </div>
      </form>}
    </div>
  </div>;
}
