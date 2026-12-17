import { describe, expect, it } from "vitest";
import type { InboxMessageListItem } from "@/lib/types";
import {
  applyTodayTransition, dismissTodayItem, finishTodayItem, finishTodayItems, isTodayItemPinned, pinTodayItem,
  reopenTodayItem, resolveTodayProposal, restoreTodayItem, todayPinAliases, toggleTodayItemPin, toggleTodayRowPin, unpinTodayItem,
  type TodayItem, type TodayTransition,
} from "./today-item-lifecycle";
import type { TodayState } from "./today-state";

const day = "2026-12-16";
const at = "2026-12-16T09:00:00.000Z";
const later = "2026-12-16T10:00:00.000Z";
const mail: TodayItem = { key: "email:delivery:d1", card: "mail", title: "Invoice", emailId: "m1", emailIds: ["m1", "m2"], queue: "needs_reply" };
const work: TodayItem = { key: "project:p1:", card: "work", title: "Send the brief" };
/** A delivery seen twice: its own message m1 and a copy m2. */
const message = { id: "m1", deliveryKey: "d1", deliveryCopies: [{ id: "m2" }], subject: "Invoice" } as unknown as InboxMessageListItem;

function state(extra: Partial<TodayState> = {}): TodayState {
  return {
    done: {}, dismissed: {},
    cards: { mail: { day, ids: [mail.key, "email:m9"], unseen: [mail.key, "email:m9"], seen: [] } },
    ...extra,
  };
}
/** Deep-freezes the input, so a transition that mutates it throws. */
function frozen<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) frozen(child);
    Object.freeze(value);
  }
  return value;
}
/** Applying a transition to its own result changes nothing and asks for no Inbox change. */
function expectIdempotent(first: TodayTransition, again: (current: TodayState) => TodayTransition) {
  const second = again(first.state);
  expect(second.state).toBe(first.state);
  expect(second.inbox).toBeNull();
}

describe("finish", () => {
  it("records the item as done and settles its emails in Inbox", () => {
    const result = finishTodayItem(frozen(state()), mail, at, { acknowledge: true });
    expect(result.state.done[mail.key]).toEqual({ ...mail, completedAt: at });
    expect(result.inbox).toEqual({ kind: "settle", emailIds: ["m1", "m2"] });
    expect(result.state.dismissed).toEqual({});
  });

  it("acknowledges the row only when asked", () => {
    const acknowledged = finishTodayItem(state(), mail, at, { acknowledge: true }).state.cards.mail!;
    expect(acknowledged.unseen).toEqual(["email:m9"]);
    expect(acknowledged.seen).toEqual([mail.key]);
    const left = finishTodayItem(state(), mail, at, { acknowledge: false }).state.cards.mail!;
    expect(left.unseen).toEqual([mail.key, "email:m9"]);
  });

  it("asks for no Inbox change for an item without emails", () => {
    const result = finishTodayItem(state(), work, at, { acknowledge: true });
    expect(result.state.done[work.key]).toEqual({ ...work, completedAt: at });
    expect(result.inbox).toBeNull();
  });

  it("is idempotent, with or without acknowledgment", () => {
    for (const acknowledge of [true, false]) {
      const first = finishTodayItem(state(), mail, at, { acknowledge });
      expectIdempotent(first, current => finishTodayItem(current, mail, at, { acknowledge }));
    }
  });

  it("records a later completion again and settles again", () => {
    const first = finishTodayItem(state(), mail, at, { acknowledge: false });
    const second = finishTodayItem(first.state, mail, later, { acknowledge: false });
    expect(second.state.done[mail.key]).toEqual({ ...mail, completedAt: later });
    expect(second.inbox).toEqual({ kind: "settle", emailIds: ["m1", "m2"] });
  });

  it("finishes several items with one Inbox change for all of their emails", () => {
    const other: TodayItem = { ...mail, key: "email:m9", emailId: "m9", emailIds: ["m9"], queue: "to_do" };
    const result = finishTodayItems(frozen(state()), [mail, work, other], at, { acknowledge: false });
    expect(Object.keys(result.state.done)).toEqual([mail.key, work.key, other.key]);
    expect(result.inbox).toEqual({ kind: "settle", emailIds: ["m1", "m2", "m9"] });
    expectIdempotent(result, current => finishTodayItems(current, [mail, work, other], at, { acknowledge: false }));
    expect(finishTodayItems(state(), [], at, { acknowledge: false })).toEqual({ state: state(), inbox: null });
  });
});

