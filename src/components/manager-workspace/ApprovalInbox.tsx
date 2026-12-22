"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { knowledgeReviewRevisions } from "@/lib/memory-reconciliation";
import type { ProposalEdit } from "./TodayEventProposal";
import { startBackoffPolling } from "@/lib/visible-polling";
import { notifyContextualReviewChanged, contextualReviewChangedEvent } from "@/lib/contextual-review-events";
import { decideProposal, listedCalendarSiblings, rejectAllChanges } from "../today/proposal-decisions";
import { DismissibleDialog } from "@/components/primitives/DismissibleDialog";
import { SnoozePicker } from "@/components/primitives/SnoozePicker";
import { snoozeChoiceTime, type SnoozeChoice } from "@/lib/snooze";
import { useProductTransport } from "@/lib/product-transport/context";
import { RelationshipReviewSheet } from "./RelationshipReviewSheet";
import { useEffectEvent, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ContactProposalFields, ContactReconciliationLabel } from "./ContactProposalFields";
import { contactChangeForDisplay, contactProposalPresentation } from "@/lib/contact-reconciliation";
import { ContactName } from "@/components/relationships/ContactName";
import { useLocale, useTranslations } from "next-intl";
import { localizedCopy } from "@/lib/preferences";
import { useQueuedDraftSend } from "@/components/email/use-queued-draft-send";
import { usePathname, useSearchParams } from "next/navigation";
import { useClientPathname, useClientSearchParams } from "@/lib/client-navigation";
import { reviewHref, mutationDestination, projectReviewPacket, type ReviewDestination } from "@/lib/contextual-review";
import { ArrowLeft, CheckCheck, ChevronRight, RefreshCw, Search, X } from "lucide-react";
import { readClientResource, writeClientResource } from "@/lib/client-resource-cache";
import type { ApprovalDetail } from "@/lib/api/approvals";
import { APPROVALS_REQUEST_FAILED } from "@/lib/api/approvals";
import { useManagerWorkspace } from "./ManagerWorkspaceProvider";
import { EmailSourcePreviewSheet } from "./EmailSourcePreviewSheet";
import { ProposalReviewSheet } from "./ProposalReviewSheet";
import type { ReviewPacketSummary } from "./route-surfaces";
import { approvalItemKey, approvalUrgency, type ApprovalItem, type ApprovalList, type ApprovalView } from "@/lib/approval-inbox";
type Detail = ApprovalDetail;
const types: Array<[id: string, en: string, zh: string, ja: string]> = [
  ["", "All types", "所有类型", "すべての種類"],
  ["email_reply", "Replies", "回复", "返信"],
  ["create_calendar_item", "New calendar events", "新日历活动", "新しい予定"],
  ["update_calendar_item", "Calendar updates", "日历更新", "予定の更新"],
  ["create_plan", "Projects", "项目", "プロジェクト"],
  ["create_contact", "People", "联系人", "連絡先"],
  ["create_note", "Notes", "笔记", "メモ"],
  ["knowledge", "Knowledge", "知识", "ナレッジ"],
];
export function ApprovalInbox({ duplicateHint, destination, today = false, reviewOnly = false, initialView = "suggested", followLinks = true, onCountChange, panelOpen, proposalId, onDismiss }: {
  proposalId?: string;
  duplicateHint?: string;
  onDismiss?: () => void;
  destination: ReviewDestination;
  today?: boolean;
  reviewOnly?: boolean;
  initialView?: ApprovalView;
  followLinks?: boolean;
  onCountChange?: (count: number) => void;
  panelOpen?: boolean;
}) {
  const { mailDrafts } = useProductTransport();
  const queuedSend = useQueuedDraftSend();
  const tSend = useTranslations("emailSend");
  const { approvalsApi } = useProductTransport();
  const { workspaceOps } = useProductTransport();
  const { proposals } = useProductTransport();
  const locale = useLocale();
  const zh = locale.startsWith("zh"), ja = locale.startsWith("ja");
  const urgencyLabel = (urgency: string) => urgency === "Overdue" ? lc("Overdue", "已逾期", "期限切れ")
    : urgency === "Due soon" ? lc("Due soon", "即将到期", "期限間近")
    : urgency === "High priority" ? lc("High priority", "高优先级", "優先度: 高")
    : urgency;
  const lc = useCallback((en: string, zhText: string, jaText: string) => localizedCopy(locale, en, zhText, jaText), [locale]);
  const pathname = useClientPathname(usePathname());
  const params = useClientSearchParams(useSearchParams());
  const labels = {suggested: (locale === "ja" ? "提案" : zh ? "建议" : "Suggested"), later: (locale === "ja" ? "後で" : zh ? "稍后" : "Later"), history: (locale === "ja" ? "履歴" : zh ? "历史" : "History")};
  const manager = useManagerWorkspace();
  const [expanded,setExpanded]=useState(false);
  const [view, setView] = useState<ApprovalView>(initialView);
  const [search, setSearch] = useState("");
  const [type, setType] = useState("");
  const [cursor, setCursor] = useState("0");
  function cachedApprovals() {
    if (reviewOnly || proposalId) return null;
    const cached = readClientResource<{ query: string; data: ApprovalList }>(
      manager.userId,
      `contextual-review:${destination}`,
    );
    return cached?.query === new URLSearchParams({ view, search, type, cursor, destination }).toString() ? cached.data : null;
  }
  const [data, setData] = useState<ApprovalList | null>(cachedApprovals);
  useEffect(() => {
    if (data) onCountChange?.(data.counts.suggested ?? 0);
  }, [data, onCountChange]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const embedded = panelOpen !== undefined;
  const [sourceEmailId, setSourceEmailId] = useState<string | null>(null);
  const closeSourceEmail = useCallback(() => setSourceEmailId(null), []);
  const listOrigin = useRef<HTMLElement | null>(null);
  const emailOrigin = useRef<HTMLElement | null>(null);
  const panelBack = useRef<HTMLButtonElement>(null);
  const panelPages = useRef<HTMLDivElement>(null);
  const listScroll = useRef(0);
  const reviewScroll = useRef(0);
  const previousPage = useRef("list");
  const openSourceEmail = (emailId: string) => {
    if (embedded) {
      emailOrigin.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      reviewScroll.current = panelPages.current?.querySelector('[data-page="review"]')?.scrollTop ?? 0;
    }
    setSourceEmailId(emailId);
  };
  const [opened, setOpened] = useState<ApprovalItem | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const panelPage = sourceEmailId ? "email" : opened ? "review" : "list";
  useLayoutEffect(() => {
    if (!embedded || !panelOpen) return;
    const previous = previousPage.current;
    if (previous === panelPage) return;
    previousPage.current = panelPage;
    const page = panelPages.current?.querySelector<HTMLElement>(`[data-page="${panelPage}"]`);
    if (page) page.scrollTop = panelPage === "list" ? listScroll.current :
      panelPage === "review" && previous === "email" ? reviewScroll.current : 0;
    const target = panelPage === "list" ? listOrigin.current :
      panelPage === "review" && previous === "email" ? emailOrigin.current : panelBack.current;
    (target?.isConnected ? target : panelBack.current ?? page)?.focus({ preventScroll: true });
  }, [embedded, panelOpen, panelPage]);
  const [contactEditingIds,setContactEditingIds]=useState<string[]>([]);
  const contactEditing=contactEditingIds.length>0;
  const [busy, setBusy] = useState(false);
  const [suppressing, setSuppressing] = useState(false);
  const proposalActionInFlight = useRef(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  const [feedback, setFeedback] = useState("");
  const [customTime, setCustomTime] = useState("");
  const [snooze, setSnooze] = useState<SnoozeChoice>("tomorrow");
  const sequence = useRef(0);
  const detailSequence = useRef(0);
  const openProposalId = useRef<string | undefined>(undefined);
  useLayoutEffect(() => { openProposalId.current = detail?.proposal?.id; });
  const contactMutation = destination === "relationships" && detail?.proposal?.mutations.length === 1
    ? detail.proposal.mutations[0]
    : undefined;
  const focusedContact = contactMutation?.kind === "create_contact" && contactMutation.contact?.entityType !== "organization"
    ? contactMutation
    : contactMutation?.kind === "update_contact" &&
      manager.workspace.contacts?.find(contact => contact.id === contactMutation.contactId)?.entityType !== "organization"
      ? contactMutation
      : undefined;
  const contactCandidate = focusedContact?.contact;
  const contactClassification = focusedContact?.kind === "create_contact"
    ? contactProposalPresentation({...contactCandidate, label: contactCandidate?.label ?? ""}, manager.workspace.contacts ?? [], focusedContact.contactReconciliation)?.classification
    : focusedContact?.contactReconciliation?.classification;
  const close = useCallback(() => {
    detailSequence.current++;
    openProposalId.current = undefined;
    setContactEditingIds([]);
    setSourceEmailId(null);
    setOpened(null);
    setDetail(null);
    setFeedback("");
    onDismiss?.();
  }, [onDismiss, setContactEditingIds, setFeedback]);
  const dismissPanel = useEffectEvent(() => {
    detailSequence.current++;
    openProposalId.current = undefined;
    onDismiss?.();
  });
  const panelClosed = embedded && !panelOpen;
  const away = pathname !== (destination === "work" ? "/proposals" : "/" + destination);
  const leftPanel = useInputsChanged(panelClosed);
  const changedRoute = useInputsChanged(manager.userId, destination, followLinks, embedded, proposalId, approvalsApi);
  const leftDestination = useInputsChanged(away, params);
  if ((leftPanel && panelClosed) || (followLinks && !proposalId && (changedRoute || (leftDestination && away)))) {
    setContactEditingIds([]);
    setSourceEmailId(null);
    setOpened(null);
    setDetail(null);
    setFeedback("");
  }
  useEffect(() => {
    if (embedded && !panelOpen) {
      previousPage.current = "list";
      dismissPanel();
    }
  }, [embedded, panelOpen]);
  function saveContactProposal(proposal: ReviewPacketSummary) {
    if (openProposalId.current !== proposal.id) return;
    if (["approved", "superseded"].includes(proposal.status)) {
      close();
      setNotice((ja ? "連絡先を更新しました。" : zh ? "联系人已更新。" : "Relationship updated."));
      void load();
      return;
    }
    setDetail(current => current?.proposal?.id === proposal.id
      ? {...current, proposal: proposalId ? proposal : projectReviewPacket(proposal, destination)}
      : current);
    setOpened(current => current ? {...current, updated_at: proposal.updatedAt} : current);
  }
  const load = useCallback(async () => {
    if (reviewOnly || proposalId) return;
    const seq = ++sequence.current;
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ view, search, type, cursor, destination });
      const next = await approvalsApi.listApprovals({ view, search, type, cursor, destination });
      if (sequence.current !== seq) return;
      if (!next.counts || !Array.isArray(next.items)) throw new Error(localizedCopy(locale, "Could not load suggestions. Please retry.", "无法加载建议，请重试。", "提案を読み込めませんでした。もう一度お試しください。"));
      if (Number(cursor) > 0 && Number(cursor) >= next.total) {
        setCursor(String(Math.max(0, Math.floor((next.total - 1) / 30) * 30)));
        return;
      }
      setData(next);
      writeClientResource(manager.userId, `contextual-review:${destination}`, {
        query: params.toString(),
        data: next,
      });
      window.dispatchEvent(
        new CustomEvent("approval-count", {
          detail: { userId: manager.userId, count: next.counts.attention },
        }),
      );
    } catch (e) {
      if (sequence.current === seq) setError((e as Error).message);
    } finally {
      if (sequence.current === seq) setLoading(false);
    }
  }, [view, search, type, cursor, manager.userId, destination, reviewOnly, proposalId, approvalsApi, locale]);
  if (useInputsChanged(manager.userId, view, search, type, cursor, destination, reviewOnly, proposalId)) { setData(cachedApprovals()); }
  useEffect(() => {
    if (reviewOnly || proposalId) return;
    const timer = setTimeout(() => void load(), 200);
    return () => {
      clearTimeout(timer);
      // Invalidate outstanding requests after a filter change or unmount.
      sequence.current += 1;
    };
  }, [load, manager.userId, view, search, type, cursor, destination, reviewOnly, proposalId]);
  useEffect(() => {
    const refresh = () => void load();
    window.addEventListener("focus", refresh);
    const stopPolling = startBackoffPolling(60000, refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      stopPolling();
    };
  }, [load]);
  if (changedRoute && followLinks && !proposalId) setNotice("");
  useEffect(() => {
    if (!followLinks || proposalId) return;
    dismissPanel();
    const params = new URLSearchParams(window.location.search);
    const id = params.get("proposal") ?? params.get("reply");
    if (!id) return;
    let active = true;
    const seq = detailSequence.current;
    void approvalsApi.getApprovalDetail(
      params.has("reply") ? "email_reply" : "proposal",
      id,
    )
      .then((next) => {
        if (active && (!embedded || detailSequence.current === seq) && next.item) {
          setOpened(next.item);
          setDetail(next.proposal ? {...next, proposal: projectReviewPacket(next.proposal, destination)} : next);
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [manager.userId, destination, followLinks, embedded, proposalId, approvalsApi]);
  // Today owns the window. Load just its selected packet, without a queue or URL transition.
  if (useInputsChanged(proposalId, manager.userId, approvalsApi, lc)) {
    if (proposalId) { setOpened(null); setDetail(null); setError(""); }
  }
  useEffect(() => {
    if (!proposalId) return;
    const seq = ++detailSequence.current;
    let live = true;
    void approvalsApi.getApprovalDetail("proposal", proposalId).then(next => {
      if (!live || detailSequence.current !== seq) return;
      if (!next.item || !next.proposal) throw new Error(lc("Could not load this proposal. Please retry.", "无法加载这条提案，请重试。", "この提案を読み込めませんでした。もう一度お試しください。"));
      setOpened(next.item);
      setDetail(next);
    }).catch(error => { if (live) setError(error.message); });
    return () => { live = false; };
  }, [proposalId, manager.userId, approvalsApi, lc]);
  async function refreshProposal(id = detail?.proposal?.id) {
    if (!id || !opened || proposalActionInFlight.current) return;
    proposalActionInFlight.current = true;
    const seq = ++detailSequence.current;
    setBusy(true);
    setError("");
    try {
      const next = await approvalsApi.getApprovalDetail("proposal", id);
      if (detailSequence.current !== seq) return;
      if (!next.item || !next.proposal) throw new Error(lc("Could not load this proposal. Please retry.", "无法加载这条提案，请重试。", "この提案を読み込めませんでした。もう一度お試しください。"));
      setDetail({...next, proposal: proposalId ? next.proposal : projectReviewPacket(next.proposal, destination)});
      setOpened({...next.item, view: opened.view});
    } catch (error) {
      if (detailSequence.current === seq) {
        setError((error as Error).message);
        throw error;
      }
    } finally {
      proposalActionInFlight.current = false;
      setBusy(false);
    }
  }
  async function open(item: ApprovalItem) {
    if (embedded && !opened) {
      listOrigin.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      listScroll.current = panelPages.current?.querySelector('[data-page="list"]')?.scrollTop ?? 0;
    }
    const seq = ++detailSequence.current;
    openProposalId.current = undefined;
    setOpened(item);
    setDetail(null);
    setError("");
    setFeedback("");
    try {
      const next = await approvalsApi.getApprovalDetail(item.kind, item.id);
      if (detailSequence.current === seq) {
        setDetail(next.proposal ? {...next, proposal: projectReviewPacket(next.proposal, destination)} : next);
        if (next.item) setOpened({...next.item,view:item.view,queue_updated_at:item.queue_updated_at});
      }
    } catch (e) {
      if (detailSequence.current === seq) setError((e as Error).message);
    }
  }
  useEffect(() => {
    const changed = () => void load(); window.addEventListener(contextualReviewChangedEvent, changed);
    return () => window.removeEventListener(contextualReviewChangedEvent, changed);
  }, [load]);
  useEffect(() => {
    if (!followLinks || proposalId) return;
    const destinationPath = destination === "work" ? "/proposals" : `/${destination}`;
    if (pathname !== destinationPath) {dismissPanel();return;}
    const id = params.get("review"); if (!id) return;
    const seq = detailSequence.current;
    let live = true; const kind = params.get("reviewKind") === "email_reply" ? "email_reply" : "proposal";
    void approvalsApi.getApprovalDetail(kind, id).then(next => { if (!live || (embedded && detailSequence.current !== seq) || !next.item) return;
      const history=params.get("reviewView")==="history";
      if(next.proposal && !projectReviewPacket(next.proposal, destination).mutations.length && destination !== "knowledge" && !history && ["pending","partially_approved"].includes(next.proposal.status)) return;
      if(history)setView("history");
      setOpened({...next.item,view:history?"history":next.item.view}); setDetail(next.proposal ? {...next, proposal:projectReviewPacket(next.proposal,destination)} : next);
    }).catch(e=>{if(live)setError(e.message);}); return()=>{live=false;};
  }, [params, destination, pathname, followLinks, embedded, manager.userId, proposalId, approvalsApi]);
  useEffect(() => {
    if (!opened || opened.kind !== "proposal" || detail?.proposal?.id !== opened.id) return;
    let active = true;
    const refresh = async () => {
      if (proposalActionInFlight.current) return;
      const seq = ++detailSequence.current;
      try {
        const next = await approvalsApi.getApprovalDetail("proposal", opened.id);
        if (!active || detailSequence.current !== seq || proposalActionInFlight.current || !next.proposal) return;
        setDetail(current => current?.proposal ? {
          ...current,
          proposal: { ...current.proposal, proposalDependencies: next.proposal!.proposalDependencies },
        } : current);
      } catch {
        // Keep the review visible; the next deliberate action still validates its revision.
      }
    };
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", refresh);
    window.addEventListener(contextualReviewChangedEvent, refresh);
    return () => {
      active = false;
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", refresh);
      window.removeEventListener(contextualReviewChangedEvent, refresh);
    };
  }, [opened, detail?.proposal?.id, approvalsApi]);
  async function batch(
    action: "dismiss" | "snooze",
    items: ApprovalItem[] = [],
  ) {
    if (!items.length) return;
    const until = snoozeChoiceTime(snooze, customTime);
    if (action === "snooze" && !until) {
      setError(lc("Choose a future time.", "请选择一个将来的时间。", "未来の日時を選んでください。"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await approvalsApi.runApprovalBatch({
        action,
        destination,
        until,
        items: items.map((i) => ({
          kind: i.kind,
          id: i.id,
          updatedAt: i.updated_at,
          queueUpdatedAt: i.queue_updated_at,
        })),
      });
      const changed = result.outcomes.filter(
        (o) => !["dismissed", "snoozed"].includes(o.outcome),
      ).length;
      setNotice(
        action === "dismiss"
          ? lc(`${result.outcomes.length - changed} dismissed.`, `已忽略 ${result.outcomes.length - changed} 条。`, `${result.outcomes.length - changed} 件を非表示にしました。`)
            + (changed ? lc(` ${changed} could not be changed; refresh and review them again.`, `${changed} 条无法更改，请刷新后重新查看。`, `${changed} 件は変更できませんでした。更新してもう一度確認してください。`) : "")
          : lc(`${result.outcomes.length - changed} moved to Later.`, `已将 ${result.outcomes.length - changed} 条移到稍后。`, `${result.outcomes.length - changed} 件を後でに移動しました。`)
            + (changed ? lc(` ${changed} could not be changed; refresh and review them again.`, `${changed} 条无法更改，请刷新后重新查看。`, `${changed} 件は変更できませんでした。更新してもう一度確認してください。`) : ""),
      );
        close();
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function proposalAction(
    action: string,
    selectedMutationIds?: string[],
    item?: ProposalEdit,
    extra?: object,
  ) {
    if (!detail?.proposal || !opened || busy || proposalActionInFlight.current) return;
    if (action === "reject" && detail.proposal.mutations.length) {
      action = "reject_selected";
      selectedMutationIds = detail.proposal.selectedMutationIds;
      if(!selectedMutationIds.length){setError(ja?"無視する提案を選択してください。":zh?"请选择要忽略的建议。":"Select suggestions to dismiss.");return;}
    }
    proposalActionInFlight.current = true;
    setBusy(true);
    setSuppressing(action === "suppress_similar");
    setError("");
    try {
      if (["suppress_similar", "merge", "supersede"].includes(action)) {
        const full = await approvalsApi.getApprovalDetail("proposal", opened.id);
        if (full.proposal && (
          full.proposal.mutations.length !== detail.proposal.mutations.length ||
          (!proposalId && destination !== "knowledge" && full.proposal.knowledgeSuggestions?.some(k => k.status === "suggested"))
        )) {
          setError((ja ? "提案全体を変更する前に、関連する提案を個別に確認してください。" : zh ? "请分别审核相关建议。" : "Review the related suggestions separately before changing the whole proposal."));
          return;
        }
      }
      // A rejected calendar Proposal takes the other listed Proposals for the same event with it, as Today's dismiss does.
      const siblings = action === "reject_selected"
        ? await listedCalendarSiblings(detail.proposal, data?.items ?? [], async id => (await approvalsApi.getApprovalDetail("proposal", id)).proposal)
        : [];
      await decideProposal(proposals, {
        action,
        target: { id: opened.id, updatedAt: detail.proposal.updatedAt },
        selectedMutationIds: selectedMutationIds ?? detail.proposal.selectedMutationIds,
        fields: { ...item, ...extra },
        mutationOnly: detail.proposal.mutations.length > 0,
        ...(action === "approve_selected" && !detail.proposal.mutations.length
          ? { expectedKnowledgeRevisions: knowledgeReviewRevisions(detail.proposal.knowledgeSuggestions) }
          : {}),
        ...(proposalId ? {} : { destination }),
      }, {
        onDecided: ([result]) => {
          if (action === "update_item") setEditingId(null);
          if (["pending", "partially_approved"].includes(result.proposal.status))
            setDetail({ ...detail, proposal: (proposalId ? result.proposal : projectReviewPacket(result.proposal, destination)) });
          else close();
          setOpened((current) =>
            current
              ? {
                  ...current,
                  updated_at: result.proposal.updatedAt,
                  status: result.proposal.status,
                }
              : null,
          );
          setNotice(
            result.calendarSync?.some((s) => s.status === "failed")
              ? lc("Approved in Albarque; calendar sync needs attention.", "已在 Albarque 中批准；日历同步需要处理。", "Albarque で承認しました。カレンダーの同期を確認してください。")
              : action === "approve_selected"
                ? lc("Approved.", "已批准。", "承認しました。")
                : action === "suppress_similar"
                  ? ((ja ? "無視しました。変更のない同じ情報源からの重複は表示されません。" : zh ? "已忽略。将阻止同一未变更来源的重复建议。" : "Dismissed. Repeats from the same unchanged source will be prevented."))
                  : lc("Request updated.", "请求已更新。", "リクエストを更新しました。"),
          );
          if (action === "suppress_similar") {
            // The save is complete: retire the row now and reconcile once in the background.
            sequence.current++;
            setData(current => current ? {
              ...current,
              items: current.items.filter(item => !(item.kind === "proposal" && item.id === opened.id)),
              total: Math.max(0, current.total - 1),
            } : current);
          }
        },
        todayOwner: manager.userId,
        // Suppression changes only the review queue, so no full workspace fetch is needed.
        refreshWorkspace: action === "suppress_similar" ? undefined : async () => {
          const {workspace} = await workspaceOps.workspace.get<typeof manager.workspace>();
          if (workspace) manager.updateWorkspaceState(() => workspace);
        },
        // This component also listens to the event; an explicit load would duplicate it.
        notifyReview: true,
      }, siblings.map(sibling => ({ ...rejectAllChanges(sibling), ...(proposalId ? {} : { destination }) })));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      proposalActionInFlight.current = false;
      setSuppressing(false);
      setBusy(false);
    }
  }
  async function reviseProposal(text: string) {
    if (!detail?.proposal || !opened) return;
    const full = await approvalsApi.getApprovalDetail("proposal",opened.id);
    if(full.proposal && (full.proposal.mutations.length !== detail.proposal.mutations.length || (full.proposal.knowledgeSuggestions?.length??0)!==(detail.proposal.knowledgeSuggestions?.length??0))) {setError(lc("Review related suggestions separately before revising this proposal.", "修改这条提案前，请先分别审核相关建议。", "この提案を修正する前に、関連する提案を個別に確認してください。"));return;}
    setBusy(true);
    setError("");
    try {
      const revisionTurnId = `approval-revise-${opened.id}-${crypto.randomUUID()}`;
      const result = await approvalsApi.reviseApproval({
        userMessage: `Revise approval ${opened.id}: ${detail.proposal.title}. Requested changes: ${text}. Create a replacement proposal; do not execute it.`,
        clientTurnId: revisionTurnId,
        clientTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        workspaceSnapshot: manager.workspace,
      });
      const replacement = result.workspace?.proposalBatches?.find(
        (proposal) =>
          proposal.id !== opened.id &&
          proposal.sourceId === revisionTurnId &&
          proposal.status === "pending",
      );
      if (!replacement) {
        const current = await approvalsApi.getApprovalDetail("proposal", opened.id);
        if (
          current.proposal?.updatedAt !== detail.proposal.updatedAt &&
          current.proposal?.proposalSources?.some(
            (source) => source.sourceId === revisionTurnId,
          )
        ) {
          setDetail(current);
          if (current.item) setOpened(current.item);
          if (result.workspace)
            manager.updateWorkspaceState(() => result.workspace!);
          setNotice(
            lc("Proposal revised. Review the updated decision before approving.", "提案已修改。请先查看更新后的内容再批准。", "提案を修正しました。承認する前に更新内容を確認してください。"),
          );
          await load();
          return;
        }
        throw new Error(
          lc("No replacement proposal was created. The original remains pending.", "没有生成替代提案，原提案仍待处理。", "代わりの提案は作成されませんでした。元の提案は保留のままです。"),
        );
      }
      // Other views refresh when told; this component listens too, so it does not load again itself.
      // A superseded Proposal records no outcome in Today.
      await decideProposal(proposals, { action: "supersede", target: { id: opened.id, updatedAt: detail.proposal.updatedAt } }, { notifyReview: true });
      manager.updateWorkspaceState(() => result.workspace!);
      close();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function emailAction(action: "send" | "regenerate") {
    if (!detail?.draft || !opened) return;
    setBusy(true);
    setError("");
    try {
      const draftBody = {
        expectedUpdatedAt: detail.draft.updated_at,
        feedback,
        revisionReason: "manual_revise",
      };
      if (action === "send") {
        // Returns once queued. The send-safety toast offers Undo; an undone
        // approval stays pending and reappears here when the list reloads.
        const result = await queuedSend.send(opened.id, APPROVALS_REQUEST_FAILED, draftBody, () => void load());
        close();
        setNotice(result.queued ? "" : lc("Reply sent.", "回复已发送。", "返信を送信しました。"));
        await load();
        return;
      }
      await mailDrafts.regenerateEmailDraft(opened.id, draftBody, APPROVALS_REQUEST_FAILED);
      await open(opened);
      setNotice(lc("Draft revised. Review it before sending.", "草稿已修改。发送前请先检查。", "下書きを修正しました。送信する前に確認してください。"));
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const replyHasPlaceholder = /\[(?:name|recipient|名前|姓名)\]/iu.test(
    detail?.draft?.suggested_reply ?? "",
  );
  const active =
    opened && opened.view !== "history" &&
    ["pending", "partially_approved", "draft"].includes(opened.status);
  const snoozeControls = (
    <SnoozePicker
      choice={snooze}
      customTime={customTime}
      onChoiceChange={setSnooze}
      onCustomTimeChange={setCustomTime}
      label={(locale === "ja" ? "リマインダーを設定" : zh ? "提醒我" : "Remind me")}
      customLabel={(locale === "ja" ? "リマインダーの日時" : zh ? "提醒日期和时间" : "Reminder date and time")}
    />
  );
  const groups = new Map<string, ApprovalItem[]>();
  const preview = view === "suggested" && !expanded && !search && !type;
  const listed = (data?.items ?? []).filter(item => !(item.kind === "email_reply" && queuedSend.wasSent(item.id)));
  for (const item of preview ? listed.slice(0,3) : listed)
    groups.set(item.group_key, [...(groups.get(item.group_key) ?? []), item]);
  const renderPage = (page: string, content: React.ReactNode) => embedded ? (
    <div className="approval-panel-page" data-page={page} aria-hidden={panelPage !== page} inert={panelPage !== page} tabIndex={-1}>
      {content}
    </div>
  ) : content;
  const back = () => {
    if (sourceEmailId) closeSourceEmail();
    else {
      setError("");
      close();
    }
  };
  const content = <>
      {(reviewOnly || proposalId) && !opened && error ? <p role="alert">{error}</p> : null}
      {proposalId && !opened && !error ? <p role="status">{locale === "ja" ? "提案を読み込み中…" : zh ? "正在加载建议…" : "Loading proposal…"}</p> : null}
      {reviewOnly && notice ? <p role="status">{notice}</p> : null}
      {renderPage("list", !reviewOnly && !proposalId && <section className="contextual-review-section" aria-label={labels[view as keyof typeof labels] ?? labels.suggested}>
        <header className="contextual-review-header">
          <h2>{labels[view as keyof typeof labels] ?? labels.suggested} · {data?.counts?.[view] ?? "…"}</h2>
          <button className="om-button om-button-quiet" aria-label={(locale === "ja" ? "提案を更新" : zh ? "刷新建议" : "Refresh suggestions")} onClick={()=>void load()}><RefreshCw size={16}/></button>
          <select aria-label={(locale === "ja" ? "提案ビュー" : zh ? "建议视图" : "Suggestion view")} value={view} onChange={e=>{setView(e.target.value as ApprovalView);setCursor("0");close();}}>
            {(["suggested","later","history"] as const).map(v=><option key={v} value={v}>{labels[v]}</option>)}
          </select>
        </header>
        <div className="approval-inbox contextual-review-body">
        <details className="contextual-review-filters"><summary>{(locale === "ja" ? "フィルター" : zh ? "筛选" : "Filter")}</summary><div className="approval-filters">
          <label>
            <Search size={16} />
            <input
              aria-label={(locale === "ja" ? "提案を検索" : zh ? "搜索建议" : "Search suggestions")}
              placeholder={(locale === "ja" ? "提案や出典を検索" : zh ? "搜索建议或来源" : "Search suggestions or sources")}
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setCursor("0");
              }}
            />
          </label>
          <select
            aria-label={(locale === "ja" ? "提案タイプ" : zh ? "建议类型" : "Suggestion type")}
            value={type}
            onChange={(e) => {
              setType(e.target.value);
              setCursor("0");
            }}
          >
            {types.filter(([id]) => !id || (destination === "inbox" ? id === "email_reply" : destination === "relationships" ? id.includes("contact") : destination === "work" ? /task|plan|calendar/.test(id) : /note|knowledge/.test(id))).map(([id, en, zhLabel, jaLabel]) => (
              <option key={id} value={id}>
                {lc(en, zhLabel, jaLabel)}
              </option>
            ))}
          </select>
        </div></details>
        {error && (
          <p role="alert" className="approval-error">
            {error} <button onClick={() => {void proposals.suggestionGroups.reconcile().then(()=>load()).catch(e=>setError((e as Error).message));}}>{lc("Retry", "重试", "再試行")}</button>
          </p>
        )}
        {notice && <p role="status">{notice}</p>}
        {loading && <p role="status">{(locale === "ja" ? "提案を読み込み中…" : zh ? "正在加载建议…" : "Loading suggestions…")}</p>}
        {!loading && data?.total === 0 && (
          <div className="approval-empty">
            <CheckCheck size={32} />
            <h2>
              {ja ? (view === "history" ? "履歴はまだありません" : view === "later" ? "後回しの提案はありません" : "提案はありません") : zh ? "暂无建议" : view === "history" ? "No history yet" : view === "later" ? "Nothing postponed" : "No suggestions"}
            </h2>
            <p>
              {search || type
                ? (ja ? "フィルターを変更してみてください。" : zh ? "请尝试调整筛选条件。" : "Try changing your filters.")
                : view === "attention"
                  ? (ja ? "対応が必要な新しい判断がここに表示されます。任意のアイデアは提案に残ります。" : zh ? "新的待决定事项会显示在这里，可选的想法保留在建议中。" : "New actionable decisions will appear here. Optional ideas stay in Suggestions.")
                  : (ja ? "判断とその履歴はここにまとめて残ります。" : zh ? "你的决定及其历史都整理在这里。" : "Your decisions and their history stay organized here.")}
            </p>
          </div>
        )}
        {[...groups].map(([key, items]) => (
          <section
            key={key}
            className="approval-group"
            aria-label={items[0].source_label}
          >
            {items.length > 1 && (
              <div className="approval-group-label">
                {items[0].source_label} · {lc(`${items.length} related decisions`, `${items.length} 个相关决定`, `関連する判断 ${items.length} 件`)}
              </div>
            )}
            {items.map((item) => {
              const payload = item.review_payload;
              const contact = payload?.contact;
              const candidate = payload?.reconciliationCandidate ?? (contact?.label ? { ...contact, label: contact.label } : undefined);
              const isContact = Boolean(candidate || payload?.contactReconciliation || ["create_contact", "update_contact"].includes(item.item_type));
              const reconciliation = candidate && contact?.entityType !== "organization" && view !== "history"
                ? contactProposalPresentation(candidate, manager.workspace.contacts ?? [], payload?.contactReconciliation)
                : payload?.contactReconciliation;
              const saved = (manager.workspace.contacts ?? []).find(contact => contact.id === reconciliation?.targetContactId);
              const name = saved ?? candidate;
              const changes = reconciliation?.classification === "existing_update" ? reconciliation.changes : undefined;
              const email = changes ? changes.email : candidate?.email;
              const summary = changes
                ? changes.notes ? contactChangeForDisplay("notes", changes.notes, saved) : changes.relationshipSummary
                : candidate?.relationshipSummary;
              const sending = item.kind === "email_reply" && queuedSend.isSending(item.id);
              return (
              <div className="approval-row" key={approvalItemKey(item)}>
                <button
                  className="approval-row-open"
                  disabled={sending}
                  onClick={() => void open(item)}
                >
                  <div>
                    {isContact ? <ContactReconciliationLabel value={reconciliation} entityType={contact?.entityType}/> : (
                      <span className="approval-row-kind">{ja ? "提案" : zh ? "建议" : item.item_type.replaceAll("_", " ")}</span>
                    )}
                    {item.duplicate_group?<span className="quiet">{ja?"本人確認が必要 · ":zh?"需要确认身份 · ":"Identity review · "}{item.duplicate_group.members.length+(item.duplicate_group.savedRecords?.length??0)}</span>:null}
                    <strong>{name ? <ContactName contact={name} locale={ja?"ja":zh?"zh-CN":"en"}/> : item.title || lc("Untitled decision", "未命名的决定", "無題の判断")}</strong>
                    {isContact && candidate ? <>
                      {reconciliation?.classification === "clarification" && !saved && reconciliation.candidateContactIds.length === 1 ? (
                        <p>{(ja ? "一致の可能性" : zh ? "可能匹配" : "Possible match")} · {manager.workspace.contacts?.find(contact => contact.id === reconciliation.candidateContactIds[0])?.label ?? reconciliation.targetContactLabel}</p>
                      ) : null}
                      {email ? <p>{changes?.email ? ((ja ? "メールを追加 · " : zh ? "添加邮箱 · " : "Add email · ")) : ""}{email}</p> : null}
                      {changes?.organization ? <p>{(ja ? "所属を追加" : zh ? "添加所属机构" : "Add affiliation")} · {changes.organization}</p> : null}
                      {summary ? <p>{summary}</p> : null}
                    </> : <p>{item.reason}</p>}
                    <span className="quiet">
                      {item.source_label}
                      {item.snoozed_until && view === "later"
                        ? lc(` · Returns ${new Date(item.snoozed_until).toLocaleString(locale === "en" ? undefined : locale)}`, ` · ${new Date(item.snoozed_until).toLocaleString(locale === "en" ? undefined : locale)} 回来`, ` · ${new Date(item.snoozed_until).toLocaleString(locale === "en" ? undefined : locale)} に戻ります`)
                        : ""}
                      {view === "history"
                        ? ` · ${item.status} · ${item.dismissal_reason ?? ""}`
                        : ""}
                    </span>
                  </div>
                  <div className="approval-row-meta">
                    {sending ? <span role="status">{tSend("cardSending")}</span> : null}
                    {approvalUrgency(item) && view !== "history" && (
                      <span className="approval-urgency">
                        {urgencyLabel(approvalUrgency(item))}
                      </span>
                    )}
                    {item.due_at && (
                      <time>{new Date(item.due_at).toLocaleDateString()}</time>
                    )}
                    <ChevronRight size={18} />
                  </div>
                </button>
              </div>
              );
            })}
          </section>
        ))}
        {view === "suggested" && !search && !type && data && data.total > 3 ? <button className="om-button om-button-quiet" onClick={()=>{setExpanded(!expanded);if(expanded)setCursor("0");}}>{expanded?((locale === "ja" ? "折りたたむ" : zh?"收起":"Show less")):lc(`View all ${data.total} suggestions`, `查看全部 ${data.total} 条建议`, `${data.total} 件の提案をすべて表示`)}</button>:null}
        {data && data.total > 30 && !preview && (
          <div className="approval-pagination">
            <span>
              {lc(
                `${Number(cursor) + 1}–${Number(cursor) + data.items.length} of ${data.total}`,
                `第 ${Number(cursor) + 1}–${Number(cursor) + data.items.length} 条，共 ${data.total} 条`,
                `${data.total} 件中 ${Number(cursor) + 1}–${Number(cursor) + data.items.length} 件`,
              )}
            </span>
            <button
              disabled={cursor === "0" || loading}
              onClick={() =>
                setCursor(String(Math.max(0, Number(cursor) - 30)))
              }
            >
              {lc("Previous", "上一页", "前へ")}
            </button>
            <button
              disabled={!data.nextCursor || loading}
              onClick={() => setCursor(data.nextCursor ?? "0")}
            >
              {lc("Next", "下一页", "次へ")}
            </button>
          </div>
        )}
        </div>
      </section>)}
      {renderPage("review", opened && detail?.proposal && active ? (
        !proposalId && destination === "relationships" && detail.proposal.mutations.some(m=>m.kind === "create_affiliation") ? <RelationshipReviewSheet id={detail.proposal.id} onClose={close} embedded={embedded} suspended={Boolean(sourceEmailId) && !embedded} onOpenEmail={openSourceEmail} onApproved={async()=>{close();const {workspace}=await workspaceOps.workspace.get<typeof manager.workspace>();if(workspace)manager.updateWorkspaceState(()=>workspace);notifyContextualReviewChanged();setNotice(zh?"关系已批准。":"Relationship approved.");}}/> : <ProposalReviewSheet
          embedded={embedded}
          today={today}
          onCancelEdit={() => setEditingId(null)}
          fullEvidence={Boolean(proposalId)}
          suspended={Boolean(sourceEmailId) && !embedded}
          contextual
          dismissLabel={(locale === "ja" ? "非表示にする" : zh ? "忽略" : "Dismiss")}
          approveLabel={destination === "relationships" && detail.proposal.mutations.length === 1 && detail.proposal.mutations[0].kind === "create_contact" ? ((locale === "ja" ? "連絡先を追加" : zh ? "添加联系人" : "Add contact")) : undefined}
          packet={detail.proposal}
          linkWorkspace={manager.workspace}
          duplicateHint={duplicateHint}
          focusedConversationKey={null}
          busy={busy}
          suppressing={suppressing}
          approvalBlocked={contactEditing}
          contactCard={focusedContact ? {
            hideApproval: contactClassification === "clarification" || contactClassification === "existing_update",
            render: (evidence) => <ContactProposalFields
              key={focusedContact.id}
              mutationId={focusedContact.id}
              packet={detail.proposal!}
              suggestionEvidence={evidence}
              actionBusy={busy}
              onEditingChange={editing => setContactEditingIds(editing ? [focusedContact.id] : [])}
              onSaved={saveContactProposal}
            />,
          } : undefined}
          editingMutationId={editingId}
          editingTitle={editingTitle}
          onClose={close}
          onRefresh={refreshProposal}
          onOpenEmail={openSourceEmail}
          onEditMutation={(id, title) => {
            setEditingId(id);
            setEditingTitle(title);
          }}
          onEditingTitleChange={setEditingTitle}
          onPatch={(action, ids, item, extra) =>
            void proposalAction(action, ids, item, extra)
          }
          onRevise={(text) => void reviseProposal(text)}
          queueActions={(!focusedContact || !!detail.proposal.reviewDependencies?.length || !!error) ? (
            <div className="approval-bulk">
              {destination === "relationships" && !focusedContact ? detail.proposal.mutations.filter(m=>m.kind === "create_contact" || m.kind === "update_contact").map(m=><ContactProposalFields key={m.id} mutationId={m.id} packet={detail.proposal!} onEditingChange={editing=>setContactEditingIds(ids=>editing?[...new Set([...ids,m.id])]:ids.filter(id=>id!==m.id))} onSaved={saveContactProposal}/>) : null}
              {detail.proposal.reviewDependencies?.map(d=><p key={d.mutationId}>{ja?"先に確認が必要な変更：":zh?"需要先审核：":"Review required change first: "}<a href={reviewHref(d.destination,detail.proposal!.id)}>{d.title}</a></p>)}
              {error && <p role="alert">{error}</p>}
            </div>
          ) : undefined}
        />
      ) : opened ? (
        <ApprovalDetailDialog title={embedded && opened.kind === "proposal" && !detail
          ? ((locale === "ja" ? "連絡先の提案" : zh ? "联系人建议" : "Contact suggestion")) : opened.title}
          onClose={close} embedded={embedded} suspended={Boolean(sourceEmailId) && !embedded}>
          {error && <p role="alert">{error}</p>}
          {!detail ? (
            error && embedded
              ? <button type="button" className="om-button om-button-secondary" onClick={() => void open(opened)}>{(locale === "ja" ? "再試行" : zh ? "重试" : "Retry")}</button>
              : <p role="status">{embedded ? ((locale === "ja" ? "レビューを読み込み中…" : zh ? "正在加载审核…" : "Loading review…")) : lc("Loading full details…", "正在加载完整详情…", "詳細を読み込み中…")}</p>
          ) : detail.draft ? (
            <>
              <p>
                <strong>{lc("To:", "收件人：", "宛先:")}</strong> {detail.draft.to_email}
              </p>
              {!!detail.draft.cc_emails?.length && (
                <p>CC: {detail.draft.cc_emails.join(", ")}</p>
              )}
              {!!detail.draft.bcc_emails?.length && (
                <p>BCC: {detail.draft.bcc_emails.join(", ")}</p>
              )}
              {detail.draft.stale_reason && (
                <p role="alert">
                  {lc("The source changed. Revise this draft before sending.", "原邮件已变化。发送前请修改这份草稿。", "元のメールが変わりました。送信する前に下書きを修正してください。")}
                </p>
              )}
              {replyHasPlaceholder && (
                <p role="alert">
                  {lc("Add the recipient’s name before sending. You can revise the draft or edit it in Inbox.", "发送前请添加收件人的名字。你可以修改草稿，或在收件箱中编辑。", "送信する前に宛先の名前を追加してください。下書きを修正するか、受信トレイで編集できます。")}
                </p>
              )}
              <pre className="approval-reply-body">
                {detail.draft.suggested_reply}
              </pre>
              <button type="button" onClick={() => openSourceEmail(detail.draft!.message_id)}>
                {lc("Open source email and version history", "打开原邮件和版本历史", "元のメールと版の履歴を開く")}
              </button>
              {active && (
                <>
                  <label>
                    {lc("Changes for the draft", "草稿的修改要求", "下書きへの修正内容")}
                    <textarea
                      value={feedback}
                      onChange={(e) => setFeedback(e.target.value)}
                    />
                  </label>
                  <div className="approval-detail-actions">
                    <button
                      disabled={busy || !feedback.trim()}
                      onClick={() => void emailAction("regenerate")}
                    >
                      {lc("Revise", "修改", "修正")}
                    </button>
                    <button
                      disabled={busy}
                      onClick={() => void batch("dismiss", [opened])}
                    >
                      {lc("Dismiss", "忽略", "非表示にする")}
                    </button>
                    <button
                      className="om-button om-button-primary"
                      disabled={
                        busy ||
                        !!detail.draft.stale_reason ||
                        replyHasPlaceholder
                      }
                      onClick={() => void emailAction("send")}
                    >
                      {lc("Approve & send", "批准并发送", "承認して送信")}
                    </button>
                  </div>
                  {snoozeControls}
                  <button
                    disabled={busy}
                    onClick={() => void batch("snooze", [opened])}
                  >
                    {lc("Later", "稍后", "後で")}
                  </button>
                </>
              )}
            </>
          ) : (
            <>
              <p>{detail.meta?.dismissal_reason ?? opened.status}</p>
              <p>{detail.proposal?.summary}</p>
              {detail.meta?.snapshot?.mutations?.filter(m=>mutationDestination(m.kind)===destination).map((m) => (
                <article key={m.id}>
                  <h3>{m.kind.replaceAll("_", " ")}</h3>
                  <HistoryFields value={m.payload} />
                </article>
              ))}
              {(destination === "knowledge" ? detail.meta?.snapshot?.knowledge : [])?.map((k) => (
                <pre key={k.id} className="approval-reply-body">
                  {k.body_md}
                </pre>
              ))}
            </>
          )}
        </ApprovalDetailDialog>
      ) : null)}
      {renderPage("email", sourceEmailId ? <EmailSourcePreviewSheet embedded={embedded} packet={detail?.proposal} emailId={sourceEmailId} onBack={closeSourceEmail} closeLabel={(locale === "ja" ? "レビューに戻る" : zh ? "返回" : "Back to review")} /> : null)}
    </>;
  return embedded ? (
    <div className="approval-panel-flow" onKeyDown={event => {
      if (event.key === "Escape" && opened) {
        event.preventDefault();
        back();
      }
    }}>
      {opened && (!proposalId || sourceEmailId) ? <nav className="approval-panel-navigation">
        <button ref={panelBack} type="button" className="om-button om-button-quiet" onClick={back}>
          <ArrowLeft size={16} aria-hidden="true" />
          {sourceEmailId ? ((locale === "ja" ? "レビューに戻る" : zh ? "返回审核" : "Back to review")) : ((locale === "ja" ? "提案に戻る" : zh ? "返回建议" : "Back to suggestions"))}
        </button>
      </nav> : null}
      <div className="approval-panel-pages" ref={panelPages}>{content}</div>
    </div>
  ) : content;
}
function HistoryFields({ value }: { value: unknown }) {
  if (value === null || value === undefined) return null;
  if (typeof value !== "object") return <span>{String(value)}</span>;
  return (
    <dl>
      {Object.entries(value)
        .filter(
          ([key]) =>
            !["id", "proposalBatchId", "selected", "userEditedFields"].includes(
              key,
            ),
        )
        .map(([key, v]) => (
          <div key={key}>
            <dt>{key.replace(/([A-Z])/g, " $1")}</dt>
            <dd>
              <HistoryFields value={v} />
            </dd>
          </div>
        ))}
    </dl>
  );
}
function ApprovalDetailDialog({
  title,
  onClose,
  children,
  suspended = false,
  embedded = false,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  suspended?: boolean;
  embedded?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const locale = useLocale();
  useEffect(() => {
    if (embedded) return;
    const previous = document.activeElement as HTMLElement;
    if (suspended) { ref.current?.close(); return; }
    ref.current?.showModal();
    return () => {
      previous?.focus();
    };
  }, [embedded, suspended]);
  if (embedded) return <section className="approval-embedded-loading">
    <header><h2>{title}</h2></header>
    <div className="approval-detail-content">{children}</div>
  </section>;
  return (
    <DismissibleDialog
      ref={ref}
      className="approval-detail-dialog"
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <header>
        <h2>{title}</h2>
        <button aria-label={localizedCopy(locale, "Close details", "关闭详情", "詳細を閉じる")} onClick={onClose}>
          <X size={20} />
        </button>
      </header>
      <div className="approval-detail-content">{children}</div>
    </DismissibleDialog>
  );
}
