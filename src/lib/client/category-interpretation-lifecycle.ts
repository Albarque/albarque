"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { EmailLabelPolicyVersionSummary } from "@/lib/types";
import { ApiError } from "@/lib/api/client";
import { useProductTransport } from "@/lib/product-transport/context";
export type CategoryInterpretationClientState = "compiling" | "clarification" | "preview" | "ready" | "failure" | "activation";
export type DirectCategoryPolicy = {
  kind: "authenticated_sender" | "authenticated_domain_family" | "text_contains" | "semantic";
  value: string;
};
export type CategoryInterpretationPreviewMessage = {
  id: string;
  sender: string;
  subject: string;
  receivedAt: string;
  snippet: string;
  confidence?: number;
  reason: string;
};
type InterpretationTarget = { labelId: string; versionId: string; deferFirstPoll?: boolean };
const POLL_INTERVAL_MS = 250;
const SLOW_POLL_INTERVAL_MS = 2_000;
const STALLED_POLL_INTERVAL_MS = 10_000;
const FAST_POLL_WINDOW_MS = 5_000;
const DELAYED_AFTER_MS = 15_000;
// The server gives one interpretation up to 180 seconds before it fails it, so the client waits past that
// before it calls the work stalled. Retrying sooner replaces a version that may still be compiling.
export const STALL_AFTER_MS = 200_000;
/** How long to wait before the next poll, and what to tell the person, after `elapsedMs` of waiting. */
export function interpretationPollPlan(elapsedMs: number): { delayMs: number; delayed: boolean; stalled: boolean } {
  if (elapsedMs >= STALL_AFTER_MS) return { delayMs: STALLED_POLL_INTERVAL_MS, delayed: false, stalled: true };
  return {
    delayMs: elapsedMs < FAST_POLL_WINDOW_MS ? POLL_INTERVAL_MS : SLOW_POLL_INTERVAL_MS,
    delayed: elapsedMs >= DELAYED_AFTER_MS,
    stalled: false
  };
}
/**
 * What to do after a status read fails. A refused or missing interpretation (a 4xx other than a
 * timeout or rate limit) will not come back, so stop and offer Retry; anything else is checked again.
 */
