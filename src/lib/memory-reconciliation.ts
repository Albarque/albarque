import type { CanonicalMemoryEntry } from "./types";
export type KnowledgeReviewRevision = { id: string; revision: number };
export function knowledgeReviewRevisions(entries: ReadonlyArray<Pick<CanonicalMemoryEntry, "id" | "revision" | "status">> = []): KnowledgeReviewRevision[] {
  return entries.flatMap(({ id, revision, status }) =>
    status === "suggested" && revision !== undefined ? [{ id, revision }] : []);
}
export type MemoryReconciliationPlan = {
  kind: "covered" | "merge" | "update" | "conflict";
  suggestionIds: string[];
  targetIds: string[];
  title: string;
  bodyMd: string;
  reason: string;
};
