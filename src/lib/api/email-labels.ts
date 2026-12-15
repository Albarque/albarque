import type { EmailLabelPolicyVersionSummary, EmailLabelSummary, EmailLabelWithCounts } from "@/lib/types";
import { apiGet, apiGetLenient, apiSend, readApiJson } from "./client";
import type { DirectCategoryPolicy } from "@/lib/client/category-interpretation-lifecycle";
export type EmailLabelPayload = {
  label?: EmailLabelSummary;
  pendingVersion?: EmailLabelPolicyVersionSummary;
};
/** Labels with unread counts for the inbox category rail. */
export async function listEmailLabelCounts(): Promise<EmailLabelWithCounts[]> {
  const payload = await readApiJson<{ labels?: EmailLabelWithCounts[] }>(
    await fetch("/api/email/labels/counts"),
    "Could not load Inbox categories.",
  );
  return payload.labels ?? [];
}
/** Active category settings without computing unread counts. */
export async function listInboxCategorySettings(): Promise<EmailLabelSummary[]> {
  const payload = await apiGet<{ labels?: EmailLabelSummary[] }>(
    "/api/email/labels?view=inbox-settings",
    "Could not load Inbox category settings.",
  );
  return (payload.labels ?? []).filter(label => !label.isHidden);
}
/** Full label list for the category manager (cache-busted by the caller). */
export async function listCategoryManagerLabels(
  cacheKey: string,
  fallbackMessage?: string,
): Promise<EmailLabelSummary[]> {
  const payload = await readApiJson<{ labels?: EmailLabelSummary[] }>(
    await fetch("/api/email/labels?managerCache=" + encodeURIComponent(cacheKey), { cache: "no-store" }),
    fallbackMessage,
  );
  return payload.labels ?? [];
}
export async function patchEmailLabel(
  id: string,
  body: Record<string, unknown>,
  fallbackMessage?: string,
): Promise<EmailLabelPayload> {
  return apiSend<EmailLabelPayload>(`/api/email/labels/${id}`, "PATCH", body, fallbackMessage);
}
export async function deleteEmailLabel(
  id: string,
  fallbackMessage?: string,
): Promise<EmailLabelPayload> {
  return apiSend<EmailLabelPayload>(`/api/email/labels/${id}`, "DELETE", undefined, fallbackMessage);
}
export async function createEmailLabel(
  body: Record<string, unknown>,
  fallbackMessage?: string,
): Promise<EmailLabelPayload> {
  return apiSend<EmailLabelPayload>("/api/email/labels", "POST", body, fallbackMessage);
}
export async function deleteEmailLabelPermanently(
  id: string,
  fallbackMessage?: string,
): Promise<EmailLabelPayload> {
  return apiSend<EmailLabelPayload>(
    "/api/email/labels/" + id + "/permanent",
    "DELETE",
    undefined,
    fallbackMessage,
  );
}
export async function approveEmailLabelProposal(
  id: string,
  body: Record<string, unknown>,
  fallbackMessage?: string,
): Promise<EmailLabelPayload> {
  return apiSend<EmailLabelPayload>(
    `/api/email/labels/proposals/${id}/approve`,
    "PATCH",
    body,
    fallbackMessage,
  );
}
export async function activateEmailLabelPolicy(
  id: string,
  versionId: string,
  fallbackMessage?: string,
): Promise<EmailLabelPayload> {
  return apiSend<EmailLabelPayload>(
    `/api/email/labels/${id}/policy/activate`,
    "POST",
    { versionId },
    fallbackMessage,
  );
}
export async function deleteEmailLabelPolicyVersion(
  id: string,
  versionId: string,
  fallbackMessage?: string,
): Promise<EmailLabelPayload> {
  return apiSend<EmailLabelPayload>(
    `/api/email/labels/${id}/policy`,
    "DELETE",
    { versionId },
    fallbackMessage,
  );
}
export async function startEmailLabelInterpretation(
  id: string,
  body: {
    definition: string;
    counterexamples?: string;
    expectedPendingVersionId: string | null;
    directPolicy?: DirectCategoryPolicy;
  },
): Promise<{ version?: EmailLabelPolicyVersionSummary; error?: string }> {
  return apiSend<{ version?: EmailLabelPolicyVersionSummary; error?: string }>(
    `/api/email/labels/${id}/policy`,
    "POST",
    body,
    "Could not compile interpretation.",
    undefined,
    { lenientSuccess: true },
  );
}
export type CategoryInterpretationPreview<TMessage> = {
  version: EmailLabelPolicyVersionSummary;
  messages: TMessage[];
};
export async function getEmailLabelPolicyPreview<TMessage>(
  id: string,
  versionId: string,
): Promise<{ preview?: CategoryInterpretationPreview<TMessage>; error?: string }> {
  return apiGetLenient<{ preview?: CategoryInterpretationPreview<TMessage>; error?: string }>(
    `/api/email/labels/${id}/policy?versionId=${encodeURIComponent(versionId)}`,
    "Could not load interpretation.",
  );
}
export type DirectPolicySuggestion = {
  kind?: unknown;
  value?: unknown;
  matchCount?: unknown;
  senderExamples?: unknown;
};
export async function requestDirectPolicySuggestions(
  id: string,
  definition: string,
  fallbackMessage: string,
): Promise<DirectPolicySuggestion[]> {
  const payload = await apiSend<{ suggestions?: DirectPolicySuggestion[] }>(
    "/api/email/labels/" + id + "/policy/suggestions",
    "POST",
    { definition },
    fallbackMessage,
  );
  if (!Array.isArray(payload.suggestions)) throw new Error(fallbackMessage);
  return payload.suggestions;
}
