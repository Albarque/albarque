import type { EmailMessageCommand, InboxMessageBody, InboxMessageDetail, InboxMessageListItem, InboxMessageListResponse, PendingEmailDraft, RoutedEmailMessage } from "@/lib/types";
import type { SenderImageException } from "@/lib/email-types";
import { invalidateMailboxCaches } from "../mailbox-cache";
import { invalidateClientResourcesByPrefix } from "../client-resource-cache";
import { announceChange } from "../change-events";
import type { CalendarInviteRsvp, EmailCalendarInviteView } from "../email-calendar-invite";
import { apiGet, apiGetLenient, apiSend, ApiError, conditionalFetch } from "./client";
export type WorkQueueLane = "active" | "deferred" | "done" | "waiting";
/**
 * The four parallel work-queue lane queries collapse into this one function;
 * each lane maps to exactly one canonical query string.
 */
const WORK_QUEUE_LANE_QUERY: Record<WorkQueueLane, string> = {
  active: "work_queue=active&limit=50",
  deferred: "work_queue=deferred&limit=50",
  done: "work_queue=done&limit=50",
  waiting: "view=waiting&work_queue=active&limit=50",
};
export async function listWorkQueueMessages(
  lane: "waiting",
): Promise<InboxMessageListItem[]>;
export async function listWorkQueueMessages(
  lane: Exclude<WorkQueueLane, "waiting">,
): Promise<RoutedEmailMessage[]>;
export async function listWorkQueueMessages(
  lane: WorkQueueLane,
): Promise<Array<RoutedEmailMessage | InboxMessageListItem>> {
  const payload = await apiGetLenient<{
    messages?: Array<RoutedEmailMessage | InboxMessageListItem>;
  }>(`/api/email/messages?${WORK_QUEUE_LANE_QUERY[lane]}`);
  return payload.messages ?? [];
}
export type EmailMessageListResult = Partial<InboxMessageListResponse> & {
  error?: string;
};
/**
 * Query the messages endpoint with a caller-built query string (inbox views,
 * trash, ...). Never throws for HTTP status and tolerates broken bodies —
 * callers keep their own exact checks (the inbox cache prefers the server's
 * error field; trash empties on a hardcoded message). `init` is forwarded to
 * fetch only when a second argument is passed (fetch arity is observable in
 * tests; the inbox cache always passed one, possibly undefined).
 */
export async function queryEmailMessages(
  params: URLSearchParams,
  init?: RequestInit,
): Promise<{ ok: boolean; payload: EmailMessageListResult }> {
  const url = `/api/email/messages?${params.toString()}`;
  const response =
    arguments.length >= 2 ? await conditionalFetch(url, init) : await conditionalFetch(url);
  const payload = (await response
    .json()
    .catch(() => ({}))) as EmailMessageListResult;
  return { ok: response.ok, payload };
}
/**
 * Load one message detail. Throws with `missingMessage` when the response is
 * ok but carries no message, mirroring the previous inline checks.
 */
