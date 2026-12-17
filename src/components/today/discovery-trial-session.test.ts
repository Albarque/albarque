import { describe, expect, it } from "vitest";
import type { DiscoveryApproval, DiscoveryDecision, DiscoveryIdea, DiscoveryReview } from "@/lib/discovery";
import { canPickRecord, trialExpires, trialExpiry, trialSession, trialStep, trialTransition, type TrialError, type TrialEvent, type TrialSession } from "./discovery-trial-session";

const review: DiscoveryReview = { unavailable: [], excerpts: [
  { source: "note", revision: "a".repeat(64), title: "Brief", text: "Share Friday", photo: true },
  { source: "task", revision: "b".repeat(64), title: "Draft", text: "Due Monday", photo: false },
] };
const preview: DiscoveryApproval["preview"] = { action: "preview", locale: "en", sources: ["note"], selected: [{ revision: "a".repeat(64), includePhoto: false }] };
const idea: DiscoveryIdea = { kind: "suggestion", evidenceKey: "c".repeat(64), proposal: "Share the brief", why: "It is due", missing: null, citations: [] };
const decision: DiscoveryDecision = { ...idea, alternatives: [] };
const run = (events: TrialEvent[], from = trialSession()) => events.reduce(trialTransition, from);
const decided = () => run([{ type: "reviewed", review, selectAll: true }, { type: "decided", preview, decision }]);

describe("trial steps", () => {
  it("starts at choose, reviews, then reaches the outcome", () => {
    expect(trialStep(trialSession())).toBe("choose");
    const reviewed = run([{ type: "reviewed", review }]);
    expect(trialStep(reviewed)).toBe("review");
    expect(reviewed.selected).toEqual([]);
    const outcome = decided();
    expect(trialStep(outcome)).toBe("outcome");
    expect(outcome).toMatchObject({ review: undefined, selected: [], preview, result: decision });
  });

  it("checks every picked record's excerpt and goes back without them", () => {
    const reviewed = run([{ type: "reviewed", review, selectAll: true }]);
    expect(reviewed.selected).toEqual(review.excerpts.map(({ revision }) => ({ revision, includePhoto: false })));
    expect(run([{ type: "back" }], reviewed)).toMatchObject({ review: undefined, selected: [] });
    expect(trialStep(run([{ type: "back" }], reviewed))).toBe("choose");
  });

  it("opens a watch decision without touching the review", () => {
    const reviewed = run([{ type: "reviewed", review, selectAll: true }]);
    const opened = run([{ type: "opened", preview, decision }], reviewed);
    expect(opened).toMatchObject({ review, preview, result: decision });
    expect(opened.selected).toHaveLength(2);
  });

  it("saves a note into a receipt and stays at the outcome", () => {
    const saved = run([{ type: "edit", idea }, { type: "saved", receipt: { id: "n1", alreadySaved: false, differs: false } }], decided());
    expect(saved).toMatchObject({ editing: undefined, preview: undefined, result: undefined, receipt: { id: "n1" } });
    expect(trialStep(saved)).toBe("outcome");
  });

  it("keeps the decision when the creation studio closes without saving", () => {
    const editing = run([{ type: "edit", idea }], decided());
    const closed = run([{ type: "created" }], editing);
    expect(closed).toMatchObject({ editing: undefined, result: decision, preview });
    expect(closed.creationId).toBeUndefined();
    const created = run([{ type: "created", id: "c1" }], editing);
    expect(created).toMatchObject({ editing: undefined, result: undefined, preview: undefined, creationId: "c1" });
    expect(trialStep(created)).toBe("outcome");
  });

  it("clears the error when editing is cancelled or a request starts", () => {
    const failed = run([{ type: "edit", idea }, { type: "fail", stale: false, saving: true }], decided());
    expect(failed.error).toBe("saveFailed");
    expect(run([{ type: "cancelEdit" }], failed)).toMatchObject({ editing: undefined, error: undefined, result: decision });
    expect(run([{ type: "start" }], failed).error).toBeUndefined();
  });
});

