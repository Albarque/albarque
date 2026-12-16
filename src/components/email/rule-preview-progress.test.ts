import { describe, expect, it } from "vitest";
import { PREVIEW_IDLE_PAUSE_MS, previewProgress } from "./useRulePreview";

type Progress = Parameters<typeof previewProgress>[0];

describe("rule preview progress", () => {
  const base: Progress = { status: "running", completed: 3, failed: 0 };

  it("changes whenever another email is checked", () => {
    expect(previewProgress({ ...base, completed: 4 })).not.toBe(previewProgress(base));
    expect(previewProgress({ ...base, failed: 1 })).not.toBe(previewProgress(base));
    expect(previewProgress({ ...base, status: "succeeded" })).not.toBe(previewProgress(base));
    expect(previewProgress({ ...base })).toBe(previewProgress(base));
  });

  it("only pauses after minutes without progress", () => {
    expect(PREVIEW_IDLE_PAUSE_MS).toBeGreaterThanOrEqual(180_000);
  });
});
