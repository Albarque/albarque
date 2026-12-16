import { describe, expect, it } from "vitest";
import { interpretationPollPlan, STALL_AFTER_MS } from "./category-interpretation-lifecycle";

describe("interpretationPollPlan", () => {
  it("polls quickly at first and says nothing yet", () => {
    expect(interpretationPollPlan(0)).toEqual({ delayMs: 250, delayed: false, stalled: false });
  });

  it("slows down and says it is taking longer, without giving up", () => {
    expect(interpretationPollPlan(10_000)).toEqual({ delayMs: 2_000, delayed: false, stalled: false });
    expect(interpretationPollPlan(60_000)).toEqual({ delayMs: 2_000, delayed: true, stalled: false });
  });

  it("waits past the server's 180 second limit before calling the work stalled", () => {
    expect(STALL_AFTER_MS).toBeGreaterThan(180_000);
    expect(interpretationPollPlan(180_000).stalled).toBe(false);
  });

  it("keeps polling slowly once stalled, so a late result still shows", () => {
    expect(interpretationPollPlan(STALL_AFTER_MS)).toEqual({ delayMs: 10_000, delayed: false, stalled: true });
  });
});
