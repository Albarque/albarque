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
const MAX_POLL_ATTEMPTS = 20;
const STALL_POLL_ATTEMPTS = 100;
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
  const pollAttemptsRef = useRef(0);
  const timerRef = useRef<number | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const reset = useCallback(() => {
    clearTimer();
    pollAttemptsRef.current = 0;
    setTarget(null);
    setVersion(null);
    setPreviewMessages([]);
    setDelayed(false);
    setStalled(false);
    setError("");
  }, [clearTimer]);

  const observe = useCallback((labelId: string, versionId: string) => {
    setTarget((current) => {
      if (current?.labelId === labelId && current.versionId === versionId) return current;
      clearTimer();
      pollAttemptsRef.current = 0;
      setVersion(null);
      setPreviewMessages([]);
      setDelayed(false);
      setStalled(false);
      setError("");
      return { labelId, versionId };
    });
  }, [clearTimer]);

  const keepChecking = useCallback(() => {
    if (!target) return;
    clearTimer();
    pollAttemptsRef.current = 0;
    setDelayed(false);
    setStalled(false);
    setError("");
    setPollGeneration((value) => value + 1);
  }, [clearTimer, target]);

  const adopt = useCallback((labelId: string, nextVersion: EmailLabelPolicyVersionSummary) => {
    clearTimer();
    pollAttemptsRef.current = 0;
    setVersion(nextVersion);
    setPreviewMessages([]);
    setDelayed(false);
    setStalled(false);
    setError("");
    const state = categoryInterpretationClientState(nextVersion);
    setTarget(state === "compiling" || state === "preview"
      ? { labelId, versionId: nextVersion.id, deferFirstPoll: true }
      : null);
  }, [clearTimer]);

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
          pollAttemptsRef.current = 0;
          setDelayed(false);
          setStalled(false);
          return;
        }
        if (pollAttemptsRef.current >= STALL_POLL_ATTEMPTS) {
          setDelayed(false);
          setStalled(true);
          return;
        }
        pollAttemptsRef.current += 1;
        setDelayed(pollAttemptsRef.current >= MAX_POLL_ATTEMPTS);
        timerRef.current = window.setTimeout(() => setPollGeneration((value) => value + 1), POLL_INTERVAL_MS);
      } catch (caught) {
        if (cancelled) return;
        setDelayed(true);
        setError(caught instanceof Error ? caught.message : String(caught));
      }
    })();

    return () => {
      cancelled = true;
      clearTimer();
    };
  }, [clearTimer, pollGeneration, target, mailLabels]);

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
