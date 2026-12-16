// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { MailAccountError } from "./mail-accounts";
import { QUEUED_CHANGE_RETRY_WINDOW_MS, retryQueuedMailboxChange } from "./mail-actions";

vi.mock("./supabase-admin", () => ({ createSupabaseAdmin: () => ({}) }));
vi.mock("./mail-adapters", () => ({ createMailAdapter: vi.fn() }));
vi.mock("./mail-accounts", () => ({
  MailAccountError: class MailAccountError extends Error {
    constructor(message: string, readonly status = 400, readonly retryAfterMs = 120000, readonly code?: string, readonly providerStatus?: number) {
      super(message);
    }
  },
  claimMailAccount: vi.fn(),
  releaseMailAccount: vi.fn(),
  requireMailAccounts: vi.fn(),
  loadMailAccount: vi.fn(),
}));

describe("retryQueuedMailboxChange", () => {
  const now = Date.parse("2026-12-16T00:00:00Z");
  const queuedAgo = (ms: number) => new Date(now - ms).toISOString();

  it("keeps retrying a temporary failure well past eight tries", () => {
    expect(retryQueuedMailboxChange(new Error("network"), queuedAgo(6 * 60 * 60_000), now)).toBe(true);
    expect(retryQueuedMailboxChange(new MailAccountError("busy", 503), queuedAgo(3 * 24 * 60 * 60_000), now)).toBe(true);
  });

  it("gives up once the change is a week old", () => {
    expect(retryQueuedMailboxChange(new Error("network"), queuedAgo(QUEUED_CHANGE_RETRY_WINDOW_MS), now)).toBe(false);
  });

  it("gives up at once on a failure that will not pass", () => {
    expect(retryQueuedMailboxChange(new MailAccountError("gone", 404), queuedAgo(1_000), now)).toBe(false);
  });

  it("keeps retrying when the queue time is unknown", () => {
    expect(retryQueuedMailboxChange(new Error("network"), null, now)).toBe(true);
  });
});
