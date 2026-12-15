import type { ReviewOccurrence } from "@/lib/updates-calendar-reconciliation";
export type ScheduleDeletionProposal = {
  occurrence: ReviewOccurrence;
  reason: string;
  evidence: Array<{ sourceId: string; title: string; quote: string; location?: string }>;
  /**
   * What an earlier removal of this date recorded, added when proposals are read back. Never part of
   * the stored proposal, so a saved removal survives closing and reopening the review.
   */
  removal?: "deleted" | "unverified";
};
