import { actOnProposal } from "./api/approvals";
import { apiGet, apiSend } from "./api/client";
import { jsonRequest, requestOutcome, type Outcome } from "./api/outcome";
import type { RelationshipReview, RelationshipReviewInput } from "./relationship-review";
import type { ReviewPacket } from "./server/review-store";
import type { ReviewPacketSummary } from "./types";
/**
 * The client's side of the proposal review routes: read a proposal, decide it, answer or edit a
 * contact proposal, resolve identity conflicts, decide a duplicate-suggestion group and review a
 * relationship. Surfaces reach it through `ProposalsTransport`; decisions go through
 * `components/today/proposal-decisions`, which adds the follow-ups.
 */

export type RelationshipApproval = {
  packets: Array<{ id: string; updatedAt: string; selectedMutationIds: string[]; requiredProposalIds: string[] }>;
  edits: NonNullable<RelationshipReviewInput["edits"]>;
};
export type ProposalsTransport = {
  /** One proposal as saved now. */
  get(packetId: string): Promise<Outcome<{ proposal: ReviewPacket }>>;
  /**
   * Approve, reject, edit or retire a proposal (`body.action`), refused when it changed since
   * `body.expectedUpdatedAt`. Throws `ApiError`.
   */
  decide(proposalId: string, body: Record<string, unknown>): Promise<{ proposal: ReviewPacketSummary; calendarSync?: Array<{ status: string }> }>;
  /** Answer the clarification question of a contact proposal. */
  answer(packetId: string, body: { mutationId: string; answer: string; expectedUpdatedAt: string; idempotencyKey: string }): Promise<Outcome<{ receipt: { status: string } }>>;
  /** Edit the contact a proposal would create or update. */
  patchContact(packetId: string, body: Record<string, unknown>): Promise<Outcome<{ proposal: ReviewPacket }>>;
  /** Choose, per field, which value to keep. Throws `ApiError` when the proposal has changed. */
  resolveIdentityConflicts(proposalId: string, body: { expectedUpdatedAt: string; choices: Record<string, string> }): Promise<void>;
  suggestionGroups: {
    /** Decide whether grouped suggestions are the same person. Throws `ApiError` on failure. */
    decide(groupId: string, body: Record<string, unknown>): Promise<{ proposalId: string }>;
    reconcile(): Promise<void>;
  };
  relationshipReview: {
    read(proposalId: string): Promise<RelationshipReview>;
    approve(proposalId: string, body: RelationshipApproval): Promise<void>;
  };
};
const enc = encodeURIComponent;
/** The production adapter. */
export function createHttpProposals(): ProposalsTransport {
  return {
    get: packetId => requestOutcome(`/api/proposals/${packetId}`),
    decide: (proposalId, body) => actOnProposal(proposalId, body),
    answer: (packetId, body) => requestOutcome("/api/proposals/" + packetId + "/answer", jsonRequest("POST", body)),
    patchContact: (packetId, body) => requestOutcome(`/api/proposals/${packetId}/contact`, jsonRequest("PATCH", body)),
    resolveIdentityConflicts: async (proposalId, body) => { await apiSend(`/api/proposals/${proposalId}/identity-conflicts`, "POST", body); },
    suggestionGroups: {
      decide: (groupId, body) => apiSend<{ proposalId: string }>(`/api/suggestion-groups/${groupId}`, "POST", body),
      reconcile: async () => { await apiSend("/api/suggestion-groups/reconcile", "POST", {}); },
    },
    relationshipReview: {
      read: proposalId => apiGet<RelationshipReview>(`/api/proposals/${enc(proposalId)}/relationship-review`),
      approve: async (proposalId, body) => { await apiSend(`/api/proposals/${enc(proposalId)}/relationship-review`, "POST", body); },
    },
  };
}
