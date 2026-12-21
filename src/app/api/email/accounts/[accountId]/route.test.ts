// @vitest-environment node
/** Pins the mail-account settings route: its checks, its guarded write and its responses. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryDb } from "@/lib/server/mailbox-mirror-test-db";

const mocks = vi.hoisted(() => ({ db: undefined as unknown, requestRecentMailTriage: vi.fn() }));
vi.mock("@/lib/server/supabase-admin", () => ({ createSupabaseAdmin: () => mocks.db }));
vi.mock("@/lib/server/supabase-server", () => ({ requireAuthenticatedUser: async () => ({ id: "owner" }), authApiErrorResponse: () => undefined }));
vi.mock("@/lib/server/email-recent-triage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/server/email-recent-triage")>()),
  requestRecentMailTriage: mocks.requestRecentMailTriage,
}));

import { PATCH } from "./route";

const ID = "00000000-0000-4000-8000-000000000001";
function stored(values: Record<string, unknown> = {}) {
  return {
    id: ID, user_id: "owner", provider: "gmail", transport: "gmail_api", email: "owner@example.test", status: "connected",
    enabled: true, sync_actions: false, generation: 4, lease_id: null, lease_until: null, chat_search_enabled: false,
    ai_enabled: false, learning_source_enabled: false, drafting_overrides: { tone: "warm" }, ...values,
  };
}
function setup(values: Record<string, unknown> = {}, rpcs: Parameters<typeof memoryDb>[1] = {}) {
  const db = memoryDb({ email_accounts: [stored(values)] }, rpcs);
  mocks.db = db;
  return db;
}
async function patch(body: unknown, id = ID) {
  const response = await PATCH(new Request(`http://local/api/email/accounts/${id}`, {
    method: "PATCH", body: typeof body === "string" ? body : JSON.stringify(body), headers: { "content-type": "application/json" },
  }), { params: Promise.resolve({ accountId: id }) });
  return { status: response.status, body: await response.json() };
}

beforeEach(() => {
  process.env.ALBARQUE_MULTI_ACCOUNT_EMAIL = "true";
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-21T00:00:00.000Z"));
});
afterEach(() => {
  vi.useRealTimers();
  delete process.env.ALBARQUE_MULTI_ACCOUNT_EMAIL;
  vi.clearAllMocks();
});

describe("PATCH /api/email/accounts/[accountId]", () => {
  it("is unavailable while multi-account mail is off", async () => {
    delete process.env.ALBARQUE_MULTI_ACCOUNT_EMAIL;
    setup();
    expect(await patch({ enabled: false })).toEqual({ status: 503, body: { error: "Multi-account email setup is not enabled.", setupRequired: true } });
  });

  it("finds the account before it reads the body", async () => {
    setup();
    expect(await patch("{not json", "00000000-0000-4000-8000-000000000009")).toEqual({ status: 404, body: { error: "Account not found." } });
    expect(await patch("{not json")).toEqual({ status: 500, body: { error: "Unable to update email account." } });
  });

  it("extends the imported history through the database", async () => {
    const extend = vi.fn(() => ({ data: null, error: null }));
    setup({}, { om_extend_mail_history: extend });
    expect(await patch({ importSince: "2025-01-01T00:00:00Z" })).toEqual({ status: 200, body: { ok: true } });
    expect(extend).toHaveBeenCalledWith({ p_user_id: "owner", p_account_id: ID, p_since: "2025-01-01T00:00:00Z" });
    expect(await patch({ importSince: "yesterday" })).toEqual({ status: 400, body: { error: "Invalid import date." } });
    extend.mockReturnValue({ data: null, error: { message: "busy" } as never });
    expect(await patch({ importSince: "2025-01-01T00:00:00Z" })).toEqual({ status: 409, body: { error: "Choose an earlier date and retry when the account is idle." } });
    setup({ enabled: false });
    expect(await patch({ importSince: "2025-01-01T00:00:00Z" })).toEqual({ status: 409, body: { error: "Enable this account before importing history." } });
  });

  it("turns chat search off at once, even while the account is busy", async () => {
    const db = setup({ chat_search_enabled: true, lease_until: "2026-12-21T00:01:00.000Z" });
    expect(await patch({ chatSearchEnabled: false })).toEqual({ status: 200, body: { ok: true } });
    expect(db.writes).toEqual([{ table: "email_accounts", kind: "update", values: { chat_search_enabled: false, updated_at: "2026-12-21T00:00:00.000Z" }, filters: [["eq", "user_id", "owner"], ["eq", "id", ID]] }]);
    expect(db.tables.email_accounts![0]).toMatchObject({ chat_search_enabled: false, generation: 4 });
  });

  it("writes the settings at the next generation while the account is idle", async () => {
    const db = setup({ lease_until: "2026-12-20T23:59:00.000Z" });
    expect(await patch({ enabled: false, syncActions: true, displayName: "  Owner\n Name ", draftingOverrides: { closingPhrase: " Best " } })).toEqual({ status: 200, body: { ok: true } });
    expect(db.writes).toEqual([{
      table: "email_accounts", kind: "update",
      values: { chat_search_enabled: false, display_name: "Owner Name", sync_actions: true, enabled: false, drafting_overrides: { tone: "warm", closingPhrase: "Best" }, generation: 5, updated_at: "2026-12-21T00:00:00.000Z" },
      filters: [["eq", "user_id", "owner"], ["eq", "id", ID], ["eq", "generation", 4], ["or", "lease_until.is.null,lease_until.lte.2026-12-21T00:00:00.000Z"]],
    }]);
  });

  it("refuses a busy account, and a write that lost a race", async () => {
    setup({ lease_until: "2026-12-21T00:01:00.000Z" });
    expect(await patch({ aiEnabled: true })).toEqual({ status: 409, body: { error: "Account is busy. Retry shortly." } });
    const raced = memoryDb({ email_accounts: [stored()] });
    mocks.db = { ...raced, from: (table: string) => {
      const chain = raced.from(table) as Record<string, (...args: unknown[]) => unknown>;
      const update = chain.update!;
      chain.update = (values: unknown) => { raced.tables.email_accounts![0]!.generation = 5; return update(values); };
      return chain;
    } };
    expect(await patch({ aiEnabled: true })).toEqual({ status: 409, body: { error: "Account changed. Reload and retry." } });
  });

  it("checks every field before it writes", async () => {
    const db = setup({ status: "reauth_required" });
    expect(await patch({})).toEqual({ status: 400, body: { error: "Choose an account setting to update." } });
    expect(await patch({ displayName: 3 })).toEqual({ status: 400, body: { error: "The name must be text." } });
    expect(await patch({ enabled: "yes" })).toEqual({ status: 400, body: { error: "Account switches must be true or false." } });
    expect(await patch({ chatSearchEnabled: true, enabled: true })).toEqual({ status: 400, body: { error: "Change chat search separately." } });
    expect(await patch({ chatSearchEnabled: true })).toEqual({ status: 409, body: { error: "Connect and enable a searchable mailbox first." } });
    expect(await patch({ draftingOverrides: "loud" })).toEqual({ status: 400, body: { error: "Invalid account drafting settings." } });
    expect(await patch({ aiEnabled: false, recentTriageDays: 7 })).toEqual({ status: 400, body: { error: "Choose how much recent mail to sort when turning on Automatic AI." } });
    expect(await patch({ enabled: true })).toEqual({ status: 409, body: { error: "Reconnect this account before enabling it." } });
    expect(db.writes).toEqual([]);
  });

  it("asks for recent mail to be sorted after turning on Automatic AI", async () => {
    setup();
    mocks.requestRecentMailTriage.mockResolvedValue("accepted");
    expect(await patch({ aiEnabled: true, recentTriageDays: 7 })).toEqual({ status: 200, body: { ok: true, recentTriage: "accepted" } });
    expect(mocks.requestRecentMailTriage).toHaveBeenCalledWith("owner", ID, 7);
    mocks.requestRecentMailTriage.mockRejectedValue(new Error("down"));
    setup();
    expect(await patch({ aiEnabled: true, recentTriageDays: 7 })).toEqual({ status: 200, body: { ok: true, recentTriage: "unavailable" } });
  });
});
