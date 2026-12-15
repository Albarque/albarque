import type { QueuedEmailSend } from "./email-send-queue";
export const EMAIL_SEND_QUEUED_EVENT = "om-email-send-queued";
export const EMAIL_SEND_SETTLED_EVENT = "om-email-send-settled";
export type QueuedDraftSendOptions = {
  resolveWhenQueued?: boolean;
  /** Local UI callback invoked after Undo in the toast succeeds. */
  onUndo?: (draftId: string) => void;
};
export type EmailSendEventDetail = { ownerId?: string; send: QueuedEmailSend; onUndo?: QueuedDraftSendOptions["onUndo"] };
/** An immediate send has no delay beyond the fixed undo window; a scheduled send waits longer. */
export function isImmediateSend(send: Pick<QueuedEmailSend, "sendAt" | "undoUntil">) {
  return Date.parse(send.sendAt) <= Date.parse(send.undoUntil);
}
export function isActiveSend(send: Pick<QueuedEmailSend, "state">) {
  return send.state === "pending" || send.state === "claimed";
}
export function dispatchEmailSendSettled(detail: EmailSendEventDetail) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<EmailSendEventDetail>(EMAIL_SEND_SETTLED_EVENT, { detail }));
}
/**
 * Calls `handler` once, when the queued send for `draftId` settles. Returns an unsubscribe.
 * The listener lapses after `maxWaitMs`, so a send that was never queued (delayed sending
 * off) or a tab that stops polling leaves nothing behind.
 */
export function onceEmailSendSettled(draftId: string, handler: (send: QueuedEmailSend) => void, maxWaitMs = 30 * 60_000) {
  if (typeof window === "undefined") return () => undefined;
  const stop = () => { window.removeEventListener(EMAIL_SEND_SETTLED_EVENT, listener); clearTimeout(timer); };
  const listener = (event: Event) => {
    const send = (event as CustomEvent<EmailSendEventDetail>).detail?.send;
    if (send?.draftId !== draftId) return;
    stop();
    handler(send);
  };
  const timer = setTimeout(stop, maxWaitMs);
  window.addEventListener(EMAIL_SEND_SETTLED_EVENT, listener);
  return stop;
}
