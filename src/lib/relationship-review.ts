import type { ReviewPacketSummary, WorkspaceContact } from "./types";
export type RelationshipReview = {
  rootId: string;
  packets: ReviewPacketSummary[];
  contacts: WorkspaceContact[];
  contactReferences?: Record<string,string>;
  mutationRedirects?: Record<string,string>;
  blockedReason?: string;
};
export type RelationshipReviewInput = {
  packets: Array<{ id: string; updatedAt: string; selectedMutationIds: string[]; requiredProposalIds: string[] }>;
  edits: Record<string, Record<string, string>>;
};
