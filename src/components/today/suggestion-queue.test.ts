import { describe, expect, it } from "vitest";
import type { TodayState } from "./today-state";
import { discoveryFeedback } from "./discovery-feedback";
import { suggestionQueue, watchSuggestions, type QueuedSuggestion, type SuggestionQueueReads } from "./suggestion-queue";

const now = 1_800_000_000_000;
const minute = 60_000;
const token = (letter: string) => letter.repeat(64);
const item = (key: string, extra: Partial<QueuedSuggestion> = {}): QueuedSuggestion => ({ evidenceKey: key, ...extra });

function reads({ due = [], waiting = {}, repeated = [] }: {
  due?: string[]; waiting?: Record<string, number>; repeated?: string[];
} = {}): SuggestionQueueReads {
  return {
    repeated: key => !!key && repeated.includes(key),
    reminders: {
      get: value => value && (due.includes(value) || value in waiting) ? {} : undefined,
      waiting: value => value && value in waiting ? { at: waiting[value] } : undefined,
    },
  };
}

describe("suggestionQueue", () => {
  it("leaves out hidden and postponed suggestions and keeps the offered order", () => {
    const queue = suggestionQueue([
      item("a"), item("b", { reminder: { token: token("1") } }), item("c"), item("d"),
    ], reads({ waiting: { [token("1")]: now + 15 * minute } }), { hidden: ["c"] });

    expect(queue.available.map(entry => entry.evidenceKey)).toEqual(["a", "d"]);
  });

  it("ranks before filtering only when asked", () => {
    const items = [item("a"), item("b"), item("c")];
    const reverse = (entries: QueuedSuggestion[]) => entries.reverse();

    expect(suggestionQueue(items, reads(), { hidden: ["b"], rank: reverse }).available.map(entry => entry.evidenceKey))
      .toEqual(["c", "a"]);
    expect(suggestionQueue(items, reads(), { hidden: [] }).available.map(entry => entry.evidenceKey))
      .toEqual(["a", "b", "c"]);
    expect(items.map(entry => entry.evidenceKey)).toEqual(["a", "b", "c"]);
  });

  it("finds the current suggestion or falls back to the first", () => {
    const queue = suggestionQueue([item("a"), item("b")], reads(), { hidden: [] });

    expect(queue.at("b")).toEqual({ index: 1, item: item("b") });
    expect(queue.at("gone")).toEqual({ index: 0, item: item("a") });
    expect(queue.at()).toEqual({ index: 0, item: item("a") });
    expect(suggestionQueue([], reads(), { hidden: [] }).at("a")).toEqual({ index: 0, item: undefined });
  });

  it("reports when the earliest postponed suggestion that is not hidden returns", () => {
    const waiting = { [token("1")]: now + 60 * minute, [token("2")]: now + 15 * minute, [token("3")]: now + 5 * minute };
    const queue = suggestionQueue([
      item("a", { reminder: { token: token("1") } }),
      item("b", { reminder: { token: token("2") } }),
      item("c", { reminder: { token: token("3") } }),
    ], reads({ waiting }), { hidden: ["c"] });

    expect(queue.returnsAt).toBe(now + 15 * minute);
    expect(suggestionQueue([item("a")], reads(), { hidden: [] }).returnsAt).toBe(Infinity);
  });

  it("says why a suggestion returns, preferring a due reminder over a repeat", () => {
    const queue = suggestionQueue<QueuedSuggestion>([], reads({ due: [token("1")], repeated: ["r"] }), { hidden: [] });

    expect(queue.returning(item("a", { reminder: { token: token("1") }, repeatKey: "r" }))).toBe("reminder");
    expect(queue.returning(item("b", { repeatKey: "r" }))).toBe("repeat");
    expect(queue.returning(item("c", { repeatKey: "other" }))).toBeUndefined();
  });
});

describe("discoveryFeedback.queue", () => {
  // A reminder that came due a minute ago, after the notice's last status check.
  const state = {
    suggestionReminders: [{ token: token("a"), at: now - minute, until: now + 120 * minute }],
  } as unknown as TodayState;
  const feedback = discoveryFeedback(state, () => undefined, () => now);
  const ideas = [item("k1", { reminder: { token: token("a") } }), item("k2")];

  it("shows a due reminder in the Trial dialog, which judges at the feedback clock", () => {
    const queue = feedback.queue(ideas, { hidden: [] });

    expect(queue.available.map(entry => entry.evidenceKey)).toEqual(["k1", "k2"]);
    expect(queue.returning(queue.available[0])).toBe("reminder");
  });

  it("keeps it waiting in the notice until a fresh status check", () => {
    const queue = feedback.queue(ideas, { hidden: [], asOf: now - 2 * minute });

    expect(queue.available.map(entry => entry.evidenceKey)).toEqual(["k2"]);
    expect(queue.returnsAt).toBe(now - minute);
  });
});

describe("watchSuggestions", () => {
  it("reads the watch status keys into queue entries", () => {
    expect(watchSuggestions({
      keys: ["k1", "k2"], repeatKeys: { k1: "r1" }, reminderKeys: { k2: token("b") },
    })).toEqual([
      { evidenceKey: "k1", repeatKey: "r1" },
      { evidenceKey: "k2", repeatKey: undefined, reminder: { token: token("b") } },
    ]);
  });
});
