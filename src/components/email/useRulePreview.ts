import { useInputsChanged } from "@/lib/use-render-inputs";
import { useLayoutEffect, useCallback, useEffect, useRef, useState } from "react";
import { useProductTransport } from "@/lib/product-transport/context";
import type { TriageRuleSetPreviewStatus } from "@/lib/api/email-triage-rules";
/**
 * A preview that checks meaning runs one AI evaluation per message, each allowed up to a minute,
 * so a fixed limit on the whole run pauses previews that are still working. Pause only once the
 * run has shown no progress for this long.
 */
export const PREVIEW_IDLE_PAUSE_MS = 180_000;
/** What counts as progress: a change of status or of the messages checked so far. */
export function previewProgress(preview: Pick<TriageRuleSetPreviewStatus, "status" | "completed" | "failed">) {
  return `${preview.status}:${preview.completed}:${preview.failed}`;
}
/** Poll one draft at a time; preview reads never save or apply a rule. */
export function useRulePreview(fingerprint: string, fallbackMessage: string) {
  const { mailTriageRules } = useProductTransport();
  const [preview, setPreview] = useState<TriageRuleSetPreviewStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [paused, setPaused] = useState(false);
  const [error, setError] = useState(false);
  const [pollEpoch, setPollEpoch] = useState(0);
  const sequence = useRef(0);
  const currentFingerprint = useRef(fingerprint);
  const previewFingerprint = useRef("");
  useLayoutEffect(() => { currentFingerprint.current = fingerprint; });
  const invalidate = useCallback(() => { sequence.current++; }, []);
  const reset = useCallback(() => {
    invalidate();
    setPreview(null); setLoading(false); setPaused(false); setError(false);
  }, [invalidate]);
  if (useInputsChanged(fingerprint)) {
    setPreview(null); setLoading(false); setPaused(false); setError(false);
  }
  useEffect(() => invalidate, [fingerprint, invalidate]);

  async function start(input: Record<string, unknown>) {
    reset();
    const token = sequence.current;
    const requestedFingerprint = fingerprint;
    const current = () => sequence.current === token && currentFingerprint.current === requestedFingerprint;
    setLoading(true);
    try {
      const payload = await mailTriageRules.previewTriageRuleSet(input, fallbackMessage);
      if (!payload.preview) throw new Error(fallbackMessage);
      if (current()) { previewFingerprint.current = requestedFingerprint; setPreview(payload.preview); }
    } catch { if (current()) setError(true); }
    finally { if (current()) setLoading(false); }
  }

  useEffect(() => {
    if (!preview || preview.status === "succeeded" || preview.status === "failed" || previewFingerprint.current !== fingerprint) return;
    const id = preview.id;
    const controller = new AbortController();
    const token = sequence.current;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const current = () => !stopped && sequence.current === token && currentFingerprint.current === fingerprint;
    setPaused(false); setError(false);
    let deadline: ReturnType<typeof setTimeout> | undefined;
    let lastProgress = "";
    const stopWaiting = () => { if (deadline) clearTimeout(deadline); };
    const waitForProgress = () => {
      stopWaiting();
      deadline = setTimeout(() => { if (current()) { stopped = true; controller.abort(); setPaused(true); } }, PREVIEW_IDLE_PAUSE_MS);
    };
    waitForProgress();
    async function poll() {
      try {
        const next = await mailTriageRules.getTriageRuleSetPreview(id, controller.signal);
        if (!current()) return;
        if (!next) throw new Error("Preview unavailable");
        setPreview(next);
        const progress = previewProgress(next);
        if (progress !== lastProgress) { lastProgress = progress; waitForProgress(); }
        if (next.status === "pending" || next.status === "running") timer = setTimeout(() => void poll(), 1500);
        else { stopped = true; stopWaiting(); }
      } catch {
        if (current()) { stopped = true; stopWaiting(); setError(true); setPaused(true); }
      }
    }
    void poll();
    return () => { stopped = true; controller.abort(); stopWaiting(); if (timer) clearTimeout(timer); };
    // Progress updates must not restart the effect; the idle window restarts inside the poll loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preview?.id, fingerprint, pollEpoch]);

  function resume() { setPollEpoch(value => value + 1); }
  return { preview, loading, paused, error, reset, start, resume };
}
