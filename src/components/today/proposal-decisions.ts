import { announceChange } from "@/lib/change-events";
import { notifyContextualReviewChanged } from "@/lib/contextual-review-events";
import type { ApprovalItem } from "@/lib/approval-inbox";
import type { ProposalsTransport } from "@/lib/proposals-client";
import { calendarProposalEventKey } from "@/lib/today-activity";
import type { ReviewPacketSummary } from "@/lib/types";
import { todayProposalRecord } from "./today-item-lifecycle";
import { readTodayState, todayStateKey, type TodayState } from "./today-state";
/**
 * Proposal decisions: approving, rejecting, suppressing or retiring a Proposal
 * from any surface (Today, the review inbox, a relationship tag), and what
 * follows once the decision is saved.
 *
 * A decision names its action and the Proposal as the User saw it; this module
 * sends it through the product transport with the optimistic-concurrency
 * fields, so a Proposal that changed since is refused. Then it runs the
 * follow-ups the caller asks for, always in this order: the caller's own
 * `onDecided`, the outcome recorded in the owner's Today, a workspace refresh,
 * and the notice to review projections. Surfaces differ in which follow-ups
 * they run; each states its choice explicitly.
 */

/** A Proposal as the User saw it: a decision is refused when it was saved since `updatedAt`. */
export type ProposalTarget = { id: string; updatedAt: string };
export type ProposalDecision = {
  action: string;
  target: ProposalTarget;
  selectedMutationIds?: string[];
  /** What the decision carries besides its selection, such as an edit or a merge target. */
  fields?: object;
  /** Decide only the selected changes, leaving the Proposal's knowledge suggestions as they are. */
  mutationOnly?: boolean;
  expectedKnowledgeRevisions?: unknown;
  /** The review destination the decision was made in. */
  destination?: string;
};
export type DecidedProposal = Awaited<ReturnType<ProposalsTransport["decide"]>>;
export type ProposalFollowUps = {
  /** Runs once the decisions are saved, before the other follow-ups, with what was decided. */
  onDecided?: (decided: DecidedProposal[]) => void;
  /** Record approved and rejected outcomes in this owner's Today, as Done and Dismissed. */
  todayOwner?: string;
  /** Reload the workspace. A failure stops the follow-ups after it and is thrown. */
  refreshWorkspace?: () => Promise<void>;
  /** Tell mounted review projections and linked Updates that a decision changed. */
  notifyReview?: boolean;
};
type Decide = Pick<ProposalsTransport, "decide">;

/** The request a decision sends; its fields stay in the order the route has always received them. */
export function proposalDecisionBody(decision: ProposalDecision): Record<string, unknown> {
  return {
    action: decision.action,
    selectedMutationIds: decision.selectedMutationIds,
    ...decision.fields,
    expectedUpdatedAt: decision.target.updatedAt,
    mutationOnly: decision.mutationOnly,
    // Given, even as undefined, these replace what `fields` says.
    ...("expectedKnowledgeRevisions" in decision ? { expectedKnowledgeRevisions: decision.expectedKnowledgeRevisions } : {}),
    ...("destination" in decision ? { destination: decision.destination } : {}),
  };
}
/** Every loaded calendar Proposal for the same event as `proposal`, itself included; otherwise just `proposal`. */
export function calendarSiblings<Packet extends ReviewPacketSummary>(proposal: Packet, loaded: Packet[]): Packet[] {
  const eventKey = calendarProposalEventKey(proposal);
  return eventKey ? loaded.filter(packet => packet.id === proposal.id || calendarProposalEventKey(packet) === eventKey) : [proposal];
}
/**
 * The other calendar Proposals for the same event as `proposal` among the rows of a review list.
 * A row does not hold its changes, so each open calendar row is read; one that cannot be read is
 * left out.
 */
