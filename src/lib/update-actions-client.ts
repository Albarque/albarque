import { jsonRequest, requestOutcome, type Outcome } from "./api/outcome";
import type { SharedUpdateAction } from "./shared-update-actions";
import type { ProactiveAction, ProactiveActionState } from "./proactive-actions";
import type { ProactiveDraftJob, ProactiveDraftResult } from "./proactive-draft-jobs";
import type { KnowledgeReviewRevision } from "./memory-reconciliation";
import type { ReviewPacket } from "./server/review-store";
import type { InboxMessageDetail, PendingEmailDraft, ProposedWorkspaceMutation, WorkspaceContact, WorkspacePlan } from "./types";
/**
 * The client's side of the Update action routes (`/api/manager/updates/events/<id>/actions`, the draft
 * job routes, finding dismissal and sources, hide-news): what an Update proposes to do, preparing one
 * action for review, confirming it, and the reply drafts being prepared in the background. Callers say
 * which Update (`eventId`) and which action; nothing here renders anything. Surfaces reach it through
 * `UpdateActionsTransport`.
 */

/** One action prepared for review: its proposal packet, dependencies, and what it would change. */
export type Prepared = {
  sourceChanged?: boolean; latestMessageId?: string; action: ProactiveAction; packet?: ReviewPacket; dependencies?: ReviewPacket[];
  internalDependencies?: ProposedWorkspaceMutation[]; projects?: WorkspacePlan[]; contacts?: WorkspaceContact[];
  suggestedContacts?: Array<{ contact: WorkspaceContact; reason: string }>; draft?: PendingEmailDraft; message?: InboxMessageDetail;
  object?: Record<string, unknown>; timeZone?: string;
  calendarPrevious?: { starts_at: string; ends_at?: string; location?: string } | null;
  calendarConflicts?: Array<{ id: string; title: string; starts_at: string; ends_at: string }>;
};
export type ConfirmActionRequest = {
  actionId: string; expectedUpdatedAt?: string; fields: Record<string, string>;
  expectedKnowledgeRevisions?: KnowledgeReviewRevision[];
  acceptedDependencyProposalIds?: string[]; acceptedMutationIds?: string[]; linkContactId?: string; linkProjectId?: string; updateProject?: boolean;
};
export type ConfirmActionResult = { calendarSync?: Array<{ status: string }> } & Record<string, unknown>;
/** The cited source of a finding, as the source dialog shows it. */
export type FindingSource = { title: string; body: string; changed: boolean };
export type UpdateActionsTransport = {
  /** What the Update proposes (actions and their states), or whether the source changed. */
  state(eventId: string, signal?: AbortSignal): Promise<Outcome<ProactiveActionState & { latestMessageId?: string }>>;
  prepare(eventId: string, actionId: string, signal?: AbortSignal): Promise<Outcome<Prepared & { error?: string }>>;
  confirm(eventId: string, request: ConfirmActionRequest): Promise<Outcome<ConfirmActionResult>>;
  draftJobs: {
    list(signal?: AbortSignal): Promise<Outcome<{ jobs?: ProactiveDraftJob[] }>>;
    enqueue(eventId: string): Promise<Outcome<ProactiveDraftResult>>;
  };
  findings: {
    dismiss(findingId: string): Promise<Outcome<Record<string, unknown>>>;
    source(findingId: string, index: number): Promise<Outcome<FindingSource>>;
  };
  hideNews(messageId: string): Promise<Outcome<Record<string, unknown>>>;
  /** Which proposed actions already exist for these cited sources and published messages. */
  actionState(sources: string[], messages: string[], signal?: AbortSignal): Promise<Outcome<{ actions?: SharedUpdateAction[]; hiddenMessageIds?: string[] }>>;
  /** Adding a ticket or event to the calendar from an email, finding or event. */
  ticketCalendar: {
    read(id: string, kind: "email" | "finding" | "event", options?: { signal?: AbortSignal }): Promise<Outcome<Record<string, unknown>>>;
    save(id: string, kind: "email" | "finding" | "event", request: { endsAt?: string; revision: string; tentative?: true; locale?: string }): Promise<Outcome<Record<string, unknown>>>;
  };
};
const actions = (eventId: string) => "/api/manager/updates/events/" + encodeURIComponent(eventId) + "/actions";
const post = (body: unknown, signal?: AbortSignal): RequestInit => jsonRequest("POST", body, signal ? { signal } : undefined);
/** The production adapter. */
export function createHttpUpdateActions(): UpdateActionsTransport {
  return {
    state: (eventId, signal) => requestOutcome(actions(eventId), { cache: "no-store", signal }),
    prepare: (eventId, actionId, signal) => requestOutcome(actions(eventId), post({ stage: "prepare", actionId }, signal)),
    confirm: (eventId, request) => requestOutcome(actions(eventId), post({ stage: "confirm", ...request })),
    draftJobs: {
      list: async () => ({ok:true, status:200, value:{jobs:[]}}),
      enqueue: eventId => requestOutcome(`/api/manager/updates/events/${encodeURIComponent(eventId)}/draft-jobs`, { method: "POST" }),
    },
    findings: {
      dismiss: findingId => requestOutcome("/api/manager/updates/findings", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: findingId, action: "dismiss" }) }),
      source: (findingId, index) => requestOutcome("/api/manager/updates/findings?id=" + encodeURIComponent(findingId) + "&source=" + index, { cache: "no-store" }),
    },
    actionState: (sources, messages, signal) => requestOutcome("/api/manager/updates/action-state?" + new URLSearchParams({ sources: JSON.stringify(sources), messages: JSON.stringify(messages) }), { cache: "no-store", signal }),
    ticketCalendar: {
      read: (id, kind, options) => requestOutcome("/api/manager/updates/ticket-calendar?" + new URLSearchParams({ id, kind }), { cache: "no-store", ...(options?.signal ? { signal: options.signal } : {}) }),
      save: (id, kind, request) => requestOutcome("/api/manager/updates/ticket-calendar?" + new URLSearchParams({ id, kind }), jsonRequest("POST", request)),
    },
    hideNews: messageId => requestOutcome("/api/manager/updates/hide-news", jsonRequest("POST", { messageId })),
  };
}
