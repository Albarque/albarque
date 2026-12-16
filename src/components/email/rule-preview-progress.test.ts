import { describe, expect, it } from "vitest";
import { PREVIEW_IDLE_PAUSE_MS, previewProgress } from "./useRulePreview";

describe("rule preview progress", () => {
  it("changes whenever another email is checked", () => {
    const base = { status: "running", completed: 3, failed: 0 };
    expect(previewProgress({ ...base, completed: 4 } as never)).not.toBe(previewProgress(base as never));
    expect(previewProgress({ ...base, failed: 1 } as never)).not.toBe(previewProgress(base as never));
    expect(previewProgress({ ...base, status: "done" } as never)).not.toBe(previewProgress(base as never));
    expect(previewProgress({ ...base } as never)).toBe(previewProgress(base as never));
  });

  it("only pauses after minutes without progress", () => {
    expect(PREVIEW_IDLE_PAUSE_MS).toBeGreaterThanOrEqual(180_000);
  });
});
