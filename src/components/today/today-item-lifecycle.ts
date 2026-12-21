import { emailPresentationKeys } from "@/lib/email-attention";
import type { InboxMessageListItem } from "@/lib/types";
import type { RequestQueue } from "./today-mail-sync";
import { seeTodayItem, type DismissedTodayItem, type DoneTodayItem, type TodayState } from "./today-state";
/**
 * The Today item lifecycle: what Done, Dismiss, restore, reopen, pin and a
 * Proposal's outcome do to Today state, and which Inbox change goes with each.
 *
 * Every transition is pure. It takes the current state and returns the next
 * state with the Inbox change to run as data, so the caller runs that change
 * once, after the state update, and never from inside an updater. A transition
 * that does not apply returns the same state object and no Inbox change, so
 * applying it twice is the same as applying it once.
 */

/** Settle moves a request's emails to Done in Inbox; reopen puts them back in the queue they came from. */
export type TodayInboxChange =
  | { kind: "settle"; emailIds: string[] }
  | { kind: "reopen"; emailIds: string[]; queue?: RequestQueue };
export type TodayTransition = { state: TodayState; inbox: TodayInboxChange | null };
/** The item a Done or Dismiss records, without its time. */
export type TodayItem = Omit<DismissedTodayItem, "dismissedAt">;
export type TodayProposalOutcome = { id: string; title: string; status: string; updatedAt: string };
/**
 * Whether finishing an item also acknowledges it, so it is no longer counted as
 * New if it comes back the same day. Today's rows do; Older email review does not.
 */
export type FinishOptions = { acknowledge: boolean };

const unchanged = (state: TodayState): TodayTransition => ({ state, inbox: null });
const settle = (emailIds?: string[]): TodayInboxChange | null => emailIds?.length ? { kind: "settle", emailIds } : null;
function sameRecord(left: unknown, right: Record<string, unknown>) {
  if (!left || typeof left !== "object") return false;
  const saved = left as Record<string, unknown>;
  const keys = new Set([...Object.keys(saved), ...Object.keys(right)].filter(key => saved[key] !== undefined || right[key] !== undefined));
  return [...keys].every(key => JSON.stringify(saved[key]) === JSON.stringify(right[key]));
}
function acknowledged(state: TodayState, item: TodayItem, options: FinishOptions) {
  return options.acknowledge ? seeTodayItem(state, item.card, item.key) : state;
}

/** Done: record the item as finished at `at`, and settle its emails in Inbox. */
export function finishTodayItem(state: TodayState, item: TodayItem, at: string, options: FinishOptions): TodayTransition {
  const record: DoneTodayItem = { ...item, completedAt: at };
  const seen = acknowledged(state, item, options);
  if (seen === state && sameRecord(state.done[item.key], record)) return unchanged(state);
  return { state: { ...seen, done: { ...state.done, [item.key]: record } }, inbox: settle(item.emailIds) };
}

/** Done for several items at once, with one Inbox change for all of their emails. */
export function finishTodayItems(state: TodayState, items: TodayItem[], at: string, options: FinishOptions): TodayTransition {
  let next = state;
  const emailIds: string[] = [];
  for (const item of items) {
    const step = finishTodayItem(next, item, at, options);
    next = step.state;
    if (step.inbox) emailIds.push(...step.inbox.emailIds);
  }
  return { state: next, inbox: settle(emailIds) };
}

/** Dismiss: record the item as dismissed at `at`, and settle its emails in Inbox. */
export function dismissTodayItem(state: TodayState, item: TodayItem, at: string, options: FinishOptions): TodayTransition {
  const record: DismissedTodayItem = { ...item, dismissedAt: at };
  const seen = acknowledged(state, item, options);
  if (seen === state && sameRecord(state.dismissed[item.key], record)) return unchanged(state);
  return { state: { ...seen, dismissed: { ...state.dismissed, [item.key]: record } }, inbox: settle(item.emailIds) };
}

/**
 * Restore a dismissed item to Today, clearing any Done record with it. Given
 * `dismissedAt`, only that dismissal is undone, so a late Undo cannot restore a
 * newer one. Mail goes back to the Inbox queue it came from.
 */
export function restoreTodayItem(state: TodayState, key: string, dismissedAt?: string): TodayTransition {
  const saved = state.dismissed[key];
  if (!saved || (dismissedAt && saved.dismissedAt !== dismissedAt)) return unchanged(state);
  const dismissed = { ...state.dismissed };
  delete dismissed[key];
  const done = { ...state.done };
  delete done[key];
  const inbox: TodayInboxChange | null = saved.card === "mail" && saved.emailIds?.length
    ? { kind: "reopen", emailIds: saved.emailIds, queue: saved.queue } : null;
  return { state: { ...state, dismissed, done }, inbox };
}

/**
 * Reopen a finished item. Given `completedAt`, only that completion is undone;
 * a legacy `true` record is reopened only without one. Mail goes back to the
 * Inbox queue it came from.
 */