describe("trial failures", () => {
  const failures: Array<[Omit<Extract<TrialEvent, { type: "fail" }>, "type">, TrialError]> = [
    [{ stale: true }, "changed"], [{ stale: false }, "unavailable"],
    [{ stale: false, sending: true }, "failed"], [{ stale: false, saving: true }, "saveFailed"],
    [{ stale: true, sending: true }, "changed"],
  ];
  it.each(failures)("names %o as %s and drops the review", (failure, error) => {
    const state = run([{ type: "fail", ...failure }], run([{ type: "reviewed", review, selectAll: true }]));
    expect(state).toMatchObject({ error, review: undefined, selected: [] });
  });

  it("drops the decision only when a save turns out stale", () => {
    const editing = run([{ type: "edit", idea }], decided());
    expect(run([{ type: "fail", stale: false, saving: true }], editing)).toMatchObject({ editing: idea, result: decision, preview });
    expect(run([{ type: "fail", stale: true, saving: true }], editing))
      .toMatchObject({ editing: undefined, result: undefined, preview: undefined, error: "changed" });
  });

  it("keeps what is on screen when the opening request fails", () => {
    const reviewed = run([{ type: "reviewed", review, selectAll: true }]);
    expect(run([{ type: "loadFail", stale: true }], reviewed)).toMatchObject({ review, error: "changed" });
    expect(run([{ type: "loadFail", stale: false }]).error).toBe("unavailable");
  });
});

describe("trial suggestions", () => {
  const other = "d".repeat(64);

  it("dismisses back to the first suggestion and restores to the undone one", () => {
    const shown = run([{ type: "show", key: other }], decided());
    const hidden = run([{ type: "hide", key: other, hidden: true }], shown);
    expect(hidden).toMatchObject({ lastHidden: other, currentKey: undefined });
    expect(run([{ type: "hide", key: other, hidden: false }], hidden)).toMatchObject({ lastHidden: undefined, currentKey: other });
  });

  it("postpones with a reminder, undoes to that suggestion and clears tooLate on the way", () => {
    const tooLate = run([{ type: "show", key: other }, { type: "tooLate" }], decided());
    expect(tooLate.tooLate).toBe(true);
    const postponed = run([{ type: "postpone", key: other }], { ...tooLate, lastHidden: idea.evidenceKey });
    expect(postponed).toMatchObject({ postponed: other, lastHidden: undefined, currentKey: undefined, tooLate: false });
    expect(run([{ type: "unpostpone" }], postponed)).toMatchObject({ postponed: undefined, currentKey: other });
    expect(run([{ type: "hide", key: idea.evidenceKey, hidden: true }], postponed).postponed).toBeUndefined();
  });
});

describe("trial expiry", () => {
  it("runs for five minutes while a review or decision is on screen", () => {
    expect(trialExpiry).toBe(5 * 60_000);
    expect(trialExpires(trialSession())).toBe(false);
    expect(trialExpires(run([{ type: "reviewed", review }]))).toBe(true);
    expect(trialExpires(decided())).toBe(true);
    expect(trialExpires(run([{ type: "saved", receipt: { id: "n1", alreadySaved: false, differs: false } }], decided()))).toBe(false);
  });

  it("resets everything reviewed to changed and keeps a saved receipt", () => {
    const busy: TrialSession = { ...run([{ type: "edit", idea }, { type: "postpone", key: "e".repeat(64) }], decided()),
      lastHidden: "f".repeat(64), receipt: { id: "n1", alreadySaved: false, differs: false }, creationId: "c1", tooLate: true };
    expect(run([{ type: "expire" }], busy)).toEqual({ selected: [], tooLate: true, error: "changed",
      receipt: { id: "n1", alreadySaved: false, differs: false }, creationId: "c1" });
  });
});

it("allows two picked records", () => {
  expect([0, 1, 2, 3].map(canPickRecord)).toEqual([true, true, false, false]);
});
