import { jsonRequest, requestOutcome, type Outcome } from "./api/outcome";
import type { WorkspaceTask } from "./types";
import { apiGet, apiSend } from "./api/client";
import type { EmailLabelRefinementProposalResult, EmailTriageFeedback, EmailTriageV2, InboxMessageBody } from "./email-types";
import type { QueuedEmailSend } from "./email-send-queue";
import type { SavedInboxQuery } from "./inbox-query";
import type { MailingListActivity, MailingListsResponse } from "./mailing-lists";
import type { SavedReply, SavedReplyInput } from "./email-saved-replies";
/**
 * The client's side of the email tool routes: label previews and refinements, triage feedback, saved
 * searches, the send queue, mailing lists and sent-conversation status. Failures come back as values
 * (`Outcome`) because each screen words them its own way; `bodyOf` reads the route's own message.
 * Surfaces reach it through `EmailToolsTransport`.
 */

export type RecentLabelPreview = {
  scanned: number;
  matched: number;
  definition: string;
  boundedTo: { days: 30 };
  messages: Array<{ id: string; sender: string; subject: string; receivedAt: string; snippet: string }>;
};
export type LabelApplyResult = { applied: number; appliedMessageIds: string[]; skipped: number };
export type SavedSearch = { id: string; name: string; query: SavedInboxQuery };
export type MailingListAction =
  | { operation: "unsubscribe"; ids: string[] }
  | { operation: "confirm"; id: string; attemptId: string; senderConfirmed: true }
  | { operation: "scan"; accountId: string }
  | { operation: "block_sender"; id: string; blocked: boolean };
