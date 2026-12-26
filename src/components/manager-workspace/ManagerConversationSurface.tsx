"use client";
import { startBackoffPolling } from "@/lib/visible-polling";
import { localDateKey } from "@/lib/today-model";
import { WorkspacePageHeader } from "./page-header";
import { localizedCopy, resolveLocale } from "@/lib/preferences";
import { contactNames } from "@/lib/contact-names";
import Link from "next/link";
import dynamic from "next/dynamic";
import { RecoveryNotice } from "./RecoveryNotice";
import { AgentTaskPanel } from "./AgentTaskPanel";
import { pendingUserMessage, reconcileManagerChatMessages } from "@/lib/manager-chat-messages";
import { createSubmissionIdentities } from "@/lib/submission-identity";
import { announceChange } from "@/lib/change-events";
import { groupManagerChats } from "@/lib/manager-chat-history";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useSearchParams as useNextSearchParams } from "next/navigation";
import { ConfirmDialog } from "@/components/primitives/ConfirmDialog";
import { useLocale, useTranslations } from "next-intl";
import { Archive, MoreHorizontal, Pin, PinOff, PanelLeft, Plus, Trash2, X } from "lucide-react";
import { ChatSurface } from "@/components/manager-desk/chat-surface";
import { LinkedRecurringRun } from "./LinkedRecurringRun";
import { recurringPublication } from "@/lib/recurring-run-link";
import { RecurringTasksPanel } from "./RecurringTasksPanel";
const UpdatesHistoryView = dynamic(() => import("./UpdatesHistoryView").then(module => module.UpdatesHistoryView));
import { type ManagerConversation, type ManagerRoutine } from "@/lib/manager-routines";
import { ApiError } from "@/lib/api/client";
import { useProductTransport } from "@/lib/product-transport/context";
import { ResumeAutomationButton } from "./ResumeAutomationButton";
import type { UpdatesState } from "@/lib/server/manager-updates";
import { ConnectedUpdateFinding } from "./ConnectedUpdateFinding";
import { UpdatesHighlight } from "./UpdatesHighlight";
import { UpdatesSecurityDigest } from "./UpdatesSecurityDigest";
import { groupUpdatesSecurity, groupConnectedUpdates } from "@/lib/updates-security";
import { UpdatesMessageActions } from "./UpdatesMessageActions";
import { TodayDetailWindow } from "../today/TodayDetailWindow";
import type { ChatMessage } from "@/lib/types";
import { navigateClient, useClientSearchParams } from "@/lib/client-navigation";
import { useManagerWorkspace } from "./ManagerWorkspaceProvider";
import { useManagerChatRuns } from "./use-manager-chat-runs";
import { chatActivityLabels, chatRunActive, isChatActivity } from "@/lib/manager-chat-runs";
type Pane = { kind: "chat"; id?: string } | { kind: "new-chat" };
const UpdateItemDetail = dynamic(() => import("./UpdateItemDetail").then(module => module.UpdateItemDetail));
export function ManagerConversationSurface({ updatesOnly = false, active = true, notice }: { updatesOnly?: boolean; active?: boolean; notice?: ReactNode }) {
  const { userId } = useManagerWorkspace();
  return updatesOnly ? <>{notice}<UpdatesHistoryView key={userId} active={active} /></> : <ManagerChatSurface key={userId} active={active} notice={notice} />;
}
function ManagerChatSurface({ active = true, notice }: { active?: boolean; notice?: ReactNode }) {
  const manager = useManagerWorkspace();
  const { updates: updatesTransport, conversations: conversationReads } = useProductTransport();
  const { setWorkHelpRequest } = manager;
  const workHelpRequest = manager.workHelpRequest;
  const searchParams = useClientSearchParams(useNextSearchParams());
  const relationshipRequest = searchParams.get("relationship");
  const askRequest = searchParams.get("ask");
  const t = useTranslations("managerConversation");
  const interfaceLocale = useLocale();
  const [updates, setUpdates] = useState<UpdatesState>();
  const [updateDetail, setUpdateDetail] = useState<{ message: ChatMessage; sourceId?: string }>();
  const [unreadVisit, setUnreadVisit] = useState<{ conversationId: string; readAt: string }>();
  const draftByPane = useRef(new Map<string, string>());

  const [conversations, setConversations] = useState<ManagerConversation[]>([]);
  const [archivedConversations, setArchivedConversations] = useState<ManagerConversation[]>([]);
  const archiveVersion = useRef(0);
  const archiveOwner = useRef(manager.userId);
  archiveOwner.current = manager.userId;
  const [archiveLoading, setArchiveLoading] = useState(false);
  const [archiveError, setArchiveError] = useState(false);
  const [taskConversationIds, setTaskConversationIds] = useState<string[]>([]);
  useEffect(() => { archiveVersion.current += 1; setArchivedConversations([]); setArchiveLoading(false); setArchiveError(false); return () => { archiveVersion.current += 1; }; }, [manager.userId]);
  const [historyNow, setHistoryNow] = useState(Date.now);
  useEffect(() => { const timer = window.setInterval(() => setHistoryNow(Date.now()), 60000); return () => window.clearInterval(timer); }, []);
  const [routines, setRoutines] = useState<ManagerRoutine[]>([]);
  const [pane, setPane] = useState<Pane>(() => ({ kind: workHelpRequest ? "new-chat" : "chat" }));
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatSurfaceKey, setChatSurfaceKey] = useState(0);
  const paneRef = useRef(pane);
  paneRef.current = pane;
  const historyRequestVersion = useRef(0);
  const runHistoryRead = useRef<{ id: string; selection: number; request: number; revision: string; result: Promise<void> } | null>(null);
  const [input, setInput] = useState("");
  const draftKey = `${pane.kind}:${"id" in pane ? pane.id ?? "" : ""}`;

  const [replyTargets, setReplyTargets] = useState<Record<string, ChatMessage | undefined>>({});
  const replyTarget = replyTargets[draftKey];
  const [composerFocusKey, setComposerFocusKey] = useState(0);
  function selectReply(message: ChatMessage) { setReplyTargets(current => ({ ...current, [draftKey]: message })); setComposerFocusKey(current => current + 1); }

  const replyPreview = replyTarget ? <div className="updates-reply-preview"><span>{t("updates.replyingTo", { preview: (replyTarget.proactive?.highlight?.summary ?? replyTarget.body).slice(0, 120) })}</span><button type="button" aria-label={t("updates.cancelReply")} onClick={() => setReplyTargets(current => ({ ...current, [draftKey]: undefined }))}>×</button></div> : null;

  const chatRuns = useManagerChatRuns();
  const runsRef = useRef(chatRuns.runs);
  runsRef.current = chatRuns.runs;
  const [busyByPane,setBusyByPane] = useState<Record<string,boolean>>({});
  const [statusByPane,setStatusByPane] = useState<Record<string,string>>({});
  const activeConversationId = pane.kind === "chat" ? pane.id : undefined;
  const [retryingRunId, setRetryingRunId] = useState<string>();
  const currentRun = chatRuns.runs.filter(r=>r.conversationId===activeConversationId).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt))[0];
  const retryingCurrentRun = Boolean(retryingRunId && retryingRunId === currentRun?.id);
  const activeRun = chatRuns.active(activeConversationId);
  const busy = Boolean(busyByPane[draftKey] || activeRun || retryingCurrentRun);
  const [dismissedNotices, setDismissedNotices] = useState<Record<string, string>>({});
  const retryInFlight = useRef(false);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const updatesCheckInFlight = useRef(false);
  const [updatesCheckFailed, setUpdatesCheckFailed] = useState(false);
  const status = statusByPane[draftKey] || (currentRun?.error ? t(currentRun.status === "interrupted" ? "backgroundInterrupted" : "backgroundFailed") : "");
  function setBusy(value:boolean) { setBusyByPane(current=>({...current,[draftKey]:value})); }
  const setStatus = useCallback((value: string) => {
    setStatusByPane(current => ({ ...current, [draftKey]: value }));
  }, [draftKey]);
  const requestNoticeKey = `${manager.userId}:${draftKey}:request`;
  const requestNoticeVersion = JSON.stringify([currentRun?.id, currentRun?.status, currentRun?.updatedAt, status]);
  const hasRequestNotice = Boolean(status && !busy);
  const requestNotice = hasRequestNotice && dismissedNotices[requestNoticeKey] !== requestNoticeVersion ? (
    <RecoveryNotice message={status} closeLabel={t("closeRequestNotice")} onClose={() => setDismissedNotices(current => ({ ...current, [requestNoticeKey]: requestNoticeVersion }))}>
      {currentRun?.retryable ? <button type="button" disabled={busy || Boolean(retryingRunId)} onClick={() => void retryRequest()}>{t("resendRequest")}</button> : null}
    </RecoveryNotice>
  ) : null;
  async function retryRequest() {
    if (!currentRun?.retryable || busy || retryInFlight.current) return;
    retryInFlight.current = true;
    setRetryingRunId(currentRun.id);
    setStatus("");
    setDismissedNotices(current => ({ ...current, [requestNoticeKey]: "" }));
    try { await chatRuns.retry(currentRun.id); }
    catch { setStatus(t("backgroundFailed")); }
    finally { retryInFlight.current = false; setRetryingRunId(undefined); }
  }
  const activity = retryingCurrentRun ? t("resendingRequest")
    : activeRun?.status === "queued" ? t("chatActivityQueued")
    : activeRun ? t(isChatActivity(activeRun.activity) ? chatActivityLabels[activeRun.activity] : "chatActivityRunning")
    : busyByPane[draftKey] ? t("chatActivitySubmitting")
    : undefined;
  const healthWarning = updates?.health && ["error", "paused", "unknown"].includes(updates.health.state) ? updates.health : undefined;
  const hasHealthWarning = Boolean(healthWarning);
  const updatesNoticeKey = `${manager.userId}:${updates?.conversationId}:health`;
  const updatesNoticeVersion = JSON.stringify(healthWarning);
  useEffect(() => {
    if (!hasHealthWarning) setDismissedNotices(current => current[updatesNoticeKey] ? { ...current, [updatesNoticeKey]: "" } : current);
  }, [hasHealthWarning, updatesNoticeKey]);
  async function checkUpdates() {
    if (updatesCheckInFlight.current) return;
    updatesCheckInFlight.current = true;
    setCheckingUpdates(true);
    setUpdatesCheckFailed(false);
    try {
      const state = await updatesTransport.state();
      setUpdates(state);
    } catch { setUpdatesCheckFailed(true); }
    finally { updatesCheckInFlight.current = false; setCheckingUpdates(false); }
  }
  const updatesNotice = healthWarning && dismissedNotices[updatesNoticeKey] !== updatesNoticeVersion ? (
    <RecoveryNotice message={t(healthWarning.state === "paused" ? "updates.processingPaused" : "updates.processingIncomplete")} closeLabel={t("updates.closeProcessingNotice")} onClose={() => setDismissedNotices(current => ({ ...current, [updatesNoticeKey]: updatesNoticeVersion }))}>
      <button type="button" disabled={checkingUpdates} onClick={() => void checkUpdates()}>{t(checkingUpdates ? "updates.checkingStatus" : "updates.checkAgain")}</button>
      <Link href="/inbox">{t("updates.reviewInbox")}</Link>
      {healthWarning.state === "paused" ? <><ResumeAutomationButton disabled={checkingUpdates} onResumed={() => void checkUpdates()} /><span>{t("updates.adminRecovery")}</span></> : null}
      {updatesCheckFailed ? <span role="alert">{t("updates.checkFailed")}</span> : null}
    </RecoveryNotice>
  ) : null;
  // An unconfirmed send keeps its request ID, per pane, for as long as the same thing is sent again.
  const [identities] = useState(createSubmissionIdentities);
  const admissionInFlight=useRef(0);

  const [renaming, setRenaming] = useState<ManagerConversation>();
  const [renameTitle, setRenameTitle] = useState("");
  const [renameBusy, setRenameBusy] = useState(false);
  const [renameError, setRenameError] = useState("");
  const common = useTranslations("common");
  const [menuId, setMenuId] = useState<string>();
  const [railOpen, setRailOpen] = useState(false);
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [railDesktop, setRailDesktop] = useState(false);
  const railToggleRef = useRef<HTMLButtonElement>(null);
  const railCollapseRef = useRef<HTMLButtonElement>(null);
  const railFocusPending = useRef(false);
  useEffect(() => {
    const media = window.matchMedia?.("(min-width: 761px)");
    if (!media) return;
    const update = () => setRailDesktop(media.matches);
    update();
    media.addEventListener?.("change", update);
    return () => media.removeEventListener?.("change", update);
  }, []);
  useEffect(() => {
    if (!railFocusPending.current) return;
    (railCollapsed ? railToggleRef : railCollapseRef).current?.focus();
    railFocusPending.current = false;
  }, [railCollapsed]);
  function changeRail(collapsed: boolean) { railFocusPending.current = true; setRailCollapsed(collapsed); }
  const workHelpRequestRef = useRef(workHelpRequest);
  const selectionVersion = useRef(0);
  workHelpRequestRef.current = workHelpRequest;

  const cancelSelection = useCallback(() => {
    selectionVersion.current += 1;
  }, []);

  useEffect(() => {
    if (!railOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setRailOpen(false);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [railOpen]);

  const loadLists = useCallback(async () => {
    await Promise.all([
      conversationReads.list(t("errorLoadLists")).then(setConversations),
      conversationReads.routines(t("errorLoadLists"), true).then(setRoutines),
    ]);

  }, [t, conversationReads]);

  useEffect(() => {
    void loadLists().catch((error) => setStatus(error instanceof Error ? error.message : t("errorLoadHistory")));
  }, [loadLists, t, setStatus]);

  const refreshConversation = useCallback((id: string, selection: number, revision?: string) => {
    const previous = runHistoryRead.current;
    if (revision && previous?.id === id && previous.selection === selection &&
        previous.request === historyRequestVersion.current && previous.revision === revision) {
      return previous.result;
    }

    const request = ++historyRequestVersion.current;
    const result = (async () => {
      const payload = await conversationReads.get(id, t("errorLoadConversation"));
      if (selection !== selectionVersion.current || request !== historyRequestVersion.current) return;
      if (!payload.messages) throw new Error(t("errorLoadConversation"));
      if (payload.conversation) setConversations(current => current.map(row => row.id === id && payload.conversation!.updatedAt >= row.updatedAt ? payload.conversation! : row));
      setMessages(current => reconcileManagerChatMessages(current, payload.messages!, runsRef.current));
    })().catch((error: unknown) => {
      if (runHistoryRead.current?.request === request) runHistoryRead.current = null;
      throw error;
    });
    // Admission and the run observer can see the same revision independently.
    runHistoryRead.current = revision ? { id, selection, request, revision, result } : null;
    return result;
  }, [t, conversationReads]);

  const selectConversation = useCallback(async (id: string) => {
    const currentSelection = ++selectionVersion.current;
    const switching = paneRef.current.kind !== "chat" || paneRef.current.id !== id;
    setInput(draftByPane.current.get(`chat:${id}`) ?? storedManagerDraft(`chat:${id}`));
    if (switching) { setMessages([]); setChatSurfaceKey(key => key + 1); }
    setPane({ kind: "chat", id });
    setMenuId(undefined);
    setStatusByPane(current=>({...current,[`chat:${id}`]:""}));
    try { await refreshConversation(id, currentSelection); }
    catch (error) {
      if (currentSelection !== selectionVersion.current) return;
      if (error instanceof ApiError) { setStatusByPane(current=>({...current,[`chat:${id}`]:error.message})); return; }
      throw error;
    }
  }, [refreshConversation]);

  // A scheduled routine owns its conversation; expose it through one entry.
  const routineConversationIds = useMemo(() => new Set(routines.flatMap(routine => routine.conversationId ? [routine.conversationId] : [])), [routines]);
  const ordinaryConversations = useMemo(() => conversations.filter(conversation => conversation.kind !== "proactive" && !routineConversationIds.has(conversation.id)), [conversations, routineConversationIds]);



  async function startNewChat() {
    cancelSelection();
    setChatSurfaceKey(key => key + 1);
    setPane({ kind: "new-chat" });
    setMessages([]);
    setInput("");
    setMenuId(undefined);
    setStatus("");
  }

  async function ask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await sendQuestion(input.trim());
  }

  async function sendQuestion(question: string, newConversation = false, onConversationCreationStarted?: () => void, target = replyTarget, updatesAction?: "draft") {
    if (!question || busy) return;
    admissionInFlight.current+=1;
    const retainedDraft = updatesAction ? input : undefined;
    cancelSelection();
    const requestSelection=selectionVersion.current + (newConversation ? 1 : 0);
    if (newConversation) { cancelSelection(); setChatSurfaceKey(key => key + 1); setPane({ kind: "new-chat" }); setMessages([]); }
    setBusy(true);
    setStatus("");
    let conversationId = newConversation ? undefined : pane.kind === "chat" ? pane.id : undefined;
    const initialRequestKey = newConversation ? "new-chat:" : draftKey;
    let requestKey=initialRequestKey;
    if (newConversation) setBusyByPane(current => ({ ...current, [requestKey]: true }));
    const setStatusesForRequest=(value:string)=>setStatusByPane(current=>({...current,[requestKey]:value}));
    try {
      const signature=JSON.stringify([question,newConversation?undefined:target?.id,updatesAction,interfaceLocale,Intl.DateTimeFormat().resolvedOptions().timeZone]);
      const clientTurnId = identities.identify(requestKey, signature, conversationId ? `om-chat-admission:${conversationId}` : undefined);
      const optimistic = pendingUserMessage(clientTurnId, question, target ? { replyTo: { messageId: target.id, preview: (target.proactive?.highlight?.summary ?? target.body).slice(0, 240), sourceMessageId: target.proactive?.sourceMessageId ?? target.replyTo?.sourceMessageId } } : {});
      if(requestSelection===selectionVersion.current) setMessages((current) => [...current.filter(message => message.clientTurnId !== clientTurnId), optimistic]);
      draftByPane.current.set(draftKey, "");
      storeManagerDraft(draftKey, "");
      if(requestSelection===selectionVersion.current) setInput("");
      if (!conversationId) {
        const creatingConversation = conversationReads.create(t("errorStartChat"));
        onConversationCreationStarted?.();
        const createdPayload = await creatingConversation;
        if (!createdPayload.conversation) throw new Error(t("errorStartChat"));
        conversationId = createdPayload.conversation.id;
        if(requestSelection===selectionVersion.current) setPane({ kind: "chat", id: conversationId });
        setConversations((current) => [createdPayload.conversation!, ...current]);
        requestKey=`chat:${conversationId}`;
        setBusyByPane(current=>({...current,[requestKey]:true}));
      }
      identities.share(initialRequestKey, requestKey);
      identities.keep(requestKey, `om-chat-admission:${conversationId}`);
      const acceptedRun = await chatRuns.enqueue(
        {
          mode: "chat",
          locale:resolveLocale("auto",interfaceLocale),
          replyToMessageId: newConversation ? undefined : target?.id,
          updatesAction,
          conversationId,
          clientTurnId,
          userMessage: question,
          clientTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        }
      );
      // Fast history responses can resolve before React renders the new run.
      runsRef.current = [acceptedRun, ...runsRef.current.filter(run => run.id !== acceptedRun.id)];
      identities.settle([requestKey, initialRequestKey], `om-chat-admission:${conversationId}`);
      setReplyTargets(current => ({ ...current, [draftKey]: undefined }));
      if(requestSelection===selectionVersion.current) {
        // Admission is already durable. A history read failure must not turn
        // an accepted request into a resend or erase its optimistic bubble.
        const revision = JSON.stringify([acceptedRun.id, acceptedRun.status, acceptedRun.updatedAt]);
        await refreshConversation(conversationId, requestSelection, revision).catch(() => {});
      }
      await loadLists().catch(() => {});
      setStatusesForRequest("");
    } catch (error) {
      // A transport error does not prove rejection. Retain the submitted message and request ID.
      if(requestSelection===selectionVersion.current) setMessages(current=>current);
      // A request can fail after the user switches tabs and types a newer question.
      draftByPane.current.set(draftKey, question);
      storeManagerDraft(requestKey, question);
      if(requestSelection===selectionVersion.current) setInput(current=>current||question);
      setStatusesForRequest(error instanceof Error ? error.message : t("managerRequestFailed"));
    } finally {
      if (retainedDraft !== undefined) {
        draftByPane.current.set(draftKey, retainedDraft); storeManagerDraft(draftKey, retainedDraft);
        if(requestSelection===selectionVersion.current) setInput(retainedDraft);
      }
      admissionInFlight.current=Math.max(0,admissionInFlight.current-1);
      setBusy(false);
      setBusyByPane(current=>({...current,[requestKey]:false,[initialRequestKey]:false}));
    }
  }

  const currentRunRevision = currentRun && JSON.stringify([currentRun.id, currentRun.status, currentRun.updatedAt]);
  useEffect(() => {
    if (!activeConversationId || !currentRunRevision) return;
    void refreshConversation(activeConversationId, selectionVersion.current, currentRunRevision).catch(() => {});
  }, [activeConversationId, currentRunRevision, refreshConversation]);

  const sendQuestionRef = useRef(sendQuestion);
  sendQuestionRef.current = sendQuestion;
  const handledHelp = useRef<string | undefined>(undefined);
  useEffect(() => {
    const request = workHelpRequest;
    if (!request || handledHelp.current === request.id || busy) return;
    handledHelp.current = request.id;
    cancelSelection();
    setPane({ kind: "new-chat" });
    setMessages([]);
    setInput("");
    setMenuId(undefined);
    void sendQuestionRef.current(request.prompt, true, () => setWorkHelpRequest(undefined));
  }, [workHelpRequest, setWorkHelpRequest, busy, cancelSelection]);

  const handledRelationship = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!relationshipRequest || handledRelationship.current === relationshipRequest) return;
    const contact = manager.workspace.contacts.find(item => item.id === relationshipRequest && item.status !== "archived");
    if (!contact) return;
    handledRelationship.current = relationshipRequest;
    const name = contactNames(contact, interfaceLocale).primary;
    const prompt = localizedCopy(interfaceLocale,
      `What do I need to remember about ${name}? Summarize our recent context and suggest whether a follow-up would be useful.`,
      `帮我梳理一下我和${name}的关系背景与近期互动，并建议是否需要跟进。`,
      `${name}との関係と最近のやり取りを要約し、フォローアップが必要か提案してください。`);
    const existingDraft = draftByPane.current.get("new-chat:") ?? storedManagerDraft("new-chat:");
    cancelSelection();
    setPane({ kind: "new-chat" });
    setMessages([]);
    setChatSurfaceKey(key => key + 1);
    setInput(existingDraft.trim() ? existingDraft : prompt);
    setComposerFocusKey(key => key + 1);
    const next = new URLSearchParams(searchParams.toString());
    next.delete("relationship");
    navigateClient(`/manager${next.size ? `?${next}` : ""}`, { replace: true, preserveState: true });
  }, [relationshipRequest, manager.workspace.contacts, interfaceLocale, cancelSelection, searchParams]);

  // ?ask=… from an extension's prompt buttons: a new chat with the text ready to send,
  // so the user can attach a photo first. Never sent on its own.
  const handledAsk = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (askRequest === null || handledAsk.current === askRequest) return;
    handledAsk.current = askRequest;
    cancelSelection();
    setPane({ kind: "new-chat" });
    setMessages([]);
    setChatSurfaceKey(key => key + 1);
    setInput(askRequest.slice(0, 2000));
    setComposerFocusKey(key => key + 1);
    const next = new URLSearchParams(searchParams.toString());
    next.delete("ask");
    navigateClient(`/manager${next.size ? `?${next}` : ""}`, { replace: true, preserveState: true });
  }, [askRequest, cancelSelection, searchParams]);

  async function patchConversation(id: string, patch: Record<string, unknown>) {
    const payload = await conversationReads.patch(id, patch, t("errorUpdateConversation"));
    if (!payload.conversation) throw new Error(t("errorUpdateConversation"));
    setArchivedConversations(current => payload.conversation!.archivedAt ? [payload.conversation!, ...current.filter(chat => chat.id !== id)] : current.filter(chat => chat.id !== id));
    setConversations((current) => current
      .filter((conversation) => !payload.conversation!.archivedAt || conversation.id !== id)
      .map((conversation) => conversation.id === id ? payload.conversation! : conversation));
    if (payload.conversation.archivedAt && pane.kind === "chat" && pane.id === id) await startNewChat();
    setMenuId(undefined);
  }

  function renameConversation(conversation: ManagerConversation) {
    setRenaming(conversation);
    setRenameTitle(conversation.title);
    setRenameError("");
    setMenuId(undefined);
  }

  async function saveRename() {
    const title = renameTitle.trim();
    if (!renaming || renameBusy || !title) return;
    setRenameBusy(true);
    try {
      if (title !== renaming.title) await patchConversation(renaming.id, { title });
      setRenaming(undefined);
    } catch {
      setRenameError(t("errorUpdateConversation"));
    } finally {
      setRenameBusy(false);
    }
  }

  async function deleteConversation(conversation: ManagerConversation) {
    if (!window.confirm(t("deleteConfirm", { title: conversation.title }))) return;
    await conversationReads.remove(conversation.id, t("errorDeleteConversation"));
    setConversations((current) => current.filter((entry) => entry.id !== conversation.id));
    setArchivedConversations(current => current.filter(entry => entry.id !== conversation.id));
    if (pane.kind === "chat" && pane.id === conversation.id) await startNewChat();
    setMenuId(undefined);
  }

  const selectedConversation = useMemo(() => pane.kind === "chat" && pane.id ? conversations.find((conversation) => conversation.id === pane.id) : undefined, [conversations, pane]);

  const isUpdates = pane.kind === "chat" && !!updates && pane.id === updates.conversationId;
  useEffect(() => {
    if (!isUpdates || !active) { setUnreadVisit(undefined); return; }
    setUnreadVisit(current => current?.conversationId === updates.conversationId ? current : { conversationId: updates.conversationId, readAt: updates.readAt });
  }, [active, isUpdates, updates?.conversationId, updates?.readAt]);
  const firstUnreadId = isUpdates && unreadVisit?.conversationId === updates?.conversationId
    ? messages.find(message => message.role === "assistant" && message.createdAt && Date.parse(message.createdAt) > Date.parse(unreadVisit.readAt))?.id
    : undefined;

  const securityGroups = useMemo(() => isUpdates ? groupConnectedUpdates(groupUpdatesSecurity(messages, firstUnreadId, Intl.DateTimeFormat().resolvedOptions().timeZone), firstUnreadId, true) : messages.map(message => [message]), [isUpdates, messages, firstUnreadId]);
  const openedUpdateMessage = useRef<string | undefined>(undefined);
  useEffect(() => {
    const selected = searchParams.get("message");
    if (!isUpdates || !selected || openedUpdateMessage.current === selected) return;
    const element = document.getElementById("update-" + selected);
    if (element) { element.scrollIntoView({block:"center"}); openedUpdateMessage.current = selected; }
  }, [isUpdates, messages, searchParams]);
  const securityByAnchor = new Map(securityGroups.map(group => [group[0].id, group]));
  const { dateHeadings, updatesMessages } = useMemo(() => {
    const headings = new Set<string>();
    const days: ChatMessage[][] = [];
    let previousDay: string | undefined;
    if (isUpdates) for (const [message] of securityGroups) {
      const day = localDateKey(message.createdAt);
      if (day && day !== previousDay) {
        headings.add(message.id);
        days.push([]);
        previousDay = day;
      }
      if (!days.length) days.push([]);
      days.at(-1)!.push(message);
    }
    return { dateHeadings: headings, updatesMessages: days.reverse().flat() };
  }, [isUpdates, securityGroups]);
  const dateHeadingFormat = new Intl.DateTimeFormat(interfaceLocale, { weekday: "long", year: "numeric", month: "long", day: "numeric" });

  const renderUpdatesHighlight = (message: ChatMessage) => message.updateFinding ? <ConnectedUpdateFinding message={message} onOpen={sourceId => setUpdateDetail({ message, sourceId })} onReply={() => selectReply(message)} /> : message.proactive && updates ? <UpdatesHighlight showDraftButton={false} message={message} busy={busy} onReply={() => selectReply(message)} onDraft={() => void sendQuestion(t("updates.makeDraftPrompt"), false, undefined, message, "draft")} dismissed={updates.dismissedEventIds.includes(message.proactive.eventId)} onAction={async action => { try { const state = await updatesTransport.patch({ action, eventId: message.proactive!.eventId }); setUpdates(current => current ? { ...current, dismissedEventIds: state.dismissedEventIds } : state); } catch (error) { setStatus(error instanceof Error ? error.message : t("errorLoadHistory")); } }} actions={<UpdatesMessageActions message={message} onOpen={() => setUpdateDetail({ message })} dismissed={updates.dismissedEventIds.includes(message.proactive.eventId)} />} /> : undefined;

  const lastHighlightId = [...messages].reverse().find(message => message.role === "assistant")?.id;
  useEffect(() => {
    if (!active || !isUpdates || !unreadVisit || !lastHighlightId || document.hidden) return;
    void updatesTransport.patch({ action: "read", messageId: lastHighlightId }).then(state => {
      announceChange("updates");
      setUpdates(current => current ? { ...current, readAt: state.readAt, unread: state.unread } : state);
    }).catch(() => {});
  }, [active, isUpdates, unreadVisit, lastHighlightId, updatesTransport]);
  const wasUpdatesActive = useRef(active);
  useEffect(() => {
    const resumed = active && !wasUpdatesActive.current;
    wasUpdatesActive.current = active;
    if (!active || pane.kind !== "chat" || !pane.id || pane.id !== updates?.conversationId || busy) return;
    let disposed = false;
    const refresh = () => {
      if (document.hidden) return;
      const version = selectionVersion.current;
      void conversationReads.get(pane.id!).then(payload => { if (!disposed && version === selectionVersion.current && payload.messages) setMessages(payload.messages); }).catch(() => {});
    };
    if (resumed) refresh();
    const stopPolling = startBackoffPolling(30000, refresh);
    return () => { disposed = true; stopPolling(); };
  }, [active, pane, updates?.conversationId, busy, conversationReads]);

  const protectedChatIds = new Set([...taskConversationIds, ...chatRuns.runs.filter(chatRunActive).map(run => run.conversationId), ...(activeConversationId ? [activeConversationId] : [])]);
  const chatGroups = groupManagerChats(ordinaryConversations, protectedChatIds, historyNow);
  const archivedChats = [...new Map([...chatGroups.archived, ...archivedConversations].map(chat => [chat.id, chat])).values()]
    .filter(chat => chat.kind !== "proactive" && !routineConversationIds.has(chat.id))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  async function loadArchive() {
    const version = ++archiveVersion.current;
    setArchiveLoading(true); setArchiveError(false);
    try {
      const rows = await conversationReads.list(t("errorLoadLists"), true);
      if (version === archiveVersion.current) setArchivedConversations(rows);
    } catch { if (version === archiveVersion.current) setArchiveError(true); }
    finally { if (version === archiveVersion.current) setArchiveLoading(false); }
  }
  async function restoreChat(id: string) {
    const selection = ++selectionVersion.current;
    const owner = archiveOwner.current;
    try {
      await conversationReads.patch(id, { archived: false }, t("errorUpdateConversation"));
      if (owner !== archiveOwner.current) return;
      setArchivedConversations(current => current.filter(chat => chat.id !== id));
      await loadLists();
      if (selection !== selectionVersion.current) return;
      setRailOpen(false);
      await selectConversation(id);
    } catch { if (owner === archiveOwner.current && selection === selectionVersion.current) setStatus(t("errorUpdateConversation")); }
  }
  const selectConversationFromRail = (id: string) => { setRailOpen(false); void selectConversation(id); };
  const startNewChatFromRail = () => { setRailOpen(false); void startNewChat(); };

  const renderChat = (conversation: ManagerConversation) => (
          <div className="manager-conversation-item-wrap" key={conversation.id}>
            <button
              className={pane.kind === "chat" && pane.id === conversation.id ? "manager-conversation-item active" : "manager-conversation-item"}
              onClick={() => selectConversationFromRail(conversation.id)}
              onContextMenu={(event) => { event.preventDefault(); setMenuId(conversation.id); }}
              type="button"
            >
              {conversation.pinnedAt ? <Pin size={13} aria-label={t("pinned")} /> : null}
              <span>{conversation.title}</span>{(chatRuns.active(conversation.id) || taskConversationIds.includes(conversation.id))?<span role="status" aria-label={t("backgroundRunning")}> ···</span>:null}
            </button>
            <button aria-label={t("chatActionsFor", { title: conversation.title })} className="manager-conversation-actions" onClick={() => setMenuId(menuId === conversation.id ? undefined : conversation.id)} type="button">
              <MoreHorizontal size={16} aria-hidden />
            </button>
            {menuId === conversation.id ? (
              <div className="manager-conversation-menu" role="menu">
                <button onClick={() => void patchConversation(conversation.id, { pinned: !conversation.pinnedAt })} role="menuitem" type="button">
                  {conversation.pinnedAt ? <PinOff size={14} /> : <Pin size={14} />}{conversation.pinnedAt ? t("unpin") : t("pin")}
                </button>
                <button onClick={() => void renameConversation(conversation)} role="menuitem" type="button">{t("rename")}</button>
                <button onClick={() => void patchConversation(conversation.id, { archived: true })} role="menuitem" type="button"><Archive size={14} />{t("archive")}</button>
                <button className="danger" onClick={() => void deleteConversation(conversation)} role="menuitem" type="button"><Trash2 size={14} />{t("delete")}</button>
              </div>
            ) : null}
          </div>
  );

  const railContent = (
    <>
      <button className="manager-new-chat" onClick={startNewChatFromRail} type="button">
        <Plus size={16} aria-hidden /> {t("newChat")}
      </button>
      <p className="manager-rail-heading">{t("chatsHeading")}</p>
      <div className="manager-conversation-list">
        {ordinaryConversations.length === 0 ? <p className="manager-rail-empty">{t("conversationsEmpty")}</p> : null}
        {chatGroups.visible.map(renderChat)}
        {chatGroups.older.length ? <details className="manager-chat-history"><summary>{t("olderChats", { count: chatGroups.older.length })}</summary>{chatGroups.older.map(renderChat)}</details> : null}
        <details className="manager-chat-history" onToggle={event => { if (event.currentTarget.open) void loadArchive(); }}>
          <summary>{t("archivedChats")}</summary>
          <p className="manager-rail-empty">{t("archivePolicy")}</p>
          {archiveLoading ? <p role="status">{t("archiveLoading")}</p> : null}
          {archiveError ? <button type="button" onClick={() => void loadArchive()}>{t("archiveRetry")}</button> : null}
          {!archiveLoading && !archiveError && !archivedChats.length ? <p className="manager-rail-empty">{t("archiveEmpty")}</p> : null}
          {archivedChats.map(chat => <button className="manager-conversation-item" key={chat.id} type="button" onClick={() => void restoreChat(chat.id)} aria-label={t("restoreChat", { title: chat.title })}><Archive size={13} aria-hidden /><span>{chat.title}</span></button>)}
        </details>
      </div>

    </>
  );

  const railToggle = (
    <button aria-label={t("openChatsAndRoutines")} ref={railToggleRef} className="om-icon-button manager-rail-toggle" aria-expanded={railDesktop ? !railCollapsed : railOpen} onClick={() => { if (railDesktop) changeRail(false); else setRailOpen(true); }} type="button">
      <PanelLeft size={19} aria-hidden />
    </button>
  );

  const taskView = searchParams.get("tab") === "tasks";
  const recurring = searchParams.get("kind") === "recurring";
  const linkedRun = recurringPublication(searchParams.get("task"), searchParams.get("run"));
  const runFocus = searchParams.get("focus");
  const l = (en: string, zh: string, ja: string) => localizedCopy(interfaceLocale, en, zh, ja);
  const chatUrl = "/manager";
  const tasksUrl = "/manager?tab=tasks";
  function tabLink(href: string, label: string, selected: boolean) {
    return <a href={href} aria-current={selected ? "page" : undefined} onClick={event => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      navigateClient(href);
    }}>{label}</a>;
  }
  return (
    <div className="manager-tab-workspace">
      <WorkspacePageHeader className="manager-page-header" eyebrow={manager.assistantName}
        title={l("Your AI assistant", "你的 AI 助手", "あなたのAIアシスタント")}
        tabs={<nav className="manager-view-tabs" aria-label={manager.assistantName}>
          {tabLink(chatUrl, l("Chat", "聊天", "チャット"), !taskView)}
          {tabLink(tasksUrl, l("Tasks", "任务", "タスク"), taskView)}
        </nav>} />
      {notice}
      {taskView && <section className="manager-tasks-page">
        <nav className="manager-view-tabs" aria-label={l("Task type", "任务类型", "タスクの種類")}>
          {tabLink(tasksUrl, l("One-time", "一次性", "単発"), !recurring)}
          {tabLink(tasksUrl + "&kind=recurring", l("Recurring", "定期", "定期"), recurring)}
        </nav>
        {recurring && (linkedRun ? <LinkedRecurringRun key={linkedRun.taskId + linkedRun.runId} target={linkedRun} managerName={manager.assistantName}
          focus={runFocus === "reply" || runFocus === "drafts" ? runFocus : undefined} /> : <RecurringTasksPanel managerName={manager.assistantName} />)}
      </section>}
      <div hidden={!taskView || recurring} className="manager-one-time-page">
        <AgentTaskPanel active={active} userId={manager.userId} onActiveConversations={setTaskConversationIds}
          onSelectConversation={id => { navigateClient(chatUrl); void selectConversation(id); }}
          onChanged={id => { void loadLists(); if (id === activeConversationId) void selectConversation(id); }} />
      </div>
      {!taskView && <div className="manager-conversations-layout" data-rail-collapsed={railCollapsed}>
      <aside className="manager-conversation-rail" aria-label={t("chatsAndRoutines")}>
        <button type="button" ref={railCollapseRef} className="om-icon-button manager-rail-collapse" aria-label={t("closeChatsAndRoutines")} onClick={() => changeRail(true)}><PanelLeft size={16} aria-hidden /></button>
        {railContent}
      </aside>
      {railOpen ? (
        <>
          <div aria-hidden="true" className="om-drawer-overlay" data-open="true" onClick={() => setRailOpen(false)} />
          <aside aria-label={t("chatsAndRoutines")} aria-modal="true" className="om-drawer manager-rail-drawer" data-open="true" role="dialog">
            <div className="om-drawer-header">
              <strong>{t("chatsAndRoutines")}</strong>
              <button aria-label={t("closeChatsAndRoutines")} className="om-icon-button" onClick={() => setRailOpen(false)} type="button">
                <X size={20} aria-hidden />
              </button>
            </div>
            <div className="manager-rail-drawer-body">
              {railContent}
            </div>
          </aside>
        </>
      ) : null}
      <main className="manager-conversation-main" data-updates={isUpdates || undefined}>
          <ChatSurface ownerId={manager.userId} key={chatSurfaceKey}
            modernChat={!isUpdates}
            welcome={!isUpdates && (pane.kind === "new-chat" || !activeConversationId)}
            assistantName={manager.assistantName}
            busy={busy}
            conversationTitle={isUpdates ? t("updates.title") : selectedConversation?.title}
            messagePrefix={isUpdates ? message => <>
              {dateHeadings.has(message.id) && <h2 className="updates-date-heading"><time dateTime={localDateKey(message.createdAt)}>
                {dateHeadingFormat.format(new Date(message.createdAt!))}
              </time></h2>}
              {message.id === firstUnreadId && <div className="updates-new-divider" role="separator" aria-label={t("updates.newUpdates")}><span>{t("updates.newUpdates")}</span></div>}
            </> : undefined}
            composerAccessory={<>{chatRuns.refreshFailed && currentRun && chatRunActive(currentRun) ? <p role="status">{t("backgroundRefreshFailed")}</p> : null}{requestNotice}{isUpdates && !updates.available ? <p className="updates-connection-guidance">{t("updates.connect")}</p> : null}{isUpdates ? updatesNotice : null}{replyPreview}</>}
            onReplyMessage={selectReply}
            composerFocusKey={composerFocusKey}
            renderMessage={message => { const group = securityByAnchor.get(message.id); return !group ? <></> : group.length > 1 && group[0].updateFinding ? <div className="connected-update-group">{group.map(item => <div key={item.id}>{renderUpdatesHighlight(item)}</div>)}</div> : group.length > 1 ? <UpdatesSecurityDigest messages={group} renderItem={renderUpdatesHighlight} /> : renderUpdatesHighlight(message); }}
            continuousChatSession={pane.kind === "chat" && !pane.id ? manager.workspace.sessions.find((session) => session.kind === "continuous_chat") : undefined}
            headerLeading={railToggle}
            inPageHeader
            input={input}
            memoryEntries={manager.workspace.canonicalMemoryEntries ?? []}
            autoScrollToLatest={!isUpdates}
            messages={isUpdates ? updatesMessages : messages}
            onboardingChecklistCollapsed={manager.checklistCollapsed}
            onboardingTodos={manager.effectiveOnboardingTodos}
            showSetupGuideButtonGlow={manager.showSetupGuideGlow}
            activity={activity}
            onAsk={ask}
            onChecklistCollapse={manager.handleChecklistCollapse}
            onChecklistItemClick={manager.handleChecklistItemClick}
            onChecklistReopen={manager.handleChecklistReopen}
            onShowConnections={manager.showConnectionStep}
            onInput={value => { draftByPane.current.set(draftKey, value); storeManagerDraft(draftKey, value); setInput(value); }}
            onInlineMessageAction={manager.handleInlineMessageAction}
            onInlineMemoryAction={manager.handleInlineMemoryAction}
            onInlineProposalAction={manager.handleInlineProposalAction}
            onRotateChatSession={pane.kind === "chat" && !pane.id ? manager.rotateChatSession : undefined}
          />
      </main>
      {active && renaming && (
        <ConfirmDialog open title={t("renamePrompt")} onClose={() => { if (!renameBusy) setRenaming(undefined); }}
          actions={<>
            <button type="button" className="om-button" disabled={renameBusy} onClick={() => setRenaming(undefined)}>{common("cancel")}</button>
            <button type="submit" form="rename-chat" className="om-button om-button-primary" disabled={renameBusy || !renameTitle.trim()}>{common("save")}</button>
          </>}>
          <form id="rename-chat" onSubmit={event => { event.preventDefault(); void saveRename(); }}>
            <input aria-label={t("renamePrompt")} className="om-input" value={renameTitle} disabled={renameBusy}
              onChange={event => setRenameTitle(event.target.value)} />
            {renameError && <p role="alert">{renameError}</p>}
          </form>
        </ConfirmDialog>
      )}
      {active && updateDetail && updates?.conversationId && (
        <TodayDetailWindow title={t("updates.title")} wide
          closeLabel={localizedCopy(interfaceLocale, "Close", "关闭", "閉じる")}
          onClose={() => setUpdateDetail(undefined)}>
          <UpdateItemDetail key={updateDetail.message.id} message={updateDetail.message} conversationId={updates.conversationId}
            onClose={() => setUpdateDetail(undefined)} initialSourceId={updateDetail.sourceId} dismissed={updates.dismissedEventIds.includes(updateDetail.message.proactive?.eventId ?? "")} />
        </TodayDetailWindow>
      )}
    </div>}
    </div>
  );
}
function storedManagerDraft(key: string) { try { return sessionStorage.getItem(`om-manager-draft:${key}`) ?? ""; } catch { return ""; } }
function storeManagerDraft(key: string, value: string) {
  // Only owner-specific persisted conversation IDs are stored.
  if (!key.split(":")[1]) return;
  try { if (value) sessionStorage.setItem(`om-manager-draft:${key}`, value); else sessionStorage.removeItem(`om-manager-draft:${key}`); } catch { /* Keep the in-memory draft when browser storage is unavailable. */ }
}