describe("dismiss", () => {
  it("records the dismissal, settles the emails and leaves Done alone", () => {
    const start = state({ done: { [work.key]: { ...work, completedAt: at } } });
    const result = dismissTodayItem(frozen(start), mail, at, { acknowledge: true });
    expect(result.state.dismissed[mail.key]).toEqual({ ...mail, dismissedAt: at });
    expect(result.state.done).toBe(start.done);
    expect(result.state.cards.mail!.unseen).toEqual(["email:m9"]);
    expect(result.inbox).toEqual({ kind: "settle", emailIds: ["m1", "m2"] });
  });

  it("is idempotent", () => {
    const first = dismissTodayItem(state(), mail, at, { acknowledge: true });
    expectIdempotent(first, current => dismissTodayItem(current, mail, at, { acknowledge: true }));
  });
});

describe("restore", () => {
  const dismissed = () => dismissTodayItem(finishTodayItem(state(), mail, at, { acknowledge: false }).state, mail, later, { acknowledge: false }).state;

  it("clears the dismissal and any completion, and reopens the mail in its queue", () => {
    const result = restoreTodayItem(frozen(dismissed()), mail.key);
    expect(result.state.dismissed).toEqual({});
    expect(result.state.done).toEqual({});
    expect(result.inbox).toEqual({ kind: "reopen", emailIds: ["m1", "m2"], queue: "needs_reply" });
  });

  it("undoes only the dismissal it names", () => {
    const start = dismissed();
    expect(restoreTodayItem(start, mail.key, at)).toEqual({ state: start, inbox: null });
    expect(restoreTodayItem(start, mail.key, later).state.dismissed).toEqual({});
  });

  it("asks for no Inbox change for work", () => {
    const start = dismissTodayItem(state(), work, at, { acknowledge: false }).state;
    expect(restoreTodayItem(start, work.key).inbox).toBeNull();
  });

  it("is idempotent", () => {
    expectIdempotent(restoreTodayItem(dismissed(), mail.key, later), current => restoreTodayItem(current, mail.key, later));
    expect(restoreTodayItem(state(), mail.key)).toEqual({ state: state(), inbox: null });
  });
});

describe("reopen", () => {
  const finished = () => finishTodayItem(state(), mail, at, { acknowledge: true }).state;

  it("clears the completion and reopens the mail in its queue", () => {
    const result = reopenTodayItem(frozen(finished()), mail.key, at);
    expect(result.state.done).toEqual({});
    expect(result.inbox).toEqual({ kind: "reopen", emailIds: ["m1", "m2"], queue: "needs_reply" });
  });

  it("undoes only the completion it names", () => {
    const start = finished();
    expect(reopenTodayItem(start, mail.key, later)).toEqual({ state: start, inbox: null });
  });

  it("reopens a legacy record only without a completion time", () => {
    const legacy = state({ done: { [mail.key]: true } });
    expect(reopenTodayItem(legacy, mail.key, at).state).toBe(legacy);
    expect(reopenTodayItem(legacy, mail.key)).toEqual({ state: { ...legacy, done: {} }, inbox: null });
  });

  it("leaves a dismissal in place", () => {
    const start = dismissTodayItem(finished(), mail, later, { acknowledge: true }).state;
    expect(reopenTodayItem(start, mail.key, at).state.dismissed).toBe(start.dismissed);
  });

  it("is idempotent, and Undo after Done returns the original records", () => {
    const start = state();
    const reopened = reopenTodayItem(finishTodayItem(start, mail, at, { acknowledge: false }).state, mail.key, at);
    expect(reopened.state).toEqual(start);
    expectIdempotent(reopened, current => reopenTodayItem(current, mail.key, at));
  });
});

describe("pin", () => {
  it("knows every key an email can be pinned under", () => {
    expect(todayPinAliases(mail.key, message)).toEqual(["email:delivery:d1", "email:m1", "email:m2"]);
    expect(todayPinAliases(work.key)).toEqual([work.key]);
  });

  it("pins the row key, and keeps the email only when asked", () => {
    const plain = pinTodayItem(frozen(state()), mail.key);
    expect(plain.state.pinned).toEqual({ [mail.key]: true });
    expect(plain.state.mailPins).toBeUndefined();
    expect(plain.inbox).toBeNull();
    const kept = pinTodayItem(state(), mail.key, message);
    expect(kept.state.mailPins).toEqual({ [mail.key]: message });
  });

  it("counts an email as pinned under any alias", () => {
    const byCopy = state({ pinned: { "email:m2": true } });
    expect(isTodayItemPinned(byCopy, mail.key, message)).toBe(true);
    expect(isTodayItemPinned(byCopy, mail.key)).toBe(false);
  });

  it("unpins every alias and leaves the kept email", () => {
    const start = state({ pinned: { "email:m1": true, "email:m2": true, [work.key]: true }, mailPins: { [mail.key]: message } });
    const result = unpinTodayItem(frozen(start), mail.key, message);
    expect(result.state.pinned).toEqual({ [work.key]: true });
    expect(result.state.mailPins).toBe(start.mailPins);
  });

  it("toggles off through an alias and back on under the row key only", () => {
    const start = state({ pinned: { "email:m2": true } });
    const off = toggleTodayItemPin(start, mail.key, message);
    expect(off.state.pinned).toEqual({});
    const on = toggleTodayItemPin(off.state, mail.key, message);
    expect(on.state.pinned).toEqual({ [mail.key]: true });
    expect(on.state.mailPins).toBeUndefined();
    expect(toggleTodayItemPin(on.state, mail.key, message).state.pinned).toEqual({});
  });

  it("is idempotent when pinning or unpinning", () => {
    expectIdempotent(pinTodayItem(state(), mail.key), current => pinTodayItem(current, mail.key));
    expectIdempotent(pinTodayItem(state(), mail.key, message), current => pinTodayItem(current, mail.key, message));
    const start = state({ pinned: { "email:m1": true } });
    expectIdempotent(unpinTodayItem(start, mail.key, message), current => unpinTodayItem(current, mail.key, message));
  });

  it("keeps a newer copy of the email when pinned again", () => {
    const newer = { ...message, subject: "Invoice (updated)" } as InboxMessageListItem;
    const result = pinTodayItem(pinTodayItem(state(), mail.key, message).state, mail.key, newer);
    expect(result.state.mailPins?.[mail.key]).toBe(newer);
  });
});

