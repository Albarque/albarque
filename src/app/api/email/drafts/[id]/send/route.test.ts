// @vitest-environment node
/** Pins what the immediate send route reports for a calendar reply's followed events. */
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ sendEmailDraft: vi.fn(), assertEmailDraftAccountCanSend: vi.fn() }));
vi.mock("@/lib/server/supabase-server", () => ({ requireAuthenticatedUser: async () => ({ id: "owner" }), authApiErrorResponse: () => undefined }));
vi.mock("@/lib/server/email-drafts", () => ({ sendEmailDraft: mocks.sendEmailDraft, assertEmailDraftAccountCanSend: mocks.assertEmailDraftAccountCanSend }));
vi.mock("@/lib/server/email-send-queue", () => ({ safeSendEnabled: () => false, enqueueEmailSend: vi.fn(), processQueuedEmailSend: vi.fn() }));

import { POST } from "./route";

const ID = "00000000-0000-4000-8000-000000000001";
const timing = { claimMs: 1, preparationMs: 1, providerMs: 1, finalizationMs: 1, totalMs: 4 };
async function send() {
  const response = await POST(new Request(`http://local/api/email/drafts/${ID}/send`, {
    method: "POST", body: JSON.stringify({}), headers: { "content-type": "application/json" },
  }) as never, { params: Promise.resolve({ id: ID }) });
  return { status: response.status, body: await response.json() };
}

afterEach(() => { vi.clearAllMocks(); });

describe("POST /api/email/drafts/[id]/send", () => {
  it("returns a calendar reply's event mirror outcomes, a failed copy included", async () => {
    const calendarSync = [{ calendarItemId: "event-1", status: "failed", error: "Google is unavailable" }];
    mocks.sendEmailDraft.mockResolvedValue({ sentAt: "2026-12-22T00:00:00.000Z", calendarSync, timing });
    expect(await send()).toEqual({ status: 200, body: { ok: true, sentAt: "2026-12-22T00:00:00.000Z", calendarSync } });
  });

  it("leaves the outcomes out of an ordinary reply", async () => {
    mocks.sendEmailDraft.mockResolvedValue({ sentAt: "2026-12-22T00:00:00.000Z", timing });
    expect(await send()).toEqual({ status: 200, body: { ok: true, sentAt: "2026-12-22T00:00:00.000Z" } });
  });
});
