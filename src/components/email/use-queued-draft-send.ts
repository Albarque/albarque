"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useProductTransport } from "@/lib/product-transport/context";
import { onceEmailSendSettled } from "@/lib/email-send-events";
import type { QueuedEmailSend } from "@/lib/email-send-queue";
import { useEmailSendSafety } from "./email-send-safety-context";
export type QueuedDraftSendResult =
  | { queued: true; send: QueuedEmailSend }
  | { queued: false; sentAt?: string; calendarSync?: Array<{ status: string }> };
/**
 * Sends a saved draft and returns once the server queues it, as the reply path does.
 * `EmailSendSafetyProvider` shows Undo and reports the outcome; this hook only tracks
 * which of the caller's items are sending, and calls `onSettled` when each send leaves
 * the queue (sent, undone, failed or unknown). An undone send leaves the draft, and so
 * its approval, pending: the queued send never claimed it.
 */
export function useQueuedDraftSend() {
  const { mailDrafts } = useProductTransport();
  const sendSafety = useEmailSendSafety();
  const [queued, setQueued] = useState<ReadonlySet<string>>(new Set());
  const [sent, setSent] = useState<ReadonlySet<string>>(new Set());
  const stops = useRef(new Set<() => void>());
  useEffect(() => {
    const active = stops.current;
    return () => { for (const stop of active) stop(); active.clear(); };
  }, []);

  const send = useCallback(async (
    draftId: string,
    fallbackMessage?: string,
    body?: Record<string, unknown>,
    onSettled?: (send: QueuedEmailSend) => void,
  ): Promise<QueuedDraftSendResult> => {
    const receipt = await mailDrafts.sendEmailDraft(draftId, fallbackMessage, body, { resolveWhenQueued: true });
    if (!receipt.queuedSend || receipt.sentAt) return { queued: false, sentAt: receipt.sentAt, ...(receipt.calendarSync ? { calendarSync: receipt.calendarSync } : {}) };
    setQueued(current => new Set(current).add(draftId));
    const stop = onceEmailSendSettled(draftId, settled => {
      stops.current.delete(stop);
      setQueued(current => { const next = new Set(current); next.delete(draftId); return next; });
      // A sent item stays hidden until the caller's next load drops it.
      if (settled.state === "completed") setSent(current => new Set(current).add(draftId));
      onSettled?.(settled);
    });
    stops.current.add(stop);
    return { queued: true, send: receipt.queuedSend };
  }, [mailDrafts]);

  const isSending = useCallback((draftId: string) => queued.has(draftId) || sendSafety.isSending(draftId), [queued, sendSafety]);
  const wasSent = useCallback((draftId: string) => sent.has(draftId), [sent]);
  return useMemo(() => ({ send, isSending, wasSent }), [send, isSending, wasSent]);
}
