"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useProductTransport } from "@/lib/product-transport/context";
import { useLayoutEffect, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { NotificationSlot } from "@/components/primitives/NotificationDock";
import { useOptionalToast } from "@/components/primitives/Toast";
import { EmailSendSafetyContext, type EmailSendSafety } from "./email-send-safety-context";
import { useLocale, useTranslations } from "next-intl";
import type { QueuedEmailSend } from "@/lib/email-send-queue";
import { EMAIL_SEND_QUEUED_EVENT, dispatchEmailSendSettled, isActiveSend, isImmediateSend, type EmailSendEventDetail } from "@/lib/email-send-events";
import { invalidateMailboxCaches } from "@/lib/mailbox-cache";
import "./email-send-safety.css";
export function EmailSendSafetyProvider({ userId, children, reopenDraftAfterUndo }: {
  userId: string;
  children: ReactNode;
  reopenDraftAfterUndo?: EmailSendSafety["reopenDraftAfterUndo"];
}) {
  const { emailTools } = useProductTransport();
  const t = useTranslations("emailSend");
  const { toast, dismiss } = useOptionalToast();
  const interfaceLocale = useLocale(), zh = interfaceLocale.startsWith("zh"), ja = interfaceLocale.startsWith("ja");
  const [enabled, setEnabled] = useState(false);
  const [sends, setSends] = useState<QueuedEmailSend[]>([]);
  const [now, setNow] = useState(Date.now);
  const [error, setError] = useState("");
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [cancelling, setCancelling] = useState<string | null>(null);
  const refreshVersion = useRef(0);
  /** Ends with this account's view. Polling stops as soon as nothing is active, which is when a final state still has to be read. */
  const viewSignal = useRef<AbortSignal | undefined>(undefined);
  // Immediate sends queued in this tab. Each shows an Undo toast instead of a
  // panel row, and settles once it leaves the queue.
  const watched = useRef(new Map<string, { send: QueuedEmailSend; toastId?: string; timer?: ReturnType<typeof setTimeout> }>());
  const [watchedIds, setWatchedIds] = useState<ReadonlySet<string>>(new Set());
  const settling = useRef(new Set<string>());

  const unwatch = useCallback((id: string) => {
    const entry = watched.current.get(id);
    if (!entry) return false;
    if (entry.timer) clearTimeout(entry.timer);
    if (entry.toastId) dismiss(entry.toastId);
    watched.current.delete(id);
    setWatchedIds(new Set(watched.current.keys()));
    return true;
  }, [dismiss]);

  /** Reports a send's final state once, to listeners and to the user. */
  const settle = useCallback((send: QueuedEmailSend) => {
    const announce = unwatch(send.id);
    dispatchEmailSendSettled({ ownerId: userId, send });
    invalidateMailboxCaches();
    if (!announce) return;
    if (send.state === "completed") toast({ tone: "success", body: t("sent") });
    else if (send.state === "cancelled") toast({ tone: "info", body: t("undone") });
    else if (send.state === "failed") toast({ tone: "error", body: t("failed") });
    else if (send.state === "unknown") toast({ tone: "warning", body: t("unknown") });
  }, [t, toast, unwatch, userId]);

  /** A watched send that left the list has finished; read its final state once. */
  const reconcile = useCallback(async (listed: QueuedEmailSend[], signal?: AbortSignal) => {
    for (const id of watched.current.keys()) {
      const current = listed.find(send => send.id === id);
      if (current?.state === "unknown") { settle(current); continue; }
      if (current || settling.current.has(id)) continue;
      settling.current.add(id);
      try {
        const response = await emailTools.sendQueue.get(id, signal);
        const send = response.ok ? response.value.send : undefined;
        if (!signal?.aborted && send && !isActiveSend(send) && watched.current.has(id)) settle(send);
      } catch { /* The next status refresh tries again. */ }
      finally { settling.current.delete(id); }
    }
  }, [emailTools, settle]);

  const refresh = useCallback((signal?: AbortSignal) => {
    const version = ++refreshVersion.current;
    return emailTools.sendQueue.list(signal).then(response => {
      if (!response.ok) throw new Error();
      const data = response.value;
      if (!signal?.aborted && version === refreshVersion.current) {
        const listed = data.sends ?? [];
        setEnabled(data.enabled === true); setSends(listed); setNow(Date.now()); setRefreshFailed(false);
        void reconcile(listed, viewSignal.current);
      }
    }).catch(() => {
      if (!signal?.aborted && version === refreshVersion.current) setRefreshFailed(true);
    });
  }, [emailTools, reconcile]);

  const cancel = useCallback(async (send: QueuedEmailSend) => {
    if (cancelling) return false;
    refreshVersion.current++;
    setCancelling(send.id); setError("");
    try {
      const response = await emailTools.sendQueue.cancel(send.id);
      if (!response.ok) throw new Error();
      setSends(current => current.filter(item => item.id !== send.id));
      settle({ ...send, state: "cancelled" });
      return true;
    } catch {
      setError((ja ? "取り消せませんでした。送信状態を更新してください。再送信はしないでください。" : zh ? "未能取消，请刷新发送状态；请勿再次发送。" : "Could not cancel. Refresh send status; do not send again."));
      return false;
    } finally { setCancelling(null); }
  }, [cancelling, emailTools, settle, zh, ja]);
  const cancelRef = useRef(cancel);
  useLayoutEffect(() => { cancelRef.current = cancel; });

  const startUndoWindow = useCallback((send: QueuedEmailSend, onUndo?: EmailSendEventDetail["onUndo"]) => {
    const remaining = Date.parse(send.undoUntil) - Date.now();
    const entry: { send: QueuedEmailSend; toastId?: string; timer?: ReturnType<typeof setTimeout> } = { send };
    if (remaining > 0) {
      entry.toastId = toast({
        tone: "info",
        body: t("sending"),
        durationMs: remaining,
        actions: [{
          label: t("undo"),
          onClick: async () => {
            const undone = await cancelRef.current(send);
            if (undone) onUndo?.(send.draftId);
            else toast({ tone: "error", body: t("undoFailed") });
          },
        }],
      });
      // Hovering pauses a toast; the server's window does not wait.
      entry.timer = setTimeout(() => { if (entry.toastId) dismiss(entry.toastId); entry.toastId = undefined; }, remaining);
    }
    watched.current.set(send.id, entry);
    setWatchedIds(new Set(watched.current.keys()));
  }, [dismiss, t, toast]);

  /** Sends a held message now: it missed its time while the app was closed. */
  const release = useCallback(async (send: QueuedEmailSend) => {
    if (cancelling) return;
    refreshVersion.current++;
    setCancelling(send.id); setError("");
    try {
      const response = await emailTools.sendQueue.release(send.id);
      if (!response.ok || !response.value.send) throw new Error();
      const result = response.value.send;
      setSends(current => current.filter(item => item.id !== send.id));
      // Watch it like an immediate send, so its outcome is announced once.
      startUndoWindow(result);
      if (!isActiveSend(result)) settle(result);
    } catch {
      setError(t("heldActionFailed"));
    } finally { setCancelling(null); }
  }, [cancelling, emailTools, settle, startUndoWindow, t]);

  if (useInputsChanged(userId)) { setSends([]); setError(""); setEnabled(false); }
  useEffect(() => {
    const controller = new AbortController();
    viewSignal.current = controller.signal;
    void refresh(controller.signal);
    const queued = (event: Event) => {
      const detail = (event as CustomEvent<EmailSendEventDetail>).detail;
      if (detail?.ownerId !== userId) return;
      refreshVersion.current++; setNow(Date.now());
      setSends(current => [detail.send, ...current.filter(send => send.id !== detail.send.id)]);
      if (isImmediateSend(detail.send) && detail.send.state === "pending" && !watched.current.has(detail.send.id)) startUndoWindow(detail.send, detail.onUndo);
    };
    window.addEventListener(EMAIL_SEND_QUEUED_EVENT, queued);
    const refreshStatus = () => { if (document.visibilityState === "visible") void refresh(controller.signal); };
    window.addEventListener("om-email-send-status-needed", refreshStatus);
    window.addEventListener("online", refreshStatus);
    document.addEventListener("visibilitychange", refreshStatus);
    const tracked = watched.current;
    return () => {
      controller.abort();
      window.removeEventListener(EMAIL_SEND_QUEUED_EVENT, queued); window.removeEventListener("om-email-send-status-needed", refreshStatus); window.removeEventListener("online", refreshStatus); document.removeEventListener("visibilitychange", refreshStatus);
      for (const entry of tracked.values()) if (entry.timer) clearTimeout(entry.timer);
      tracked.clear();
      setWatchedIds(new Set());
    };
  }, [userId, refresh, startUndoWindow]);
  const hasActiveSend = sends.some(isActiveSend);
  useEffect(() => {
    if (!hasActiveSend) return;
    const controller = new AbortController();
    let tick = 0;
    let refreshing = false;
    const timer = window.setInterval(async () => {
      if (document.visibilityState !== "visible") return;
      setNow(Date.now());
      if (++tick % 5 !== 0 || refreshing) return;
      refreshing = true;
      try {
        await refresh(controller.signal);
      } finally {
        refreshing = false;
      }
    }, 1000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [hasActiveSend, refresh]);
  const isSending = useCallback((draftId: string) => sends.some(send => send.draftId === draftId && isActiveSend(send) && isImmediateSend(send)), [sends]);
  const value = useMemo<EmailSendSafety>(() => ({ enabled, sends, isSending, cancel, reopenDraftAfterUndo }), [enabled, sends, isSending, cancel, reopenDraftAfterUndo]);
  // An immediate send from this tab has its own toast and message status, so
  // the panel keeps scheduled sends and outcomes that need attention.
  const shown = sends.filter(send => !(watchedIds.has(send.id) && isActiveSend(send)));
  const panel = shown.length ? <section className="om-email-send-queue" aria-label={(interfaceLocale === "ja" ? "送信待ちのメール" : zh ? "待发送邮件" : "Pending email sends")}>
    {shown.map(send => <div key={send.id}>
      <strong>{send.subject || ((ja ? "メール" : zh ? "邮件" : "Email"))}</strong>
      {send.state === "held" ? <>
        <p role="status">{t("heldNotice", { time: new Date(send.sendAt).toLocaleString(interfaceLocale) })}</p>
        <button type="button" disabled={Boolean(cancelling)} onClick={() => void release(send)}>{t("sendNow")}</button>
        <button type="button" disabled={Boolean(cancelling)} onClick={() => void cancel(send).then(done => { if (!done) setError(t("heldActionFailed")); })}>{t("keepDraft")}</button>
      </> : <><p role="status">{send.state === "unknown" ? ((ja ? "送信結果の確認待ちです。再送信しないでください。" : zh ? "发送结果待确认，请勿重复发送。" : "Send result pending confirmation. Do not resend.")) : send.state === "claimed" || now >= Date.parse(send.sendAt) ? ((ja ? "メールは送信待ちまたは送信中です。再送信しないでください。" : zh ? "邮件正在等待处理或发送，请勿重复发送。" : "Email queued or sending. Do not resend.")) : ((ja ? "メールはまだ送信されていません" : zh ? "邮件尚未发出" : "Email not yet sent"))}{" · "}{new Date(send.sendAt).toLocaleString(zh ? "zh-CN" : "en")}</p>
      {send.state === "pending" && now < Date.parse(send.sendAt) ? <button type="button" aria-label={`${(ja ? "送信を取り消す" : zh ? "取消发送" : "Cancel send")}: ${send.subject || ((ja ? "メール" : zh ? "邮件" : "Email"))}`} disabled={Boolean(cancelling)} onClick={() => void cancel(send)}>{(ja ? "送信を取り消す" : zh ? "取消发送" : "Cancel send")}{now < Date.parse(send.undoUntil) ? ` (${Math.max(1, Math.ceil((Date.parse(send.undoUntil) - now) / 1000))}s)` : ""}</button> : null}</>}
    </div>)}{error ? <p role="alert">{error}</p> : null}{refreshFailed ? <p role="alert">{(interfaceLocale === "ja" ? "送信状況を更新できませんでした。再送信しないでください。" : zh ? "发送状态刷新失败，当前信息可能已过期。请勿重复发送。" : "Send status could not be refreshed and may be out of date. Do not resend.")}</p> : null}<button type="button" onClick={() => void refresh()}>{(interfaceLocale === "ja" ? "送信状況を更新" : zh ? "刷新发送状态" : "Refresh send status")}</button>
  </section> : null;
  return <EmailSendSafetyContext.Provider value={value}>{children}{panel ? <NotificationSlot order={10}>{panel}</NotificationSlot> : null}</EmailSendSafetyContext.Provider>;
}
