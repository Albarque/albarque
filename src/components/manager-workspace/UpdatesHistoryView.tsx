"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { RecurringPublicationLinks } from "./RecurringPublicationLinks";
import { recurringFindingHref } from "@/lib/recurring-run-link";
import { useSearchParams } from "next/navigation";
import { navigateClient, useClientSearchParams } from "@/lib/client-navigation";
import { acknowledgeUpdateRead } from "@/lib/update-read-receipts";
import { shareUpdatesHistory, shareUpdatesState, subscribeUpdatesRefresh } from "@/lib/updates-refresh";
import "./updates-highlight.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { RecoveryNotice } from "./RecoveryNotice";
import Link from "next/link";
import { Sparkles } from "lucide-react";
import { localizedCopy } from "@/lib/preferences";
import { localDateKey } from "@/lib/today-model";
import { isPublishedUpdate, orderedUpdates } from "@/lib/update-message";
import type { ChatMessage } from "@/lib/types";
import type { UpdateHistoryPage } from "@/lib/api/manager";
import { useProductTransport } from "@/lib/product-transport/context";
import { ResumeAutomationButton } from "./ResumeAutomationButton";
import type { UpdatesState } from "@/lib/server/manager-updates";
import { useManagerWorkspace } from "./ManagerWorkspaceProvider";
import { TodayDetailWindow } from "../today/TodayDetailWindow";
import dynamic from "next/dynamic";
import { useSharedUpdateActions } from "./use-shared-update-actions";
import { actionsForUpdate } from "@/lib/shared-update-actions";
import { UpdateMessageCard } from "./UpdateMessageCard";
const UpdateItemDetail = dynamic(() => import("./UpdateItemDetail").then(module => module.UpdateItemDetail));
export function UpdatesHistoryView({ active = true }: { active?: boolean }) {
  const locale = useLocale(), manager = useManagerWorkspace(), { updates } = useProductTransport();
  const t = useTranslations("managerConversation");
  const l = (en: string, zh: string, ja: string) => localizedCopy(locale, en, zh, ja);
  const [page, setPage] = useState<UpdateHistoryPage>();
  const sharedActions=useSharedUpdateActions(page?.messages??[]);
  const [state, setState] = useState<UpdatesState>();
  const [monitoringSaving, setMonitoringSaving] = useState(false), [monitoringError, setMonitoringError] = useState("");
  const saving = useRef(false), monitoringVersion = useRef(0);
  const [visitReadAt, setVisitReadAt] = useState<string>();
  const [dismissedHealth, setDismissedHealth] = useState<string>();
  const [checking, setChecking] = useState(false), [checkFailed, setCheckFailed] = useState(false);
  const checkingRef = useRef(false), mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const health = state?.health && ["error", "paused", "unknown"].includes(state.health.state) ? state.health : undefined;
  const healthVersion = JSON.stringify(health);
  if (healthVersion === undefined && dismissedHealth !== undefined) setDismissedHealth(undefined);
  async function toggleMonitoring() {
    if (!state?.available || saving.current) return;
    saving.current = true; monitoringVersion.current++; setMonitoringSaving(true); setMonitoringError("");
    try {
      const next = await updates.patch({ action: state.paused ? "resume" : "pause" });
      if (mounted.current) setState(current => current ? { ...current, ...next } : next);
    } catch { if (mounted.current) setMonitoringError(t("updates.errorMonitoring")); }
    finally { saving.current = false; monitoringVersion.current++; if (mounted.current) setMonitoringSaving(false); }
  }
  async function checkHealth() {
    if (checkingRef.current || saving.current) return;
    checkingRef.current = true; setChecking(true); setCheckFailed(false);
    const version = monitoringVersion.current;
    try { const next = await updates.state(); if (mounted.current && version === monitoringVersion.current && !saving.current) setState(next); }
    catch { if (mounted.current) setCheckFailed(true); }
    finally { checkingRef.current = false; if (mounted.current) setChecking(false); }
  }
  const [error, setError] = useState(false), [loading, setLoading] = useState(active);
  const [selected, setSelected] = useState<ChatMessage>();
  const inFlight = useRef(false);
  const requestVersion = useRef(0);
  const openedLink = useRef<string | undefined>(undefined);
  const requestPage = useCallback((before?: string, signal?: AbortSignal) => {
    if (inFlight.current) return;
    inFlight.current = true; const version = ++requestVersion.current;
    const pageRequest = before ? updates.history(before, signal) : shareUpdatesHistory(manager.userId, "first-page", sharedSignal => updates.history(undefined, sharedSignal), signal);
    return pageRequest.then(next => {
      if (signal?.aborted || version !== requestVersion.current) return;
      if (!Array.isArray(next.messages)) throw new Error("Invalid Updates history response.");
      setVisitReadAt(current => current ?? next.readAt);
      setPage(current => ({ ...next, messages: orderedUpdates([...new Map([...(current?.messages ?? []), ...next.messages].map(item => [item.id, item])).values()]).filter((message,index,all) => !message.updateThread || all.findIndex(item => item.updateThread?.rootId === message.updateThread?.rootId) === index),
        nextCursor: !before && current?.messages.length && current.messages.length > 50 ? current.nextCursor : next.nextCursor }));
      setError(false);
    }).catch(() => { if (!signal?.aborted && version === requestVersion.current) setError(true); })
      .finally(() => {
        if (version === requestVersion.current) { inFlight.current = false; if (!signal?.aborted) setLoading(false); }
      });
  }, [manager.userId, updates]);
  function load(before?: string) {
    if (inFlight.current) return;
    setLoading(true);
    void requestPage(before);
  }
  const invalidate = useCallback(() => { requestVersion.current++; }, []);
  if (useInputsChanged(active, manager.userId)) { setLoading(active); }
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    void requestPage(undefined, controller.signal);
    const refreshState = () => {
      const version = monitoringVersion.current;
      if (saving.current) return;
      void shareUpdatesState(manager.userId, "state", () => updates.state(), controller.signal).then(next => { if (!controller.signal.aborted && version === monitoringVersion.current && !saving.current) setState(next); }).catch(() => {});
    };
    refreshState();
    const refresh = () => { if (document.hidden) return; void requestPage(undefined, controller.signal); refreshState(); };
    const unsubscribe = subscribeUpdatesRefresh(60_000, refresh);
    return () => { controller.abort(); invalidate(); inFlight.current = false; unsubscribe(); };
  }, [active, requestPage, manager.userId, updates, invalidate]);
  const acknowledge = useCallback((id: string) => {
    void acknowledgeUpdateRead(updates, manager.userId, id).catch(() => setError(true));
  }, [updates, manager.userId]);
  const open = useCallback((message: ChatMessage) => {
    const href = recurringFindingHref(message);
    if (href) {
      acknowledge(message.id);
      navigateClient(href);
    } else setSelected(message);
  }, [acknowledge]);
  const linkedId = useClientSearchParams(useSearchParams()).get("message");
  const linked = page?.messages.find(message => message.id === linkedId);
  const [handledLink, setHandledLink] = useState<string>();
  if (linked && linked.id !== handledLink) {
    setHandledLink(linked.id);
    if (!recurringFindingHref(linked)) setSelected(linked);
  }
  useEffect(() => {
    const id = linkedId;
    if (!id || !page || openedLink.current === id) return;
    openedLink.current = id;
    const found = page.messages.find(message => message.id === id);
    if (found) {
      const href = recurringFindingHref(found);
      if (href) { acknowledge(found.id); navigateClient(href); }
      return;
    }
    void updates.messageHistory(id)
      .then(result => { const target = result.messages.find(message => message.id === id) ?? result.messages.filter(isPublishedUpdate).at(-1); if (target) open(target); })
      .catch(() => setError(true));
  }, [page, updates, linkedId, acknowledge, open]);
  const firstUnreadId = page?.messages.find(message => Date.parse(message.createdAt ?? "") > Date.parse(visitReadAt ?? page.readAt))?.id;
  return <main className="om-updates-history">
    <header className="om-updates-history-header"><div><h1><Sparkles size={20} aria-hidden />{t("updates.title")}</h1><p>{l(`Updates from ${manager.assistantName}`, `${manager.assistantName} 的动态`, `${manager.assistantName} からのアップデート`)}</p></div>
      <div><Link href="/today">{l("Back to Today", "返回今天", "今日に戻る")}</Link>
        {state && <button type="button" className="updates-monitoring-switch" role="switch" aria-label={t("updates.monitoringLabel")} aria-checked={!state.paused} aria-busy={monitoringSaving} disabled={monitoringSaving || !state.available}
          onClick={() => void toggleMonitoring()}>
          {l("Monitoring", "持续关注", "モニタリング")}</button>}
      </div>
    </header>
    {state && !state.available && <p>{t("updates.connect")}</p>}
    {monitoringError && <p role="alert">{monitoringError}</p>}
    {health && dismissedHealth !== healthVersion && <RecoveryNotice message={t(health.state === "paused" ? "updates.processingPaused" : "updates.processingIncomplete")} closeLabel={t("updates.closeProcessingNotice")} onClose={() => setDismissedHealth(healthVersion)}>
      <button type="button" disabled={checking || monitoringSaving} onClick={() => void checkHealth()}>{t(checking ? "updates.checkingStatus" : "updates.checkAgain")}</button>
      <Link href="/inbox">{t("updates.reviewInbox")}</Link>
      {health.state === "paused" && <><ResumeAutomationButton disabled={checking || monitoringSaving} onResumed={() => void checkHealth()} /><span>{t("updates.adminRecovery")}</span></>}
      {checkFailed && <span role="alert">{t("updates.checkFailed")}</span>}
    </RecoveryNotice>}
    {error && <p role="alert">{l("Could not load Activity history.", "无法加载活动历史。", "アクティビティ履歴を読み込めませんでした。")} <button type="button" onClick={() => void load()}>{l("Retry", "重试", "再試行")}</button></p>}
    <div className="om-updates-history-list">{page?.messages.map((message, index, messages) => {
      const day = localDateKey(message.createdAt);
      const previousDay = localDateKey(messages[index - 1]?.createdAt);
      return <section key={message.id}>
        {day !== previousDay && message.createdAt && <h2 className="om-update-day">{new Intl.DateTimeFormat(locale, { dateStyle: "long" }).format(new Date(message.createdAt))}</h2>}
        {message.id === firstUnreadId && <div className="updates-new-divider" role="separator" aria-label={t("updates.newUpdates")}><span>{t("updates.newUpdates")}</span></div>}
        <UpdateMessageCard actions={actionsForUpdate(message,sharedActions.actions)} message={message} unread={Date.parse(message.createdAt ?? "") > Date.parse(page.readAt)} onOpen={() => void open(message)} />
        {message.recurringPublication && <RecurringPublicationLinks publication={message.recurringPublication} onVisit={() => acknowledge(message.id)} />}
      </section>;
    })}</div>
    {loading && <p role="status">{l("Loading…", "正在加载…", "読み込み中…")}</p>}
    {!loading && !error && page && !page.messages.length && <p>{l("No updates yet.", "暂无动态。", "アップデートはまだありません。")}</p>}
    {page?.nextCursor && <button type="button" className="om-button om-button-secondary om-updates-load-more" disabled={loading} onClick={() => void load(page.nextCursor!)}>{l("Load older updates", "加载更早的动态", "以前のアップデートを読み込む")}</button>}
    {selected && page && <TodayDetailWindow title={manager.assistantName} closeLabel={l("Close", "关闭", "閉じる")} onClose={() => setSelected(undefined)}>
      <UpdateItemDetail key={selected.id} message={selected} conversationId={page.conversationId} onClose={() => setSelected(undefined)} />
    </TodayDetailWindow>}
  </main>;
}