export function readFailurePlan(error: unknown, elapsedMs: number): { retry: boolean; delayMs: number; stalled: boolean } {
  const permanent = error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429;
  if (permanent) return { retry: false, delayMs: 0, stalled: true };
  return { retry: true, delayMs: STALLED_POLL_INTERVAL_MS, stalled: elapsedMs >= STALL_AFTER_MS };
}
export function categoryInterpretationClientState(version: EmailLabelPolicyVersionSummary): CategoryInterpretationClientState {
  if (version.status === "active") return "activation";
  if (version.failureCode === "clarification_required") return "clarification";
  if (version.status === "failed" || version.previewStatus === "failed") return "failure";
  if (version.status === "ready" && version.previewStatus === "succeeded") return "ready";
  if (version.status === "previewing" || version.previewStatus === "running") return "preview";
  return "compiling";
}
export function useCategoryInterpretationLifecycle() {
  const { mailLabels } = useProductTransport();
  const [version, setVersion] = useState<EmailLabelPolicyVersionSummary | null>(null);
  const [previewMessages, setPreviewMessages] = useState<CategoryInterpretationPreviewMessage[]>([]);
  const [delayed, setDelayed] = useState(false);
  const [stalled, setStalled] = useState(false);
  const [error, setError] = useState("");
  const [target, setTarget] = useState<InterpretationTarget | null>(null);
  const [pollGeneration, setPollGeneration] = useState(0);
  const waitStartedAtRef = useRef(0);
  const waitStateRef = useRef<CategoryInterpretationClientState | null>(null);
  const timerRef = useRef<number | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);
  /** Start a new wait; the next compiling or preview read sets which state it is for. */
  const restartWait = useCallback(() => {
    waitStartedAtRef.current = Date.now();
    waitStateRef.current = null;
  }, []);

  const reset = useCallback(() => {
    clearTimer();
    restartWait();
    setTarget(null);
    setVersion(null);
    setPreviewMessages([]);
    setDelayed(false);
    setStalled(false);
    setError("");
  }, [clearTimer, restartWait]);

  const observe = useCallback((labelId: string, versionId: string) => {
    setTarget((current) => {
      if (current?.labelId === labelId && current.versionId === versionId) return current;
      clearTimer();
      restartWait();
      setVersion(null);
      setPreviewMessages([]);
      setDelayed(false);
      setStalled(false);
      setError("");
      return { labelId, versionId };
    });
  }, [clearTimer, restartWait]);

  const keepChecking = useCallback(() => {
    if (!target) return;
    clearTimer();
    restartWait();
    setDelayed(false);
    setStalled(false);
    setError("");
    setPollGeneration((value) => value + 1);
  }, [clearTimer, restartWait, target]);

  const adopt = useCallback((labelId: string, nextVersion: EmailLabelPolicyVersionSummary) => {
    clearTimer();
    restartWait();
    setVersion(nextVersion);
    setPreviewMessages([]);
    setDelayed(false);
    setStalled(false);
    setError("");
    const state = categoryInterpretationClientState(nextVersion);
    setTarget(state === "compiling" || state === "preview"
      ? { labelId, versionId: nextVersion.id, deferFirstPoll: true }
      : null);
  }, [clearTimer, restartWait]);

  const startOrReplace = useCallback(async (input: {
    labelId: string;
    definition: string;
    counterexamples?: string;
    expectedPendingVersionId: string | null;
    directPolicy?: DirectCategoryPolicy;
  }) => {
    clearTimer();
    setError("");
    setDelayed(false);
    setStalled(false);
    let payload: { version?: EmailLabelPolicyVersionSummary; error?: string };
    try {
      payload = await mailLabels.startEmailLabelInterpretation(input.labelId, {
        definition: input.definition,
        counterexamples: input.counterexamples,
        expectedPendingVersionId: input.expectedPendingVersionId,
        ...(input.directPolicy ? { directPolicy: input.directPolicy } : {})
      });
    } catch (error) {
      if (error instanceof ApiError) setError(error.message);
      throw error;
    }
    if (!payload.version) {
      const message = payload.error ?? "Could not compile interpretation.";
      setError(message);
      throw new Error(message);
    }
    adopt(input.labelId, payload.version);
    return payload.version;
  }, [adopt, clearTimer, mailLabels]);

  useEffect(() => {
    if (!target) return;
    let cancelled = false;
    clearTimer();
    if (target.deferFirstPoll) {
      timerRef.current = window.setTimeout(() => {
        setTarget((current) => current?.labelId === target.labelId && current.versionId === target.versionId
          ? { labelId: target.labelId, versionId: target.versionId }
          : current);
      }, POLL_INTERVAL_MS);
      return () => {
        cancelled = true;
        clearTimer();
      };
    }

    void (async () => {
      try {
        const payload = await mailLabels.getEmailLabelPolicyPreview<CategoryInterpretationPreviewMessage>(target.labelId, target.versionId);
        if (!payload.preview) throw new Error(payload.error ?? "Could not load interpretation.");
        if (cancelled) return;
        setVersion(payload.preview.version);
        setPreviewMessages(payload.preview.messages);
        setError("");
        const lifecycleState = categoryInterpretationClientState(payload.preview.version);
        if (lifecycleState !== "compiling" && lifecycleState !== "preview") {
          restartWait();
          setDelayed(false);
          setStalled(false);
          return;
        }
        // Compiling and previewing each get their own wait.
        if (waitStateRef.current !== lifecycleState) {
          waitStateRef.current = lifecycleState;
          waitStartedAtRef.current = Date.now();
        }
        // Keep polling after the stall notice, more slowly, so a late result still replaces it.
        const plan = interpretationPollPlan(Date.now() - waitStartedAtRef.current);
        setDelayed(plan.delayed);
        setStalled(plan.stalled);
        timerRef.current = window.setTimeout(() => setPollGeneration((value) => value + 1), plan.delayMs);
      } catch (caught) {
        if (cancelled) return;
        setError(caught instanceof Error ? caught.message : String(caught));
        // A failed status read says nothing about the work itself, so check again later instead of
        // stopping, unless the server refused the read for good.
        const plan = readFailurePlan(caught, Date.now() - waitStartedAtRef.current);
        setDelayed(!plan.stalled);
        setStalled(plan.stalled);
        if (plan.retry) timerRef.current = window.setTimeout(() => setPollGeneration((value) => value + 1), plan.delayMs);
      }
    })();

    return () => {
      cancelled = true;
      clearTimer();
    };
  }, [clearTimer, pollGeneration, restartWait, target, mailLabels]);

  useEffect(() => clearTimer, [clearTimer]);

  return {
    version,
    previewMessages,
    state: version ? categoryInterpretationClientState(version) : "compiling" as const,
    delayed,
    stalled,
    error,
    observe,
    adopt,
    startOrReplace,
    keepChecking,
    reset
  };
}
