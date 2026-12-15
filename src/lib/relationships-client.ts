import { apiGet, apiSend } from "./api/client";
import { jsonRequest, requestOutcome, type Outcome } from "./api/outcome";
import type { RelationshipTag, RelationshipTagSuggestion, WorkspaceContact, WorkspaceObjectDetailContext } from "./types";
import type { RelationshipProjectSummary } from "./types";
import type { PersonSuggestion } from "./relationship-people-suggestions";
/**
 * The client's side of the relationship routes: a person or organization with its detail, edits to
 * its emails, color and follow-up, its update history, avatar, tags, the graph and the directory's
 * linked activity. Surfaces reach it through `RelationshipsTransport`.
 */

export type RelationshipDetailResponse = {
  relationship: WorkspaceContact;
  detail: WorkspaceObjectDetailContext;
  members?: WorkspaceContact[];
  parentOrganization?: WorkspaceContact;
  childOrganizations?: WorkspaceContact[];
  relatedContacts?: Array<{ contactId: string; contactLabel: string; sharedConversations: number }>;
  relatedProjects?: RelationshipProjectSummary[];
};
export type RelationshipUpdate = {
  id: string; automatic: boolean; reason: string; createdAt: string; undoneAt?: string; canUndo: boolean;
  before: Record<string, string>; after: Record<string, string>; sources: Array<{ kind: string; id: string }>;
};
export type RelationshipsTransport = {
  detail(contactId: string): Promise<Outcome<RelationshipDetailResponse & { error?: string }>>;
  patchEmail(contactId: string, body: { emailAction: "add" | "primary" | "remove"; email: string }): Promise<Outcome<Record<string, unknown>>>;
  patchColor(contactId: string, color: string | null): Promise<void>;
  patchFollowUp(contactId: string, followUpDate: string | null): Promise<void>;
  history: {
    list(contactId: string): Promise<Outcome<{ events: RelationshipUpdate[] }>>;
    undo(contactId: string, auditEventId: string): Promise<Outcome<Record<string, unknown>>>;
  };
  avatar: {
    choose(contactId: string, action: "automatic" | "initials"): Promise<Outcome<{ available?: boolean }>>;
    /** Upload an image file as the avatar. */
    upload(contactId: string, file: File): Promise<Outcome<Record<string, unknown>>>;
  };
  graph(signal?: AbortSignal): Promise<Outcome<Record<string, unknown>>>;
  /** Linked activity by contact, for the directory. Throws `ApiError`. */
  activity(): Promise<{ activityByContact: Record<string, unknown[]> }>;
  tags: {
    list(signal?: AbortSignal): Promise<{ tags: RelationshipTag[]; suggestions: RelationshipTagSuggestion[] }>;
    create(label: string, contactId: string): Promise<void>;
    add(contactId: string, tagId: string): Promise<void>;
    remove(contactId: string, tagId: string): Promise<void>;
  };
  /** People the owner writes to, to add as Relationships. Throws `ApiError`. */
  suggestions: {
    list(signal?: AbortSignal): Promise<{ suggestions: PersonSuggestion[] }>;
    /** Save the ticked people, forget the dismissed ones, or undo an add. */
    decide(body: { add?: Array<{ email: string; name?: string }>; dismiss?: string[]; undo?: string }): Promise<{
      added?: number;
      dismissed?: number;
      /** The Relationships this add saved. */
      contacts?: WorkspaceContact[];
      /** Ticked people whose name matches a saved person with no address; not saved. */
      nameMatches?: Array<{ email: string; name: string; contactId: string; contactLabel: string }>;
      undoToken?: string;
      undone?: boolean;
      /** Why an undo was refused: already undone, or a saved person was changed since. */
      reason?: "already_undone" | "changed";
    }>;
  };
};
const contact = (id: string) => `/api/relationships/${id}`;
const enc = encodeURIComponent;
/** The production adapter. */
export function createHttpRelationships(): RelationshipsTransport {
  return {
    detail: contactId => requestOutcome(contact(contactId)),
    patchEmail: (contactId, body) => requestOutcome(contact(contactId), jsonRequest("PATCH", body)),
    patchColor: async (contactId, color) => { await apiSend(contact(contactId), "PATCH", { color }, "Could not save color."); },
    patchFollowUp: async (contactId, followUpDate) => { await apiSend(contact(contactId), "PATCH", { nextFollowUpAt: followUpDate }, "Could not save follow-up."); },
    history: {
      list: contactId => requestOutcome(contact(contactId) + "/history"),
      undo: (contactId, auditEventId) => requestOutcome(contact(contactId) + "/history", jsonRequest("POST", { auditEventId })),
    },
    avatar: {
      choose: (contactId, action) => requestOutcome(contact(enc(contactId)) + "/avatar", jsonRequest("POST", { action })),
      upload: (contactId, file) => requestOutcome(contact(enc(contactId)) + "/avatar", { method: "POST", headers: { "Content-Type": file.type }, body: file }),
    },
    graph: signal => requestOutcome("/api/relationships/graph", { signal }),
    activity: () => apiGet("/api/relationships?view=activity"),
    tags: {
      list: signal => apiGet("/api/relationships/tags", undefined, { signal }),
      create: async (label, contactId) => { await apiSend("/api/relationships/tags", "POST", { label, contactId }, "Could not save tag."); },
      add: async (contactId, tagId) => { await apiSend(contact(contactId) + "/tags", "POST", { tagId }, "Could not add tag."); },
      remove: async (contactId, tagId) => { await apiSend(contact(contactId) + "/tags", "DELETE", { tagId }, "Could not remove tag."); },
    },
    suggestions: {
      list: signal => apiGet("/api/relationships/suggestions", undefined, { signal }),
      decide: body => apiSend("/api/relationships/suggestions", "POST", body, "Could not save these people."),
    },
  };
}
