import { describe, expect, it } from "vitest";
import { UPDATES_ACTIONS_WAIT_MS, updatesActionsPollDelay } from "./updates-actions-poll";

describe("updatesActionsPollDelay", () => {
  it("polls quickly at first, then more slowly", () => {
    expect(updatesActionsPollDelay(0)).toBe(3_000);
    expect(updatesActionsPollDelay(119_000)).toBe(3_000);
    expect(updatesActionsPollDelay(120_000)).toBe(10_000);
  });

  it("keeps waiting past the old one-minute cap", () => {
    expect(updatesActionsPollDelay(65_000)).not.toBeNull();
    expect(updatesActionsPollDelay(5 * 60_000)).toBe(10_000);
  });

  it("stops only after the full wait", () => {
    expect(updatesActionsPollDelay(UPDATES_ACTIONS_WAIT_MS)).toBeNull();
  });
});