export type EmailToolsTransport = {
  labels: {
    previewRecent(labelId: string): Promise<Outcome<{ preview?: RecentLabelPreview; error?: string }>>;
    applyPreview(labelId: string, body: { messageIds: string[]; definition: string }): Promise<Outcome<{ result?: LabelApplyResult; error?: string }>>;
    refinements: {
      pending(labelId: string): Promise<Outcome<{ proposals?: EmailLabelRefinementProposalResult[] }>>;
      propose(labelId: string, body: { instruction: string; sourceMessageId?: string; clientRequestId: string }): Promise<Outcome<{ proposal?: EmailLabelRefinementProposalResult; error?: string }>>;
      decide(labelId: string, proposalId: string, action: "approve" | "reject"): Promise<Outcome<{ proposal?: EmailLabelRefinementProposalResult; error?: string }>>;
    };
  };
  triageFeedback: {
    submit(messageId: string, body: { reason: string; before: unknown; after: unknown; clientRequestId: string }): Promise<Outcome<{ feedback?: EmailTriageFeedback; error?: string }>>;
    decide(messageId: string, feedbackId: string, action: "approve" | "dismiss"): Promise<Outcome<{ feedback?: EmailTriageFeedback; error?: string }>>;
  };
  searches: {
    list(signal?: AbortSignal): Promise<Outcome<{ enabled?: boolean; searches?: SavedSearch[] }>>;
    save(body: { name: string; query: SavedInboxQuery; expectedOwnerId: string }): Promise<Outcome<{ search: { id: string; name: string }; error?: string }>>;
    remove(searchId: string, expectedOwnerId: string): Promise<Outcome<Record<string, unknown>>>;
  };
  /** Saved replies: the owner's reusable reply text, shared or per mailbox. */
  savedReplies: {
    list(signal?: AbortSignal): Promise<Outcome<{ enabled?: boolean; replies?: SavedReply[]; error?: string }>>;
    create(body: SavedReplyInput & { expectedOwnerId: string }): Promise<Outcome<{ reply?: SavedReply; error?: string }>>;
    update(replyId: string, body: SavedReplyInput & { expectedOwnerId: string }): Promise<Outcome<{ reply?: SavedReply; error?: string }>>;
    remove(replyId: string, expectedOwnerId: string): Promise<Outcome<{ deleted?: boolean; error?: string }>>;
  };
  sendQueue: {
    list(signal?: AbortSignal): Promise<Outcome<{ enabled?: boolean; sends?: QueuedEmailSend[] }>>;
    cancel(sendId: string): Promise<Outcome<Record<string, unknown>>>;
    /** Sends a held message now. */
    release(sendId: string): Promise<Outcome<{ send?: QueuedEmailSend }>>;
    /** One send's current state, including a final one the list no longer shows. */
    get(sendId: string, signal?: AbortSignal): Promise<Outcome<{ send?: QueuedEmailSend }>>;
  };
  mailingLists: {
    list(accountId: string | undefined, signal?: AbortSignal): Promise<Outcome<MailingListsResponse>>;
    act(action: MailingListAction): Promise<Outcome<{ results?: Array<{ id: string; status: string; error?: string }> }>>;
    activity(listId: string, offset: number, signal?: AbortSignal): Promise<Outcome<MailingListActivity>>;
    /** A message of the list, body only with remote images hidden. */
    messageBody(messageId: string, signal?: AbortSignal): Promise<Outcome<{ message?: InboxMessageBody }>>;
  };
  /** The sending addresses a reply to a message may use. */
  replySenders(messageId: string, signal?: AbortSignal): Promise<Outcome<{ fromEmail: string | null; senders?: string[]; smtpIdentityId?: string; smtpIdentityIds?: Record<string, string>; warning?: string }>>;
  /** The projects an email can be linked to. Throws when they cannot be read. */
  projectLinks: {
    read(messageId: string, signal?: AbortSignal): Promise<unknown[]>;
    change(messageId: string, body: { from: unknown; to: unknown; locale: string }): Promise<unknown[]>;
  };
  /** Ask the assistant to revise a draft text. Throws `ApiError`. */
  revise(text: string, signal?: AbortSignal, instructions?: string): Promise<{ revision: string }>;
  /** Save a follow-up task for an email. Throws `ApiError`. */
  followUpDate(messageId: string, signal?: AbortSignal): Promise<{ date: string | null }>;
  clearFollowUp(messageId: string, expectedOwnerId: string): Promise<{ taskId: string }>;
  followUpTask(messageId: string, body: { title: string; deadlineDate: string; expectedOwnerId: string }): Promise<{ task: WorkspaceTask }>;
  /** Forwarding setup: the one-time welcome message and the inbound diagnostics log. */
  setup: {
    welcome(): Promise<Outcome<{ ok?: boolean }>>;
    inboundLog(): Promise<Outcome<{ messages: Array<{ id: string; sender: string; subject: string; received_at: string }>; routeKey: string | null }>>;
  };
  /** The triage state of a sent message's conversation. */
  sentConversation: { status(draftId: string, signal?: AbortSignal): Promise<Outcome<{ triage?: EmailTriageV2 | null }>> };
};
const enc = encodeURIComponent;
/** The production adapter. */
export function createHttpEmailTools(): EmailToolsTransport {
  return {
    labels: {
      previewRecent: labelId => requestOutcome(`/api/email/labels/${labelId}/preview`, { method: "POST" }),
      applyPreview: (labelId, body) => requestOutcome(`/api/email/labels/${labelId}/apply-preview`, jsonRequest("POST", body)),
      refinements: {
        pending: labelId => requestOutcome(`/api/email/labels/${labelId}/refinements?status=pending`),
        propose: (labelId, body) => requestOutcome(`/api/email/labels/${labelId}/refinements`, jsonRequest("POST", body)),
        decide: (labelId, proposalId, action) => requestOutcome(`/api/email/labels/${labelId}/refinements/${proposalId}/${action}`, { method: "PATCH" }),
      },
    },
    triageFeedback: {
      submit: (messageId, body) => requestOutcome("/api/email/messages/" + messageId + "/triage-feedback", jsonRequest("POST", body)),
      decide: (messageId, feedbackId, action) => requestOutcome("/api/email/messages/" + messageId + "/triage-feedback/" + feedbackId, jsonRequest("PATCH", { action })),
    },
    searches: {
      list: signal => requestOutcome("/api/email/searches", { signal, cache: "no-store" }),
      save: body => requestOutcome("/api/email/searches", jsonRequest("POST", body)),
      remove: (searchId, expectedOwnerId) => requestOutcome(`/api/email/searches?id=${enc(searchId)}&expectedOwnerId=${enc(expectedOwnerId)}`, { method: "DELETE" }),
    },
    savedReplies: {
      list: signal => requestOutcome("/api/email/saved-replies", { signal, cache: "no-store" }),
      create: body => requestOutcome("/api/email/saved-replies", jsonRequest("POST", body)),
      update: (replyId, body) => requestOutcome(`/api/email/saved-replies/${enc(replyId)}`, jsonRequest("PATCH", body)),
      remove: (replyId, expectedOwnerId) => requestOutcome(`/api/email/saved-replies/${enc(replyId)}?expectedOwnerId=${enc(expectedOwnerId)}`, { method: "DELETE" }),
    },
    sendQueue: {
      list: signal => requestOutcome("/api/email/send-queue", { signal, cache: "no-store" }),
      cancel: sendId => requestOutcome(`/api/email/send-queue/${sendId}`, { method: "DELETE" }),
      release: sendId => requestOutcome(`/api/email/send-queue/${enc(sendId)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "send" }) }),
      get: (sendId, signal) => requestOutcome(`/api/email/send-queue/${enc(sendId)}`, { signal, cache: "no-store" }),
    },
    mailingLists: {
      list: (accountId, signal) => requestOutcome("/api/email/mailing-lists" + (accountId ? "?accountId=" + enc(accountId) : ""), { signal }),
      act: action => requestOutcome("/api/email/mailing-lists", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(action) }),
      activity: (listId, offset, signal) => requestOutcome(`/api/email/mailing-lists/${enc(listId)}/messages?offset=${offset}`, { signal, cache: "no-store" }),
      messageBody: (messageId, signal) => requestOutcome(`/api/email/messages/${enc(messageId)}?view=body&images=hide`, { signal, cache: "no-store" }),
    },
    replySenders: (messageId, signal) => requestOutcome(`/api/email/messages/${enc(messageId)}/manual-draft`, { signal, cache: "no-store" }),
    projectLinks: {
      read: async (messageId, signal) => {
        const response = await fetch("/api/email/messages/" + enc(messageId) + "/project-links", { cache: "no-store", signal });
        if (!response.ok) throw new Error("Project link request failed.");
        return (await response.json()).projects;
      },
      change: async (messageId, body) => {
        const response = await fetch("/api/email/messages/" + enc(messageId) + "/project-links", { cache: "no-store", method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
        if (!response.ok) throw new Error("Project link request failed.");
        return (await response.json()).projects;
      },
    },
    revise: (text, signal, instructions) => apiSend<{ revision: string }>("/api/email/revise", "POST", instructions?.trim() ? { text, instructions: instructions.trim() } : { text }, "Could not revise this message.", { signal }),
    followUpDate: (id, signal) => apiGet("/api/email/messages/" + enc(id) + "/follow-up-task", undefined, { signal, cache: "no-store" }),
    clearFollowUp: (id, expectedOwnerId) => apiSend("/api/email/messages/" + enc(id) + "/follow-up-task", "DELETE", { expectedOwnerId }),
    followUpTask: (messageId, body) => apiSend<{ task: WorkspaceTask }>("/api/email/messages/" + enc(messageId) + "/follow-up-task", "POST", body),
    setup: {
      welcome: () => requestOutcome("/api/email/welcome", jsonRequest("POST", {})),
      inboundLog: () => requestOutcome("/api/email/inbound-log"),
    },
    sentConversation: { status: (draftId, signal) => requestOutcome(`/api/email/conversations/sent/${enc(draftId)}`, { signal, cache: "no-store" }) },
  };
}
