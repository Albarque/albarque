import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/client";
import type { EmailLabelPolicyVersionSummary } from "@/lib/types";

const mocks = vi.hoisted(() => {
  const getEmailLabelPolicyPreview = vi.fn();
  // One stable transport, so the hook's effect does not restart on every render.
  const transport = { mailLabels: { getEmailLabelPolicyPreview, startEmailLabelInterpretation: vi.fn() } };
  return { getEmailLabelPolicyPreview, transport };
});
vi.mock("@/lib/product-transport/context", () => ({ useProductTransport: () => mocks.transport }));

import {
  interpretationPollPlan,
  readFailurePlan,
  STALL_AFTER_MS,
  useCategoryInterpretationLifecycle,
} from "./category-interpretation-lifecycle";

const version = (fields: Partial<EmailLabelPolicyVersionSummary>) =>
  ({ id: "v1", status: "compiling", previewStatus: "pending", previewTotal: 0, previewCompleted: 0, ...fields }) as EmailLabelPolicyVersionSummary;
const read = (fields: Partial<EmailLabelPolicyVersionSummary>) => ({ preview: { version: version(fields), messages: [] } });

describe("interpretationPollPlan", () => {
  it("polls quickly at first and says nothing yet", () => {
    expect(interpretationPollPlan(0)).toEqual({ delayMs: 250, delayed: false, stalled: false });
    expect(interpretationPollPlan(4_999).delayMs).toBe(250);
  });

  it("slows down after five seconds", () => {
    expect(interpretationPollPlan(5_000)).toEqual({ delayMs: 2_000, delayed: false, stalled: false });
  });

  it("says it is taking longer from fifteen seconds, without giving up", () => {
    expect(interpretationPollPlan(14_999).delayed).toBe(false);
    expect(interpretationPollPlan(15_000).delayed).toBe(true);
    expect(interpretationPollPlan(60_000)).toEqual({ delayMs: 2_000, delayed: true, stalled: false });
  });

  it("waits past the server's 180 second limit before calling the work stalled", () => {
    expect(STALL_AFTER_MS).toBeGreaterThan(180_000);
    expect(interpretationPollPlan(180_000).stalled).toBe(false);
    expect(interpretationPollPlan(STALL_AFTER_MS - 1).stalled).toBe(false);
  });

  it("keeps polling slowly once stalled, so a late result still shows", () => {
    expect(interpretationPollPlan(STALL_AFTER_MS)).toEqual({ delayMs: 10_000, delayed: false, stalled: true });
  });
});

describe("readFailurePlan", () => {
  it("checks again after a network failure or a server error", () => {
    expect(readFailurePlan(new Error("offline"), 0)).toEqual({ retry: true, delayMs: 10_000, stalled: false });
    expect(readFailurePlan(new ApiError(503, "busy"), 0).retry).toBe(true);
    expect(readFailurePlan(new ApiError(429, "slow down"), 0).retry).toBe(true);
    expect(readFailurePlan(new ApiError(408, "timeout"), 0).retry).toBe(true);
  });

  it("calls the work stalled once a failing read passes the stall time", () => {
    expect(readFailurePlan(new Error("offline"), STALL_AFTER_MS).stalled).toBe(true);
  });

  it("stops on a read the server refuses for good", () => {
    expect(readFailurePlan(new ApiError(404, "gone"), 0)).toEqual({ retry: false, delayMs: 0, stalled: true });
    expect(readFailurePlan(new ApiError(403, "forbidden"), 0).retry).toBe(false);
  });
});

describe("useCategoryInterpretationLifecycle", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mocks.getEmailLabelPolicyPreview.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  async function observe() {
    const hook = renderHook(() => useCategoryInterpretationLifecycle());
    await act(async () => {
      hook.result.current.observe("label-1", "v1");
      await vi.advanceTimersByTimeAsync(0);
    });
    return hook;
  }

  it("keeps checking after a failed read and shows the late result", async () => {
    mocks.getEmailLabelPolicyPreview
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(read({ status: "ready", previewStatus: "succeeded" }));
    const { result } = await observe();
    expect(result.current.error).toBe("offline");
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(mocks.getEmailLabelPolicyPreview).toHaveBeenCalledTimes(2);
    expect(result.current.state).toBe("ready");
    expect(result.current.error).toBe("");
  });

  it("stops and offers Retry when the server refuses the read", async () => {
    mocks.getEmailLabelPolicyPreview.mockRejectedValue(new ApiError(404, "gone"));
    const { result } = await observe();
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(mocks.getEmailLabelPolicyPreview).toHaveBeenCalledTimes(1);
    expect(result.current.stalled).toBe(true);
    expect(result.current.error).toBe("gone");
  });

  it("gives the preview its own wait after compiling", async () => {
    const startedAt = Date.now();
    mocks.getEmailLabelPolicyPreview.mockImplementation(async () =>
      Date.now() - startedAt < 190_000 ? read({ status: "compiling" }) : read({ status: "previewing", previewStatus: "running" }));
    const { result } = await observe();
    await act(async () => { await vi.advanceTimersByTimeAsync(195_000); });
    expect(result.current.state).toBe("preview");
    expect(result.current.stalled).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(100_000); });
    expect(result.current.stalled).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(110_000); });
    expect(result.current.stalled).toBe(true);
  });
});
