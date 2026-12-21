import { apiGet, apiSend } from "./api/client";
import { jsonRequest, requestOutcome, type Outcome } from "./api/outcome";
import type { TodayThreadHistory } from "./today-thread";
import type { TodayEmailDraftSuggestion, TodayReviewConversation } from "./today-review-conversation";
import type { WorkspaceTask } from "./types";
import type { CompletedEmailRequest } from "./email-types";
/**
 * The client's side of the Today action routes: opening the conversation of a Today item, finding
 * the original email of an archived item, saving a request as a to-do, reading a task's notes, the
 * AI focus assessment, reading an attached notes file for the Today chat and drafting the reply to a
 * project's conflicting correspondence. Surfaces reach it
 * through `TodayActionsTransport`.
 */

export type TodayActionsTransport = {
  /** The conversation that discusses one Today item. Throws `ApiError`. */
  conversation(target: { kind: string; id: string }, locale: string): Promise<TodayReviewConversation>;
  /** Everything that happened with the correspondence behind a Today item, or `null` when there is no such history. */
  threadHistory(target: { kind: string; id: string }, signal?: AbortSignal): Promise<TodayThreadHistory | null>;
  /** Which of these emails belong to the same correspondence. Emails that stand alone are left out. */
  relatedThreads(emailIds: string[], signal?: AbortSignal): Promise<{ threads: string[][] }>;
  completedEmailRequests(signal?: AbortSignal): Promise<{ requests: CompletedEmailRequest[] }>;
  reopenCompletedEmailRequest(request: CompletedEmailRequest): Promise<void>;
  /** The email an archived delivery key points to. Throws `ApiError` with `fallbackMessage`. */
  archivedEmailSource(key: string, subject: string, fallbackMessage: string, signal?: AbortSignal): Promise<{ messageId: string }>;
  saveRequestAsTask(body: { messageId: string; emailId: string; title: string; notes?: string; deadline?: string | null }): Promise<{ task: WorkspaceTask }>;
  /** The suggested email (subject, recipients, optionally the body) for a Today item. Throws `ApiError`. */
  emailDraftSuggestion(body: { target: unknown; locale: string; subjectOnly?: boolean }, signal?: AbortSignal): Promise<{ suggestion: TodayEmailDraftSuggestion }>;
  taskNote(taskId: string, fallbackMessage: string, signal?: AbortSignal): Promise<{ taskNote: { bodyMd: string } | null }>;
  /** The focus assessment for a day's sources. A failure carries the route's status and public `code`. */
  focus(body: { day: string; locale: string; timeZone: string; sources: unknown }, signal?: AbortSignal): Promise<Outcome<Record<string, unknown>>>;
  /** Read an attached notes file into text for the Today chat. */
  readChatNotes(file: File): Promise<Outcome<{ filename?: string; text?: string }>>;
  /** Draft the reply to a project's conflicting email. Throws when the route answers with an error. */
  projectConflictDraft(projectId: string, messageId: string): Promise<{ messageId: string }>;
};
/** The production adapter. */
export function createHttpTodayActions(): TodayActionsTransport {
  return {
    conversation: (target, locale) => apiSend<TodayReviewConversation>("/api/today/conversation?" + new URLSearchParams({ kind: target.kind, id: target.id }), "POST", { target, locale }),
    threadHistory: async () => null,
    relatedThreads: async () => ({threads:[]}),
    completedEmailRequests: async () => ({requests:[]}),
    reopenCompletedEmailRequest: async request => {
      await apiSend(`/api/email/messages/${encodeURIComponent(request.id)}/triage`, "PATCH", {
        disposition: "inbox", queue: request.queue, expectedUpdatedAt: request.updatedAt,
        reason: "User reopened the email request.",
      }, "Could not reopen the request.");
    },
    archivedEmailSource: (key, subject, fallbackMessage, signal) => apiGet<{ messageId: string }>("/api/email/messages/source?" + new URLSearchParams({ key, subject }), fallbackMessage, { signal }),
    saveRequestAsTask: async body => apiSend<{ task: WorkspaceTask }>("/api/manager/updates/todos", "POST", body),
    emailDraftSuggestion: (body, signal) => apiSend("/api/today/conversation/email-draft", "POST", body, undefined, { signal }),
    taskNote: (taskId, fallbackMessage, signal) => apiGet(`/api/tasks/${encodeURIComponent(taskId)}`, fallbackMessage, { signal }),
    focus: (body, signal) => requestOutcome("/api/today/focus", jsonRequest("POST", body, { signal })),
    readChatNotes: file => {
      const form = new FormData(); form.set("file", file);
      return requestOutcome("/api/today/chat/notes", { method: "POST", body: form });
    },
    projectConflictDraft: async (projectId, messageId) => {
      const response = await fetch(`/api/projects/${projectId}/conflict-draft`, {
        method: "POST", headers: {"content-type":"application/json"},
        body: JSON.stringify({messageId}),
      });
      if (!response.ok) throw new Error();
      return await response.json() as { messageId: string };
    },
  };
}