export async function getEmailMessageDetail(
  id: string,
  fallbacks: { request: string; missingMessage: string },
  init?: RequestInit,
): Promise<InboxMessageDetail> {
  return fetchEmailMessage<InboxMessageDetail>(id, "", fallbacks, init);
}
/** One earlier page of a message's conversation (`offset` is the previous page's `nextOffset`). */
export function getEmailThreadPage(
  id: string,
  query: { offset: number; images?: "show" | "hide" },
  fallbacks: { request: string; missingMessage: string },
  init?: RequestInit,
): Promise<InboxMessageDetail> {
  return fetchEmailMessage<InboxMessageDetail>(id, `?thread_offset=${query.offset}${query.images ? `&images=${query.images}` : ""}`, fallbacks, init);
}
/** "Always show images from this sender", for the sender of this message. */
export async function alwaysShowSenderImages(id: string, fallback: string): Promise<{ sender: string }> {
  const response = await fetch(`/api/email/messages/${encodeURIComponent(id)}/sender-images`, { method: "POST" });
  const payload = (await response.json().catch(() => ({}))) as { sender?: string; error?: string };
  if (!response.ok || !payload.sender) throw new ApiError(response.status, payload.error ?? fallback);
  invalidateClientResourcesByPrefix("email-message-detail:");
  return { sender: payload.sender };
}
export async function listSenderImageExceptions(fallback: string, init?: { signal?: AbortSignal }): Promise<SenderImageException[]> {
  const response = await fetch("/api/email/senders/remote-images", { cache: "no-store", ...init });
  const payload = (await response.json().catch(() => ({}))) as { exceptions?: SenderImageException[]; senders?: string[]; error?: string };
  if (!response.ok) throw new ApiError(response.status, payload.error ?? fallback);
  if (Array.isArray(payload.exceptions)) return payload.exceptions;
  if (Array.isArray(payload.senders)) return payload.senders.map(address => ({ address, addedAt: null }));
  throw new ApiError(response.status, fallback);
}
export function removeSenderImageException(address: string, fallback: string): Promise<void> {
  return deleteSenderImageExceptions({ address }, fallback);
}
export function removeSenderImageExceptions(addresses: readonly string[], fallback: string): Promise<void> {
  return deleteSenderImageExceptions({ addresses }, fallback);
}
async function deleteSenderImageExceptions(body: { address: string } | { addresses: readonly string[] }, fallback: string): Promise<void> {
  const response = await fetch("/api/email/senders/remote-images", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const payload = (await response.json().catch(() => ({}))) as { error?: string };
    throw new ApiError(response.status, payload.error ?? fallback);
  }
  invalidateClientResourcesByPrefix("email-message-detail:");
}
/** "Read mail from this sender with AI", for the sender of this message. */
export async function readSenderWithAi(id: string, fallback: string): Promise<{ sender: string; retriaged: boolean }> {
  const response = await fetch(`/api/email/messages/${encodeURIComponent(id)}/sender-ai`, { method: "POST" });
  const payload = (await response.json().catch(() => ({}))) as { sender?: string; retriaged?: boolean; error?: string };
  if (!response.ok || !payload.sender) throw new ApiError(response.status, payload.error ?? fallback);
  return { sender: payload.sender, retriaged: payload.retriaged === true };
}
/** Senders whose bulk mail is read with AI. */
export async function listReadWithAiSenders(fallback: string): Promise<string[]> {
  const response = await fetch("/api/email/senders/read-with-ai", { cache: "no-store" });
  const payload = (await response.json().catch(() => ({}))) as { senders?: string[]; error?: string };
  if (!response.ok || !Array.isArray(payload.senders)) throw new ApiError(response.status, payload.error ?? fallback);
  return payload.senders;
}
/** Stop reading a sender's mail with AI. */
export async function stopReadingSenderWithAi(address: string, fallback: string): Promise<void> {
  const response = await fetch(`/api/email/senders/read-with-ai?address=${encodeURIComponent(address)}`, { method: "DELETE" });
  if (!response.ok) {
    const payload = (await response.json().catch(() => ({}))) as { error?: string };
    throw new ApiError(response.status, payload.error ?? fallback);
  }
}
export function getEmailMessageBody(
  id: string,
  fallbacks: { request: string; missingMessage: string },
  init?: RequestInit,
): Promise<InboxMessageBody> {
  return fetchEmailMessage<InboxMessageBody>(id, "?view=body", fallbacks, init);
}
/** Calendar invites parsed from a message, for the invite card (an empty list when it has none). */
export async function getEmailMessageCalendarInvites(
  id: string,
  fallbackMessage: string,
  init?: RequestInit,
): Promise<EmailCalendarInviteView[]> {
  const payload = await apiGet<{ invites?: EmailCalendarInviteView[] }>(
    `/api/email/messages/${encodeURIComponent(id)}/calendar-invites`,
    fallbackMessage,
    init,
  );
  return Array.isArray(payload.invites) ? payload.invites : [];
}
function calendarInvitePath(messageId: string, inviteId: string) {
  return `/api/email/messages/${encodeURIComponent(messageId)}/calendar-invites/${encodeURIComponent(inviteId)}`;
}
/**
 * Prepares the reply to an invite (step 7d). Nothing is sent yet: the caller sends the returned
 * draft through the send queue, which shows Undo.
 */
