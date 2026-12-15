import { announceChange, changeEventName } from "./change-events";
export const contextualReviewChangedEvent = changeEventName.review;
type ContextualReviewChange = { source: "memory-panel"; destination: "knowledge" };
/** Notify mounted review and linked Updates projections after a confirmed change. */
export function notifyContextualReviewChanged(detail?: ContextualReviewChange) {
  announceChange("review", detail);
}
