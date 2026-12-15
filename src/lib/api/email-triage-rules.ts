import type { EmailTriageRuleProposal, EmailTriageRuleSet, EmailTriageRuleSummary } from "@/lib/types";
import { ApiError, apiGetOrNull, apiSend, readApiJson } from "./client";
export type TriageRuleCollection = "triage-rule-sets" | "triage-rules";
export type CategoryManagerConfig = {
  rules?: EmailTriageRuleSummary[];
  ruleSets?: EmailTriageRuleSet[];
};
export async function getCategoryManagerConfig(
  cacheKey: string,
  fallbackMessage?: string,
): Promise<CategoryManagerConfig> {
  return readApiJson<CategoryManagerConfig>(
    await fetch("/api/email/category-manager-config?managerCache=" + encodeURIComponent(cacheKey), { cache: "no-store" }),
    fallbackMessage,
  );
}
export async function saveTriageRuleSet(
  body: Record<string, unknown>,
  existingId: string | undefined,
  fallbackMessage?: string,
): Promise<{ ruleSet?: EmailTriageRuleSet }> {
  return apiSend<{ ruleSet?: EmailTriageRuleSet }>(
    existingId ? `/api/email/triage-rule-sets/${existingId}` : "/api/email/triage-rule-sets",
    existingId ? "PATCH" : "POST",
    body,
    fallbackMessage,
  );
}
export async function deleteLegacyTriageRule(id: string, fallbackMessage?: string): Promise<void> {
  await apiSend(`/api/email/triage-rules/${id}`, "DELETE", undefined, fallbackMessage);
}
/** Update a rule or rule set; the payload carries whichever was updated. */
export async function patchTriageRule(
  collection: TriageRuleCollection,
  id: string,
  body: Record<string, unknown>,
  fallbackMessage?: string,
): Promise<{ rule?: EmailTriageRuleSummary; ruleSet?: EmailTriageRuleSet }> {
  return apiSend(`/api/email/${collection}/${id}`, "PATCH", body, fallbackMessage);
}
export async function deleteTriageRule(
  collection: TriageRuleCollection,
  id: string,
  fallbackMessage?: string,
): Promise<void> {
  await apiSend(`/api/email/${collection}/${id}`, "DELETE", undefined, fallbackMessage);
}
export type TriageRuleProposalResponse = {
  proposal?: EmailTriageRuleProposal;
  clarification?: string;
};
/**
 * Ask the model to propose rule groups. On failure the thrown message prefers
 * the server `error`, then a `clarification`, then the caller fallback.
 */
export async function proposeTriageRule(
  body: Record<string, unknown>,
  fallbackMessage: string,
): Promise<TriageRuleProposalResponse> {
  const response = await fetch("/api/email/triage-rule-proposals", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = (await response.json().catch(() => ({}))) as TriageRuleProposalResponse & {
    error?: string;
  };
  if (!response.ok) {
    const status = typeof response.status === "number" ? response.status : 0;
    throw new ApiError(status, payload.error ?? payload.clarification ?? fallbackMessage);
  }
  return payload;
}
export async function previewTriageRuleSet(
  body: Record<string, unknown>,
  fallbackMessage?: string,
): Promise<{ preview?: TriageRuleSetPreviewStatus }> {
  return apiSend("/api/email/triage-rule-sets/preview", "POST", body, fallbackMessage);
}
export type TriageRuleSetPreviewStatus = {
  id: string;
  status: "pending" | "running" | "succeeded" | "failed";
  total: number;
  completed: number;
  matched: number;
  failed: number;
  examples?: Array<{ id: string; sender: string; subject: string; receivedAt?: string }>;
};
/** Poll a preview; `null` when the preview is not (yet) available. */
export async function getTriageRuleSetPreview(
  previewId: string,
  signal?: AbortSignal,
): Promise<TriageRuleSetPreviewStatus | null> {
  const payload = await apiGetOrNull<{ preview?: TriageRuleSetPreviewStatus }>(
    `/api/email/triage-rule-sets/preview/${previewId}`,
    { lenientSuccess: true, ...(signal ? { init: { signal } } : {}) },
  );
  return payload?.preview ?? null;
}
export async function applyTriageRuleToRecent(
  collection: TriageRuleCollection,
  id: string,
  fallbackMessage?: string,
): Promise<{ result?: { enqueued: number; matched: number } }> {
  return apiSend(
    `/api/email/${collection}/${id}/apply-to-recent`,
    "POST",
    undefined,
    fallbackMessage,
  );
}
export type TriageRuleApplyProgress = {
  total: number;
  pending: number;
  running: number;
  succeeded: number;
  failed: number;
  deadLetter: number;
};
/** Poll apply-to-recent progress; `null` while unavailable. */
export async function getTriageRuleApplyProgress(
  collection: TriageRuleCollection,
  id: string,
): Promise<TriageRuleApplyProgress | null> {
  const payload = await apiGetOrNull<{ progress?: TriageRuleApplyProgress }>(
    `/api/email/${collection}/${id}/apply-to-recent`,
    { lenientSuccess: true },
  );
  return payload?.progress ?? null;
}
/** One-shot rule creation from a message card ("always spam this sender"). */
export async function createTriageRuleFromMessage(body: {
  messageId: string;
  matchType: "exact_sender" | "authenticated_sender" | "list_id";
  action: string;
}): Promise<void> {
  await apiSend("/api/email/triage-rules", "POST", body, "Could not save triage rule.");
}