export function reopenTodayItem(state: TodayState, key: string, completedAt?: string): TodayTransition {
  const item = state.done[key];
  if (!item || (completedAt && (item === true || item.completedAt !== completedAt))) return unchanged(state);
  const done = { ...state.done };
  delete done[key];
  const inbox: TodayInboxChange | null = item !== true && item.card === "mail" && item.emailIds?.length
    ? { kind: "reopen", emailIds: item.emailIds, queue: item.queue } : null;
  return { state: { ...state, done }, inbox };
}

/**
 * The keys a pin may be saved under. An email can be pinned under any of its
 * presentation keys (its delivery, its own ID or a delivery copy's), so a row
 * counts as pinned when any alias is.
 */
export function todayPinAliases(key: string, message?: InboxMessageListItem) {
  return message ? emailPresentationKeys(message) : [key];
}
export function isTodayItemPinned(state: TodayState, key: string, message?: InboxMessageListItem) {
  return todayPinAliases(key, message).some(alias => Boolean(state.pinned?.[alias]));
}

/**
 * Pin an item under its row key. Given `keep`, the email is also kept in the
 * pinned mail, so Today can show it after it leaves the loaded Inbox.
 */
export function pinTodayItem(state: TodayState, key: string, keep?: InboxMessageListItem): TodayTransition {
  if (state.pinned?.[key] && (!keep || state.mailPins?.[key] === keep)) return unchanged(state);
  const pinned = { ...state.pinned, [key]: true as const };
  return { state: keep ? { ...state, pinned, mailPins: { ...state.mailPins, [key]: keep } } : { ...state, pinned }, inbox: null };
}

/** Unpin an item under every alias, so no copy of the email stays pinned. Kept mail is left as it is. */
export function unpinTodayItem(state: TodayState, key: string, message?: InboxMessageListItem): TodayTransition {
  if (!isTodayItemPinned(state, key, message)) return unchanged(state);
  const pinned = { ...state.pinned };
  for (const alias of todayPinAliases(key, message)) delete pinned[alias];
  return { state: { ...state, pinned }, inbox: null };
}

/** The row's pin button: unpin every alias if any is pinned, otherwise pin the row key. */
export function toggleTodayItemPin(state: TodayState, key: string, message?: InboxMessageListItem): TodayTransition {
  return isTodayItemPinned(state, key, message) ? unpinTodayItem(state, key, message) : pinTodayItem(state, key);
}

/**
 * The pin button of a row that stands for a whole correspondence. Unpins every
 * part if any is pinned, otherwise pins the part that leads the row.
 */
export function toggleTodayRowPin(state: TodayState, members: Array<{ key: string; message?: InboxMessageListItem }>): TodayTransition {
  if (!members.some(({ key, message }) => isTodayItemPinned(state, key, message))) {
    return members.length ? toggleTodayItemPin(state, members[0].key, members[0].message) : unchanged(state);
  }
  return { state: members.reduce((next, { key, message }) => unpinTodayItem(next, key, message).state, state), inbox: null };
}

export const todayProposalKey = (id: string) => `proposal:${id}`;
/** What a Proposal's outcome records: approved is a Done record, rejected a Dismissed one. Other statuses record nothing. */
export function todayProposalRecord(outcome: TodayProposalOutcome):
  | { list: "done"; record: DoneTodayItem }
  | { list: "dismissed"; record: DismissedTodayItem }
  | null {
  const item: TodayItem = { key: todayProposalKey(outcome.id), card: "mail", title: outcome.title };
  if (outcome.status === "approved") return { list: "done", record: { ...item, completedAt: outcome.updatedAt } };
  if (outcome.status === "rejected") return { list: "dismissed", record: { ...item, dismissedAt: outcome.updatedAt } };
  return null;
}
/** Record a Proposal's outcome: approved is Done, rejected is Dismissed. Other statuses change nothing. */
export function resolveTodayProposal(state: TodayState, outcome: TodayProposalOutcome): TodayTransition {
  const entry = todayProposalRecord(outcome);
  if (!entry) return unchanged(state);
  const { key } = entry.record;
  if (entry.list === "done") {
    return sameRecord(state.done[key], entry.record) ? unchanged(state) : { state: { ...state, done: { ...state.done, [key]: entry.record } }, inbox: null };
  }
  return sameRecord(state.dismissed[key], entry.record) ? unchanged(state) : { state: { ...state, dismissed: { ...state.dismissed, [key]: entry.record } }, inbox: null };
}

/**
 * Apply a transition through Today state's `change` and return its Inbox change
 * for the caller to run afterwards. `change` calls its update synchronously; if
 * an update ever ran more than once, the change of the last run is returned, so
 * the Inbox change still runs once.
 */
export function applyTodayTransition(
  change: (update: (current: TodayState) => TodayState) => void,
  transition: (current: TodayState) => TodayTransition,
): TodayInboxChange | null {
  let inbox: TodayInboxChange | null = null;
  change(current => {
    const result = transition(current);
    inbox = result.inbox;
    return result.state;
  });
  return inbox;
}
