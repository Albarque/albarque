import type { EmailDraftSignature, EmailDraftingPreferences, EmailRecipientSuggestion, PendingEmailDraft } from "@/lib/types";
import { invalidateMailboxCaches } from "../mailbox-cache";
import { ApiError, apiGet, apiGetOrNull, apiSend } from "./client";
import type { QueuedEmailSend } from "../email-send-queue";
import { EMAIL_SEND_QUEUED_EVENT, type EmailSendEventDetail, type QueuedDraftSendOptions } from "../email-send-events";
export type EmailDraftRevision = {
  revision: number;
  body: string;
  summary: string;
  actionItems: string[];
  reason: "initial" | "thread_reply" | "manual_revise" | "queue_change" | "regeneration";
  createdAt: string;
};
export type ComposeContextResponse = {
  signature?: EmailDraftSignature;
  recipients?: EmailRecipientSuggestion[];
};
export async function listMailboxDrafts(
  mailbox: "drafts" | "sent",
): Promise<PendingEmailDraft[]> {
  const payload = await apiGet<{ drafts?: PendingEmailDraft[] }>(
    `/api/email/drafts?mailbox=${mailbox}`,
    "Could not load mail.",
  );
  if (!Array.isArray(payload.drafts)) throw new Error("Could not load mail.");
  return payload.drafts;
}
export async function getStandaloneDraft(id: string): Promise<PendingEmailDraft | null> {
  try { return (await apiGet<{ draft: PendingEmailDraft }>(`/api/email/drafts/${id}`, "Could not load the saved draft.", { cache: "no-store" })).draft; }
  catch (error) { if (error instanceof ApiError && error.status === 404) return null; throw error; }
}
export async function getEmailDraftSnapshot(id: string): Promise<PendingEmailDraft | null> {
  return (await apiGet<{ draft: PendingEmailDraft | null }>(`/api/email/drafts/${id}/snapshot`, "Could not read draft.", { cache: "no-store" })).draft;
}
/** Create a draft, or patch the existing one when `existingId` is set. */
export async function upsertComposeDraft(
  existingId: string | undefined,
  body: Record<string, unknown>,
): Promise<{ draft?: PendingEmailDraft }> {
  const result = await apiSend<{ draft?: PendingEmailDraft }>(
    existingId ? `/api/email/drafts/${existingId}` : "/api/email/drafts",
    existingId ? "PATCH" : "POST",
    body,
    "Could not save draft.",
  );
  invalidateMailboxCaches();
  return result;
}
export async function patchEmailDraft(
  id: string,
  body: Record<string, unknown>,
  fallbackMessage?: string,
): Promise<void> {
  await apiSend(`/api/email/drafts/${id}`, "PATCH", body, fallbackMessage);
  invalidateMailboxCaches();
}
export async function deleteEmailDraft(id: string): Promise<void> {
  await apiSend(`/api/email/drafts/${id}`, "DELETE", undefined, "Could not delete draft.");
  invalidateMailboxCaches();
}
export async function sendEmailDraft(
  id: string,
  fallbackMessage = "Could not send email.",
  body?: Record<string, unknown>,
  options: QueuedDraftSendOptions = {},
): Promise<{ sentAt?: string; queuedSend?: QueuedEmailSend; calendarSync?: Array<{ status: string }> }> {
  try {
    // A calendar reply sent at once also reports each followed event's mirror outcome.
    const result = await apiSend<{ sentAt?: string; queuedSend?: QueuedEmailSend; ownerId?: string; calendarSync?: Array<{ status: string }> }>(`/api/email/drafts/${id}/send`, "POST", body, fallbackMessage);
    if (!result.queuedSend) return result;
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent<EmailSendEventDetail>(EMAIL_SEND_QUEUED_EVENT, {
        detail: { send: result.queuedSend, ownerId: result.ownerId, onUndo: options.onUndo },
      }));
    }
    // A caller that resolves on queueing follows the outcome through
    // `om-email-send-settled` from the send-safety provider instead of blocking here.
    if (body?.scheduledAt || options.resolveWhenQueued) return result;
    // A queued response is not a sent receipt. Existing callers only finish
    // their approval flow after the durable worker confirms provider acceptance.
    for (let check = 0; check < 90; check++) {
      const { send } = await apiGet<{ send: QueuedEmailSend }>(`/api/email/send-queue/${result.queuedSend.id}`, "Could not confirm sending. Check pending sends before trying again.", { cache: "no-store" });
      if (send.state === "completed") return { sentAt: send.completedAt ?? undefined };
      if (send.state === "cancelled") throw new Error("Sending cancelled. Your draft is saved.");
      if (send.state === "failed") throw new Error("Sending failed. Your draft is saved; review it before trying again.");
      if (send.state === "unknown") throw new Error("Send result pending confirmation. Do not resend; check Sent first.");
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    throw new Error("The email is still queued or processing. Check pending sends and Sent; do not send again.");
  } finally {
    // An uncertain provider outcome also changes the server-side draft state.
    invalidateMailboxCaches();
    if (typeof window !== "undefined") window.dispatchEvent(new Event("om-email-send-status-needed"));
  }
}
export async function regenerateEmailDraft(
  id: string,
  body: Record<string, unknown>,
  fallbackMessage = "Regenerate failed",
): Promise<void> {
  await apiSend(`/api/email/drafts/${id}/regenerate`, "POST", body, fallbackMessage);
  invalidateMailboxCaches();
}
/**
 * Load the revision history of a draft. Mirrors the previous inline behavior
 * of surfacing the HTTP status text when the request fails.
 */