export async function listedCalendarSiblings<Packet extends ReviewPacketSummary>(
  proposal: Packet,
  rows: Array<Pick<ApprovalItem, "kind" | "id" | "item_type" | "status">>,
  read: (id: string) => Promise<Packet | undefined>,
): Promise<Packet[]> {
  if (!calendarProposalEventKey(proposal)) return [];
  const candidates = rows.filter(row => row.kind === "proposal" && row.id !== proposal.id && row.item_type === "create_calendar_item" && ["pending", "partially_approved"].includes(row.status));
  const reads = await Promise.allSettled(candidates.map(row => read(row.id)));
  const loaded = reads.flatMap(result => result.status === "fulfilled" && result.value ? [result.value] : []);
  return calendarSiblings(proposal, loaded).filter(packet => packet.id !== proposal.id);
}
/** A decision that rejects every change a Proposal holds. */
export function rejectAllChanges(proposal: Pick<ReviewPacketSummary, "id" | "updatedAt" | "mutations">): ProposalDecision {
  return { action: "reject_selected", target: proposal, selectedMutationIds: proposal.mutations.map(mutation => mutation.id), mutationOnly: true };
}

async function followUp(decided: DecidedProposal[], followUps: ProposalFollowUps) {
  followUps.onDecided?.(decided);
  if (followUps.todayOwner !== undefined) {
    for (const { proposal } of decided) {
      recordTodayProposalOutcome({ ownerId: followUps.todayOwner, id: proposal.id, title: proposal.title, status: proposal.status, updatedAt: proposal.updatedAt });
    }
  }
  if (followUps.refreshWorkspace) await followUps.refreshWorkspace();
  if (followUps.notifyReview) notifyContextualReviewChanged();
}
/**
 * Decide one Proposal and run the follow-ups. Throws the transport's error, and then runs none.
 * Once it is saved, the decisions `alongside` it are sent too, those refused left out, and the
 * follow-ups run once for all that were decided, this Proposal first.
 */
export async function decideProposal(proposals: Decide, decision: ProposalDecision, followUps: ProposalFollowUps = {}, alongside: ProposalDecision[] = []): Promise<DecidedProposal> {
  const decided = await proposals.decide(decision.target.id, proposalDecisionBody(decision));
  await followUp([decided, ...await decideEach(proposals, alongside)], followUps);
  return decided;
}
async function decideEach(proposals: Decide, decisions: ProposalDecision[]) {
  const results = await Promise.allSettled(decisions.map(decision => proposals.decide(decision.target.id, proposalDecisionBody(decision))));
  return results.flatMap(result => result.status === "fulfilled" ? [result.value] : []);
}
/**
 * Decide several Proposals together. Each is sent at once; those refused are left out. The
 * follow-ups run once, for the ones decided, and only when at least one was. Never throws for a
 * refused decision.
 */
export async function decideProposals(proposals: Decide, decisions: ProposalDecision[], followUps: ProposalFollowUps = {}): Promise<DecidedProposal[]> {
  const decided = await decideEach(proposals, decisions);
  if (decided.length) await followUp(decided, followUps);
  return decided;
}

/**
 * Record a Proposal's outcome in the owner's Today even when Today is not mounted (for example,
 * All Updates): approved is Done, rejected is Dismissed, other statuses record nothing. The record
 * is the lifecycle's; it always replaces any earlier record of the Proposal, and mounted views are
 * told.
 */
export function recordTodayProposalOutcome(result: { ownerId: string; id: string; title: string; status: string; updatedAt: string }) {
  const entry = todayProposalRecord(result);
  if (!entry) return;
  const storageKey = todayStateKey(result.ownerId);
  const state: TodayState = readTodayState(storageKey) ?? { done: {}, dismissed: {}, cards: {} };
  const { key } = entry.record;
  const next = entry.list === "done"
    ? { ...state, done: { ...state.done, [key]: entry.record } }
    : { ...state, dismissed: { ...state.dismissed, [key]: entry.record } };
  try { window.localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* Mounted Today retains the event if local storage is unavailable. */ }
  announceChange("todayState", storageKey);
  announceChange("proposalResolved", result);
}
