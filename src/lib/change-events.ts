/**
 * The client's change notifications. When something is decided or arrives, the views that show it
 * refresh themselves: a mutation site says what changed, and a view subscribes to what it shows.
 * Neither side spells an event name, so a name cannot be misspelled in one place and not the other.
 * The values are the names the app already used, so nothing that dispatches or listens by name breaks.
 */
const names = {
  /** Updates were published, read, hidden or decided. */
  updates: "albarque:updates-changed",
  /** A mail conversation changed (a message arrived, was sent, or was marked). */
  emailConversation: "email-conversation-changed",
  /** Mail was marked read or unread, or opened. Only unread counts depend on it. */
  emailRead: "albarque:email-read-changed",
  /** A saved follow-up changed. */
  followUps: "email-follow-ups-changed",
  /** A review in a Update or in Knowledge was confirmed. */
  review: "contextual-review-changed",
  /** A calendar finding was resolved; its detail is the finding ID. */
  calendarReviewResolved: "albarque:calendar-review-resolved",
  /** A Proposal was approved or rejected; its detail is the outcome. */
  proposalResolved: "albarque:proposal-resolved",
  /** The User's Today state changed in this tab; its detail is the storage key. */
  todayState: "albarque:today-state-changed",
} as const;
export type ChangeKind = keyof typeof names;
/** The DOM event name of each kind, for code that must name it (tests, and `contextual-review-events`). */
export const changeEventName = names;
/** Say that something changed. `detail` travels with the event for the kinds that carry one. */
export function announceChange(kind: ChangeKind, detail?: unknown) {
  window.dispatchEvent(detail === undefined ? new Event(names[kind]) : new CustomEvent(names[kind], { detail }));
}
/** Run `handler` whenever any of `kinds` is announced. Returns the unsubscribe. */
export function onChange(kinds: ChangeKind | ChangeKind[], handler: (event: Event) => void) {
  const events = (Array.isArray(kinds) ? kinds : [kinds]).map(kind => names[kind]);
  for (const event of events) window.addEventListener(event, handler);
  return () => { for (const event of events) window.removeEventListener(event, handler); };
}