describe("resolve proposal", () => {
  const outcome = { id: "p1", title: "Move the review", updatedAt: at };

  it("records an approved Proposal as done and a rejected one as dismissed", () => {
    const approved = resolveTodayProposal(frozen(state()), { ...outcome, status: "approved" });
    expect(approved.state.done["proposal:p1"]).toEqual({ key: "proposal:p1", card: "mail", title: outcome.title, completedAt: at });
    expect(approved.inbox).toBeNull();
    const rejected = resolveTodayProposal(state(), { ...outcome, status: "rejected" });
    expect(rejected.state.dismissed["proposal:p1"]).toEqual({ key: "proposal:p1", card: "mail", title: outcome.title, dismissedAt: at });
  });

  it("ignores other outcomes", () => {
    const start = state();
    expect(resolveTodayProposal(start, { ...outcome, status: "superseded" })).toEqual({ state: start, inbox: null });
  });

  it("is idempotent, also over a record read back from storage", () => {
    for (const status of ["approved", "rejected"]) {
      const first = resolveTodayProposal(state(), { ...outcome, status });
      expectIdempotent(first, current => resolveTodayProposal(current, { ...outcome, status }));
      // Storage may return the same record with its fields in another order.
      const stored = JSON.parse(JSON.stringify(first.state)) as TodayState;
      const record = status === "approved" ? stored.done : stored.dismissed;
      record["proposal:p1"] = Object.fromEntries(Object.entries(record["proposal:p1"]).reverse()) as never;
      expectIdempotent({ state: stored, inbox: null }, current => resolveTodayProposal(current, { ...outcome, status }));
    }
  });
});

describe("applying a transition", () => {
  it("returns the Inbox change instead of running it", () => {
    let current = state();
    const change = (update: (value: TodayState) => TodayState) => { current = update(current); };
    const inbox = applyTodayTransition(change, value => finishTodayItem(value, mail, at, { acknowledge: true }));
    expect(inbox).toEqual({ kind: "settle", emailIds: ["m1", "m2"] });
    expect(current.done[mail.key]).toEqual({ ...mail, completedAt: at });
  });

  it("returns one Inbox change when the update runs twice", () => {
    const start = state();
    let next = start;
    const runs: TodayState[] = [];
    // Like a React updater in StrictMode: called twice with the same input.
    const change = (update: (value: TodayState) => TodayState) => { runs.push(update(start)); next = update(start); };
    const inbox = applyTodayTransition(change, value => dismissTodayItem(value, mail, at, { acknowledge: true }));
    expect(runs[0]).toEqual(next);
    expect(inbox).toEqual({ kind: "settle", emailIds: ["m1", "m2"] });
  });

  it("returns no Inbox change when the transition does not apply", () => {
    const start = state();
    let next: TodayState | undefined;
    const inbox = applyTodayTransition(update => { next = update(start); }, value => reopenTodayItem(value, mail.key, at));
    expect(next).toBe(start);
    expect(inbox).toBeNull();
  });
});

describe("pinning a row that holds several items", () => {
  const members = [{ key: mail.key, message }, { key: "proposal:contact" }];
  it("pins the item that leads the row", () => {
    const { state: next } = toggleTodayRowPin(frozen(state()), members);
    expect(isTodayItemPinned(next, mail.key, message)).toBe(true);
    expect(isTodayItemPinned(next, "proposal:contact")).toBe(false);
  });
  it("unpins every item, including one pinned before the row had an email", () => {
    const start = pinTodayItem(state(), "proposal:contact").state;
    expect(toggleTodayRowPin(frozen(start), members).state.pinned).toEqual({});
  });
});