export async function listDraftRevisions(id: string): Promise<EmailDraftRevision[]> {
  const response = await fetch(`/api/email/drafts/${id}/revisions`);
  if (!response.ok) {
    const status = typeof response.status === "number" ? response.status : 0;
    throw new ApiError(status, response.statusText ?? "");
  }
  const payload = (await response.json()) as { revisions?: EmailDraftRevision[] };
  return payload.revisions ?? [];
}
export async function uploadDraftAttachment(
  draftId: string,
  file: File,
): Promise<NonNullable<PendingEmailDraft["attachments"]>[number]> {
  const form = new FormData();
  form.set("file", file);
  const response = await fetch(`/api/email/drafts/${draftId}/attachments`, { method: "POST", body: form });
  if (response.status === 413) throw new ApiError(413, `“${file.name}” exceeds the server’s single-file upload limit.`);
  const payload = (await response.json().catch(() => ({}))) as {
    attachment?: NonNullable<PendingEmailDraft["attachments"]>[number];
    error?: string;
  };
  if (!response.ok) throw new ApiError(response.status, payload.error ?? "Could not upload attachment.");
  if (!payload.attachment) throw new ApiError(response.status, payload.error ?? "Could not upload attachment.");
  invalidateMailboxCaches();
  return payload.attachment;
}
export async function deleteDraftAttachment(
  draftId: string,
  attachmentId: string,
): Promise<void> {
  await apiSend(
    `/api/email/drafts/${draftId}/attachments/${attachmentId}`,
    "DELETE",
    undefined,
    "Could not remove attachment.",
  );
  invalidateMailboxCaches();
}
/**
 * Best-effort compose context (signature + recipient suggestions). Returns
 * `null` when the request fails, matching the previous silent fallbacks.
 */
export async function getComposeContext(
  options: { query?: string; emails?: string[]; accountId?: string; recipientLookup?: "prefetch" | "search"; signatureOnly?: boolean; signal?: AbortSignal } = {},
): Promise<ComposeContextResponse | null> {
  const params = new URLSearchParams();
  if (options.accountId) params.set("accountId", options.accountId);
  if (options.query) params.set("q", options.query);
  if (options.recipientLookup) params.set("recipients", options.recipientLookup);
  if (options.signatureOnly) params.set("signatureOnly", "1");
  for (const email of options.emails ?? []) if (email) params.append("email", email);
  return apiGetOrNull<ComposeContextResponse>(
    `/api/email/compose-context${params.size ? `?${params.toString()}` : ""}`,
    { lenientSuccess: true, ...(options.signal ? { init: { signal: options.signal } } : {}) },
  );
}
export async function saveAccountSignature(
  accountId: string,
  signature: EmailDraftSignature,
  localized?: { language: string; languageOverrides?: EmailDraftingPreferences["languageOverrides"] },
): Promise<void> {
  const { closingPhrase, signatureName, signatureText } = signature;
  const fields = { closingPhrase, signatureName, ...(signatureText !== undefined ? { signatureText } : {}) };
  const draftingOverrides = localized ? { languageOverrides: {
    ...localized.languageOverrides,
    [localized.language]: { ...localized.languageOverrides?.[localized.language], ...fields },
  } } : fields;
  await apiSend(`/api/email/accounts/${accountId}`, "PATCH", { draftingOverrides }, "Could not save this account's signature.");
}
