import { useInputsChanged } from "@/lib/use-render-inputs";
import { useLayoutEffect, useCallback, useEffect, useRef, useState } from "react";
import { useProductTransport } from "@/lib/product-transport/context";
import type { TriageRuleSetPreviewStatus } from "@/lib/api/email-triage-rules";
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
    const deadline = setTimeout(() => { if (current()) { stopped = true; controller.abort(); setPaused(true); } }, 30_000);
    async function poll() {
      try {
        const next = await mailTriageRules.getTriageRuleSetPreview(id, controller.signal);
        if (!current()) return;
        if (!next) throw new Error("Preview unavailable");
        setPreview(next);
        if (next.status === "pending" || next.status === "running") timer = setTimeout(() => void poll(), 1500);
        else { stopped = true; clearTimeout(deadline); }
      } catch {
        if (current()) { stopped = true; clearTimeout(deadline); setError(true); setPaused(true); }
      }
    }
    void poll();
    return () => { stopped = true; controller.abort(); clearTimeout(deadline); if (timer) clearTimeout(timer); };
    // Progress updates must not restart the 30-second window.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preview?.id, fingerprint, pollEpoch]);

  function resume() { setPollEpoch(value => value + 1); }
  return { preview, loading, paused, error, reset, start, resume };
}
