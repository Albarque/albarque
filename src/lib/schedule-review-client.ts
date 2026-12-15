import type { ScheduleDeletionProposal } from "./schedule-deletion-proposals";
/**
 * The client's side of the schedule deletion review route (`/api/manager/updates/schedule-review`):
 * read the saved proposals, re-read the live ones for the selected dates, and remove one occurrence
 * against the revision that was reviewed. Surfaces keep their own wording and state; nothing here
 * renders anything. Surfaces reach it through `ScheduleReviewTransport`.
 */

/** A proposal as the route sees it now: its revision token, and whether the date can still be removed. */
export type LiveScheduleProposal = ScheduleDeletionProposal & { revision?: string; available: boolean };
export type ScheduleRemoval = "deleted" | "unverified";
export type ScheduleReviewTransport = {
  /** The saved proposals for a finding. Throws when they cannot be read. */
  loadSaved(id: string, signal?: AbortSignal): Promise<ScheduleDeletionProposal[]>;
  /** The live state of the selected dates, to check them against what was reviewed. Throws when they cannot be read. */
  loadLive(id: string, eventIds: string[]): Promise<LiveScheduleProposal[]>;
  /**
   * Remove one date against its reviewed revision. Anything that cannot be confirmed is `unverified`
   * (never retried by the caller); a lost response rejects.
   */
  remove(id: string, eventId: string, revision: string): Promise<ScheduleRemoval>;
};
const reviewUrl = (id: string) => "/api/manager/updates/schedule-review?id=" + encodeURIComponent(id);
/** The production adapter: the schedule review route. */
export function createHttpScheduleReview(): ScheduleReviewTransport {
  return {
    async loadSaved(id, signal) {
      const response = await fetch(reviewUrl(id) + "&view=saved", { signal, cache: "no-store" });
      if (!response.ok) throw new Error("unavailable");
      return ((await response.json()) as { proposals: ScheduleDeletionProposal[] }).proposals;
    },
    async loadLive(id, eventIds) {
      const query = new URLSearchParams(eventIds.map(eventId => ["eventId", eventId]));
      const response = await fetch(reviewUrl(id) + "&" + query, { cache: "no-store" });
      if (!response.ok) throw new Error("changed");
      return ((await response.json()) as { proposals: LiveScheduleProposal[] }).proposals;
    },
    async remove(id, eventId, revision) {
      const removed = await fetch(reviewUrl(id), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ eventId, revision }) });
      const value = await removed.json();
      return removed.ok && value.status === "deleted" ? "deleted" : "unverified";
    },
  };
}