export function prepareEmailCalendarInviteResponse(
  messageId: string,
  inviteId: string,
  response: CalendarInviteRsvp,
  expectedInviteRevision: string,
  fallbackMessage: string,
): Promise<{ draftId: string; updatedAt: string }> {
  return apiSend(calendarInvitePath(messageId, inviteId), "POST", { action: "respond", response, expectedInviteRevision }, fallbackMessage);
}
/** Removes the Albarque calendar item of a cancelled invite. */
export function removeEmailCalendarInviteFromCalendar(
  messageId: string,
  inviteId: string,
  fallbackMessage: string,
): Promise<{ removed: number }> {
  return apiSend(calendarInvitePath(messageId, inviteId), "POST", { action: "remove_from_calendar" }, fallbackMessage);
}
async function fetchEmailMessage<T>(
  id: string,
  suffix: string,
  fallbacks: { request: string; missingMessage: string },
  init?: RequestInit,
): Promise<T> {
  const url = `/api/email/messages/${encodeURIComponent(id)}${suffix}`;
  // fetch arity is observable in tests: only pass init when defined.
  const response = init !== undefined ? await conditionalFetch(url, init) : await conditionalFetch(url);
  const payload = (await response.json().catch(() => ({}))) as {
    message?: T;
    error?: string;
  };
  if (!response.ok) {
    throw new ApiError(response.status, payload.error ?? fallbacks.request);
  }
  if (!payload.message) {
    throw new ApiError(response.status, payload.error ?? fallbacks.missingMessage);
  }
  return payload.message;
}
export async function runEmailMessageCommand<TMessage = unknown>(
  id: string,
  command: EmailMessageCommand,
  expectedUpdatedAt: string | undefined,
  fallbackMessage?: string,
  expectedConversationHeadId?: string,
  until?: string,
): Promise<{ message?: TMessage; error?: string }> {
  const result = await apiSend<{ message?: TMessage; error?: string }>(
    `/api/email/messages/${id}/commands`,
    "POST",
    { command, expectedUpdatedAt, expectedConversationHeadId, conversation: true, ...(until ? { until } : {}) },
    fallbackMessage,
    undefined,
    { lenientSuccess: true },
  );
  if (result.message && typeof window !== "undefined") announceChange("emailConversation");
  return result;
}
export async function markEmailMessageOpened(id: string): Promise<{ openedAt: string }> {
  const response = await fetch(`/api/email/messages/${id}/open`, { method: "POST" });
  if (!response.ok) throw new ApiError(response.status, "Could not mark email opened.");
  const result = await response.json() as { openedAt: string };
  if (typeof window !== "undefined") announceChange("emailRead");
  return result;
}
export type BulkMessageActionBody = {
  action: string;
  messageIds?: string[];
  filter?: unknown;
  excludedMessageIds?: string[];
  confirmed?: boolean;
  /** Snooze end time for the `snooze` action. */
  until?: string;
  /** The category for the `add_category` and `remove_category` actions. */
  labelId?: string;
};
export type BulkMessageActionResult = {
  updatedCount?: number;
  updated?: string[];
  skipped?: string[];
  errors?: Array<{ messageId: string; error: string }>;
};
export async function runBulkMessageAction(
  body: BulkMessageActionBody,
): Promise<BulkMessageActionResult> {
  const result = await apiSend<BulkMessageActionResult>(
    "/api/email/messages/bulk",
    "POST",
    body,
    "Bulk action failed.",
  );
  if (typeof window !== "undefined" && (result.updatedCount ?? result.updated?.length ?? 0) > 0) {
    announceChange(body.action === "mark_read" || body.action === "mark_unread" ? "emailRead" : "emailConversation");
  }
  return result;
}
/** Put an email back in an Inbox queue, as restoring a settled Today request does. Throws `ApiError`. */
export async function reopenEmailInQueue(id: string, queue: "needs_reply" | "to_do"): Promise<void> {
  await apiSend(`/api/email/messages/${id}/triage`, "PATCH", { disposition: "inbox", queue }, "Could not restore the email.");
}
/** Done mail, one row per conversation, newest first. Throws `ApiError` with `fallback`. */
export function listDoneEmailConversations(
  limit: number,
  fallback: string,
  init: { signal?: AbortSignal },
): Promise<{ messages?: InboxMessageListItem[] }> {
  return apiGet<{ messages?: InboxMessageListItem[] }>(`/api/email/messages?workflow=done&conversations=true&limit=${limit}`, fallback, init);
}
export async function saveManualDraft(
  id: string,
  body: {
    suggestedReply: string;
    hasAttachments?: boolean;
    subject: string;
    expectedFromEmail?: string;
    fromEmail?: string;
    smtpIdentityId?: string;
    toEmails: string[];
    ccEmails: string[];
    bccEmails: string[];
    replyMode: string;
    composeSignature?: unknown;
  },
): Promise<{ draft?: PendingEmailDraft; error?: string }> {
  const result = await apiSend<{ draft?: PendingEmailDraft; error?: string }>(
    `/api/email/messages/${id}/manual-draft`,
    "POST",
    body,
    "Could not save manual draft.",
  );
  invalidateMailboxCaches();
  return result;
}
type ForwardInput = {
  fromEmail?: string;
  smtpIdentityId?: string;
  toEmails: string[];
  ccEmails: string[];
  bccEmails: string[];
  note: string;
  composeSignature?: unknown;
  expectedUpdatedAt?: string;
};
export async function saveForwardDraft(id: string, body: ForwardInput): Promise<PendingEmailDraft> {
  const { draft } = await apiSend<{ draft: PendingEmailDraft }>(
    `/api/email/messages/${id}/forward`,
    "POST",
    { ...body, saveDraft: true },
    "Could not save forward draft.",
  );
  invalidateMailboxCaches();
  return draft;
}
/** Deletes mail in Trash or Spam for good, here and in its mailbox. */
export async function deleteMessagesForever(
  input: { messageIds: string[] } | { emptyTrash: true },
  fallbackMessage: string,
): Promise<{ deleted: number; skipped: number }> {
  const response = await fetch("/api/email/messages/delete-forever", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  const payload = (await response.json().catch(() => ({}))) as { deleted?: number; skipped?: number; error?: string };
  if (!response.ok) throw new ApiError(response.status, payload.error ?? fallbackMessage);
  invalidateMailboxCaches();
  announceChange("emailConversation");
  return { deleted: payload.deleted ?? 0, skipped: payload.skipped ?? 0 };
}
