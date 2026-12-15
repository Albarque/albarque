import type { CalendarComparison } from "./manual-calendar-consistency";
import type { CalendarMergePreview } from "./calendar-merge-preview";
import { announceChange } from "./change-events";
/**
 * The client's side of the calendar review route (`/api/manager/updates/calendar-review`):
 * how to read a review, prepare a combined event, and record a decision. The route carries four
 * operations on one URL, each with its own body and revision tokens; callers say what they want
 * (through `CalendarReviewTransport`, obtained from the product transport) and keep their own
 * wording and state. Nothing here renders anything.
 */

export type CalendarReview = { comparison: CalendarComparison; revision: string; dismissed: boolean; resolution?: string };
/** A combined-event preview, fenced by the revision it was prepared against. */
export type PreparedMerge = CalendarReview & { preview: CalendarMergePreview; previewKey: string; previewRevision: string };
export type ColorDecision = "apply_color" | "keep_color";
export type ColorStatus = "color_applied" | "color_kept";
export type MergeDecision = "apply" | "keep_both";
const reviewUrl = (id: string) => "/api/manager/updates/calendar-review?id=" + encodeURIComponent(id);
const post = (id: string, body: unknown, signal?: AbortSignal) => fetch(reviewUrl(id), {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), ...(signal ? { signal } : {}),
});
/** A failed decision: the review moved on (`changed`), or the result cannot be confirmed (`unavailable`). */
export class CalendarReviewError extends Error {
  constructor(readonly kind: "changed" | "unavailable") { super(kind); }
}
/** What surfaces ask of the calendar review, whatever answers it (the route, or the Guidance example). */
export type CalendarReviewTransport = {
  /** A color finding, checked against the live event and the saved scheme. Throws for anything else. */
  loadColor(id: string, signal?: AbortSignal): Promise<CalendarReview>;
  /**
   * Record a color decision against the revision that was reviewed. The provider may have saved the
   * change even when this throws, so callers must not retry on their own.
   */
  decideColor(id: string, action: ColorDecision, revision: string): Promise<ColorStatus>;
  /** Ask for a combined event for duplicate entries: already resolved, or a preview to review. */
  prepareMerge(id: string, locale: string, signal?: AbortSignal): Promise<{ resolution: string } | { review: PreparedMerge }>;
  /** Combine into the previewed event, or keep both. The reviewed preview and its tokens travel with the decision. */
  decideMerge(id: string, action: MergeDecision, review: PreparedMerge): Promise<{ status?: string }>;
};
/** The production adapter: the calendar review route. */
export function createHttpCalendarReview(): CalendarReviewTransport {
  return {
    async loadColor(id, signal) {
      const response = await fetch(reviewUrl(id), { signal, cache: "no-store" });
      const review: CalendarReview = await response.json();
      if (!response.ok || review.comparison?.kind !== "color") throw new CalendarReviewError("unavailable");
      return review;
    },
    async decideColor(id, action, revision) {
      const response = await post(id, { action, revision });
      const result = await response.json();
      if (!response.ok || !["color_applied", "color_kept"].includes(result.status)) throw new CalendarReviewError("unavailable");
      return result.status;
    },
    async prepareMerge(id, locale, signal) {
      const response = await post(id, { action: "prepare", locale }, signal);
      const payload = await response.json();
      if (!response.ok) throw new CalendarReviewError("unavailable");
      if (payload.resolution) return { resolution: payload.resolution };
      if (payload.preview && payload.previewKey) return { review: payload };
      throw new CalendarReviewError("unavailable");
    },
    async decideMerge(id, action, review) {
      const response = await post(id, {
        action, revision: review.revision, retainedId: review.preview.retainedId, applyColor: false, acknowledgeReminders: true,
        previewKey: review.previewKey, previewRevision: review.previewRevision,
      });
      const payload = await response.json();
      if (!response.ok) throw new CalendarReviewError(response.status === 409 ? "changed" : "unavailable");
      return payload;
    },
  };
}
/** Publish a confirmed finding before waiting for any feed refresh. */
export function announceCalendarReviewResolution(findingId: string) {
  announceChange("calendarReviewResolved", findingId);
}
/** Tell the rest of the app that a calendar review was decided: Updates, Today and any open review refresh. */
export function announceCalendarReviewDecision() {
  announceChange("updates");
  announceChange("review");
}
