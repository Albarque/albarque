import type { DiscoveryApproval, DiscoveryDecision, DiscoveryIdea, DiscoveryReceipt, DiscoveryReview, DiscoverySelection } from "@/lib/discovery";
/**
 * Which step the discovery Trial dialog is in and how it moves between them.
 * Plain module: no React, no requests. The dialog keeps its busy flag and
 * pending request, and sends each outcome here as an event.
 */

export type TrialError = "changed" | "unavailable" | "failed" | "saveFailed";
export type TrialSession = {
  /** Excerpts offered for consent, and the ones the owner keeps checked. */
  review?: DiscoveryReview;
  selected: DiscoverySelection[];
  /** The decision for the excerpts that were sent, and the request it answered. */
  result?: DiscoveryDecision;
  preview?: DiscoveryApproval["preview"];
  /** The suggestion the owner is turning into a note or creation. */
  editing?: DiscoveryIdea;
  receipt?: DiscoveryReceipt;
  creationId?: string;
  /** The suggestion postponed by a reminder, so Undo can bring it back. */
  postponed?: string;
  /** The reminder could not be set because the offer ran out. */
  tooLate: boolean;
  lastHidden?: string;
  currentKey?: string;
  error?: TrialError;
};
export type TrialEvent =
  /** A request starts, or the dialog's inputs changed. */
  | { type: "start" }
  /** A request failed; `stale` when the server answered 409. */
  | { type: "fail"; stale: boolean; sending?: boolean; saving?: boolean }
  /** The opening request failed. What is on screen stays. */
  | { type: "loadFail"; stale: boolean }
  /** Excerpts arrived. Picked records arrive all checked. */
  | { type: "reviewed"; review: DiscoveryReview; selectAll?: boolean }
  | { type: "select"; selected: DiscoverySelection[] }
  | { type: "back" }
  /** A watch decision opened in the dialog. */
  | { type: "opened"; preview: DiscoveryApproval["preview"]; decision: DiscoveryDecision }
  /** The checked excerpts were sent and decided on. */
  | { type: "decided"; preview: DiscoveryApproval["preview"]; decision: DiscoveryDecision }
  | { type: "edit"; idea: DiscoveryIdea }
  | { type: "cancelEdit" }
  | { type: "saved"; receipt: DiscoveryReceipt }
  /** The creation studio closed, with the saved creation's id if one was saved. */
  | { type: "created"; id?: string }
  | { type: "show"; key?: string }
  | { type: "hide"; key: string; hidden: boolean }
  | { type: "postpone"; key: string }
  | { type: "unpostpone" }
  | { type: "tooLate" }
  | { type: "expire" };

/** Reviewed excerpts and decisions stay this long; then the dialog starts over. */
export const trialExpiry = 5 * 60_000;
/** How many email or calendar records one review may pick. */
export const trialRecordLimit = 2;
export const canPickRecord = (count: number) => count < trialRecordLimit;

export const trialSession = (): TrialSession => ({ selected: [], tooLate: false });
/** The step shown in the dialog's progress line. */
export function trialStep({ result, receipt, creationId, review }: TrialSession) {
  return result || receipt || creationId ? "outcome" : review ? "review" : "choose";
}
/** Whether reviewed material is on screen, so the expiry runs. */
export const trialExpires = ({ review, result }: Pick<TrialSession, "review" | "result">) => !!(review || result);

export function trialTransition(state: TrialSession, event: TrialEvent): TrialSession {
  switch (event.type) {
    case "start": return { ...state, error: undefined };
    case "fail": {
      // A stale save leaves nothing to approve; other failures keep the decision.
      const { stale, sending, saving } = event;
      return { ...state, review: undefined, selected: [],
        ...(saving && stale && { editing: undefined, result: undefined, preview: undefined }),
        error: stale ? "changed" : saving ? "saveFailed" : sending ? "failed" : "unavailable" };
    }
    case "loadFail": return { ...state, error: event.stale ? "changed" : "unavailable" };
    case "reviewed": return { ...state, review: event.review,
      ...(event.selectAll && { selected: event.review.excerpts.map(item => ({ revision: item.revision, includePhoto: false })) }) };
    case "select": return { ...state, selected: event.selected };
    case "back": return { ...state, review: undefined, selected: [] };
    case "opened": return { ...state, preview: event.preview, result: event.decision };
    case "decided": return { ...state, preview: event.preview, result: event.decision, review: undefined, selected: [] };
    case "edit": return { ...state, editing: event.idea };
    case "cancelEdit": return { ...state, editing: undefined, error: undefined };
    case "saved": return { ...state, receipt: event.receipt, preview: undefined, result: undefined, editing: undefined };
    case "created": return event.id ? { ...state, editing: undefined, creationId: event.id, result: undefined, preview: undefined }
      : { ...state, editing: undefined };
    case "show": return { ...state, tooLate: false, currentKey: event.key };
    case "hide": return { ...state, postponed: undefined, lastHidden: event.hidden ? event.key : undefined,
      tooLate: false, currentKey: event.hidden ? undefined : event.key };
    case "postpone": return { ...state, lastHidden: undefined, postponed: event.key, tooLate: false, currentKey: undefined };
    case "unpostpone": return { ...state, postponed: undefined, tooLate: false, currentKey: state.postponed };
    case "tooLate": return { ...state, tooLate: true };
    // Everything reviewed is gone; a sent note or creation stays reachable.
    case "expire": return { ...state, review: undefined, selected: [], result: undefined, editing: undefined, preview: undefined,
      lastHidden: undefined, postponed: undefined, currentKey: undefined, error: "changed" };
  }
}
