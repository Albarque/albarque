// @vitest-environment node
/**
 * Pins how each Albarque command reaches the mailbox, driven through the callers that run it:
 * which world a message is in (a mail account, the legacy Gmail connector, or Albarque only),
 * which provider action the command becomes, and how each caller's path delivers it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MailAdapter } from "./mail-adapters";
import { memoryDb } from "./mailbox-mirror-test-db";

const mocks = vi.hoisted(() => {
  class MailAccountError extends Error {
    constructor(message: string, readonly status = 400, readonly retryAfterMs = 120000, readonly code?: string, readonly providerStatus?: number) {
      super(message);
    }
  }
  return {
    MailAccountError,
    db: undefined as unknown,
    accounts: {} as Record<string, Record<string, unknown>>,
    claimMailAccount: vi.fn(),
    releaseMailAccount: vi.fn(async () => {}),
    adapter: undefined as unknown,
    createMailAdapter: vi.fn(),
    applyGmailLabelMutation: vi.fn(),
    isGmailActionSyncEnabled: vi.fn(),
    writeEmailTriage: vi.fn(),
    after: vi.fn(),
    markInboxMessageOpened: vi.fn(),
  };
});

vi.mock("./supabase-admin", () => ({ createSupabaseAdmin: () => mocks.db }));
vi.mock("./mail-accounts", () => ({
  MailAccountError: mocks.MailAccountError,
  claimMailAccount: mocks.claimMailAccount,
  releaseMailAccount: mocks.releaseMailAccount,
  requireMailAccounts: () => {},
  loadMailAccount: async (_userId: string, id: string) => {
    const account = mocks.accounts[id];
    if (!account) throw new mocks.MailAccountError("Account not found.", 404);
    return account;
  },
  mailAccountError: () => undefined,
}));
vi.mock("./mail-adapters", () => ({ createMailAdapter: mocks.createMailAdapter }));
vi.mock("./gmail-actions", () => ({
  applyGmailLabelMutation: mocks.applyGmailLabelMutation,
  isGmailActionSyncEnabled: mocks.isGmailActionSyncEnabled,
}));
vi.mock("./email-triage-label-store", () => ({ hydrateEmailLabelsForMessages: async () => new Map() }));
vi.mock("./email-triage-settlement", () => ({
  normalizeEmailTriagePatch: async (_userId: string, patch: unknown) => patch,
  writeEmailTriage: mocks.writeEmailTriage,
  runUserDraftFreshnessSync: async () => {},
}));
vi.mock("./email-triage-rules", () => ({ disableSpamRulesForMessage: async () => {}, recordEmailSenderSignal: async () => {} }));
vi.mock("./email-inbox-projection", () => ({
  inboxScopedMessagesQuery: vi.fn(),
  resolveAttachmentSearchMessageIds: vi.fn(),
  mapEmailMessageRow: (row: { id: string }) => ({ id: row.id }),
  mapInboxMessageRows: async (_userId: string, rows: Array<{ id: string }>) => rows.map((row) => ({ id: row.id })),
  markInboxMessageOpened: mocks.markInboxMessageOpened,
}));
vi.mock("./email-api-error", () => ({ emailApiErrorResponse: () => undefined }));
vi.mock("./supabase-server", () => ({ requireAuthenticatedUser: async () => ({ id: "owner" }), authApiErrorResponse: () => undefined }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), after: mocks.after }));

import { applyBulkEmailMessageAction, applyEmailMessageCommand, updateEmailMessageTriage } from "./email-commands";
import { routeMutedConversationArrival } from "./email-mute";
import { POST as openMessage } from "@/app/api/email/messages/[id]/open/route";

const INBOX = { provider_id: "INBOX", name: "Inbox", role: "inbox" };
type Adapter = MailAdapter & { action: ReturnType<typeof vi.fn>; batchReadState: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> };

function fakeAdapter(): Adapter {
  return {
    capabilities: {} as MailAdapter["capabilities"],
    folders: vi.fn(),
    batch: vi.fn(),
    send: vi.fn(),
    action: vi.fn(async () => undefined),
    batchReadState: vi.fn(async () => undefined),
    close: vi.fn(async () => {}),
  } as unknown as Adapter;
}
function account(id: string, transport = "gmail_api", syncActions = true) {
  return { id, user_id: "owner", provider: transport === "gmail_api" ? "gmail" : "imap", transport, email: `${id}@example.test`, status: "connected", enabled: true, sync_actions: syncActions, generation: 1, lease_id: null, lease_until: null };
}
function message(id: string, values: Record<string, unknown> = {}) {
  return { id, user_id: "owner", account_id: "acc", gmail_message_id: null, provider: "gmail", direction: "incoming", triage_disposition: "inbox", triage_queue: "review", triage_updated_at: "t0", opened_at: null, user_flagged_at: null, user_pinned_at: null, ...values };
}
function mapping(messageId: string, accountId = "acc", values: Record<string, unknown> = {}) {
  return { message_id: messageId, account_id: accountId, provider_id: `p-${messageId}`, removed: false, email_account_folders: INBOX, ...values };
}
function setup(tables: Record<string, Array<Record<string, unknown>>>, rpcs: Parameters<typeof memoryDb>[1] = {}) {
  const db = memoryDb({ email_mailbox_actions: [], ...tables }, rpcs);
  mocks.db = db;
  return db;
}
const queued = () => ((mocks.db as ReturnType<typeof memoryDb>).tables.email_mailbox_actions ?? []).map((row) => ({ message_id: row.message_id, account_id: row.account_id, action: row.action, action_group: row.action_group }));
const adapter = () => mocks.adapter as Adapter;

beforeEach(() => {
  process.env.ALBARQUE_MULTI_ACCOUNT_EMAIL = "true";
  mocks.accounts = { acc: account("acc"), imap: account("imap", "imap_smtp"), quiet: account("quiet", "gmail_api", false) };
  mocks.adapter = fakeAdapter();
  mocks.createMailAdapter.mockImplementation(async () => mocks.adapter);
  mocks.claimMailAccount.mockImplementation(async (_userId: string, id: string) => ({ account: mocks.accounts[id], leaseId: `lease-${id}` }));
  mocks.isGmailActionSyncEnabled.mockResolvedValue(true);
  mocks.applyGmailLabelMutation.mockResolvedValue({ successful: ["g-1"], failed: [] });
  mocks.writeEmailTriage.mockImplementation(async (_userId: string, id: string) => ({ id }));
});
afterEach(() => {
  delete process.env.ALBARQUE_MULTI_ACCOUNT_EMAIL;
  vi.clearAllMocks();
});

describe("a single message's status command", () => {
  const cases: Array<[string, string, string, string]> = [
    // command, current disposition, account action, legacy Gmail action
    ["archive", "inbox", "archive", "archive"],
    ["mark_trash", "inbox", "trash", "trash"],
    ["mark_spam", "inbox", "spam", "spam"],
    ["not_spam", "spam", "not_spam", "unspam"],
    ["restore", "trash", "restore", "restore"],
    ["restore", "spam", "not_spam", "unspam"],
  ];

  it.each(cases)("%s (from %s) leases the account and sends %s", async (command, disposition, action) => {
    setup({ email_messages: [message("m1", { triage_disposition: disposition })], email_provider_messages: [mapping("m1")] });
    await applyEmailMessageCommand("owner", "m1", { command: command as never });
    expect(adapter().action).toHaveBeenCalledWith({ id: "INBOX", name: "Inbox", role: "inbox" }, "p-m1", action, { removed: false });
    expect(mocks.releaseMailAccount).toHaveBeenCalledWith(mocks.accounts.acc, "lease-acc", undefined);
    expect(mocks.applyGmailLabelMutation).not.toHaveBeenCalled();
    expect(queued()).toEqual([]);
  });

  it.each(cases)("%s (from %s) reaches the legacy Gmail connector as %4$s when multi-account mail is off", async (command, disposition, _action, gmail) => {
    delete process.env.ALBARQUE_MULTI_ACCOUNT_EMAIL;
    setup({ email_messages: [message("m1", { triage_disposition: disposition, gmail_message_id: "g-1" })] });
    await applyEmailMessageCommand("owner", "m1", { command: command as never });
    expect(mocks.isGmailActionSyncEnabled).toHaveBeenCalledWith("owner");
    expect(mocks.applyGmailLabelMutation).toHaveBeenCalledWith("owner", gmail, [{ emailMessageId: "m1", gmailMessageId: "g-1" }]);
    expect(mocks.claimMailAccount).not.toHaveBeenCalled();
  });

  it("uses the legacy Gmail connector for a message with no account while multi-account mail is on", async () => {
    setup({ email_messages: [message("m1", { account_id: null, gmail_message_id: "g-1" })] });
    await applyEmailMessageCommand("owner", "m1", { command: "archive" });
    expect(mocks.applyGmailLabelMutation).toHaveBeenCalledWith("owner", "archive", [{ emailMessageId: "m1", gmailMessageId: "g-1" }]);
  });

  it("leaves Gmail alone when its sync-back switch is off, or the message is not Gmail's", async () => {
    mocks.isGmailActionSyncEnabled.mockResolvedValue(false);
    setup({ email_messages: [message("m1", { account_id: null, gmail_message_id: "g-1" }), message("m2", { account_id: null, gmail_message_id: "g-2", provider: "imap" }), message("m3", { account_id: null })] });
    for (const id of ["m1", "m2", "m3"]) await applyEmailMessageCommand("owner", id, { command: "archive" });
    expect(mocks.isGmailActionSyncEnabled).toHaveBeenCalledTimes(1);
    expect(mocks.applyGmailLabelMutation).not.toHaveBeenCalled();
    expect(mocks.writeEmailTriage).toHaveBeenCalledTimes(3);
  });

  it("stops the command when the legacy Gmail connector fails, before Albarque changes", async () => {
    mocks.applyGmailLabelMutation.mockResolvedValue({ successful: [], failed: [{ gmailMessageId: "g-1", error: "Gmail rate-limited the request." }] });
    setup({ email_messages: [message("m1", { account_id: null, gmail_message_id: "g-1" })] });
    await expect(applyEmailMessageCommand("owner", "m1", { command: "archive" })).rejects.toMatchObject({ name: "GmailMirrorFailedError", message: "Gmail rate-limited the request." });
    mocks.applyGmailLabelMutation.mockRejectedValue(new Error("boom"));
    await expect(applyEmailMessageCommand("owner", "m1", { command: "archive" })).rejects.toMatchObject({ name: "GmailMirrorFailedError", message: "boom" });
    expect(mocks.writeEmailTriage).not.toHaveBeenCalled();
  });

  it("does not mirror commands that only change Albarque's status", async () => {
    setup({ email_messages: [message("m1"), message("m2", { account_id: null, gmail_message_id: "g-2" })], email_provider_messages: [mapping("m1")] });
    for (const command of ["mark_fyi", "mark_important", "mark_waiting", "mark_suggestions"] as const) {
      await applyEmailMessageCommand("owner", "m1", { command });
      await applyEmailMessageCommand("owner", "m2", { command });
    }
    expect(mocks.claimMailAccount).not.toHaveBeenCalled();
    expect(mocks.applyGmailLabelMutation).not.toHaveBeenCalled();
  });

  it("queues the change when the account is busy, and Albarque applies it now", async () => {
    mocks.claimMailAccount.mockRejectedValue(new mocks.MailAccountError("busy", 409, undefined, "MAIL_ACCOUNT_LEASE_UNAVAILABLE"));
    setup({ email_messages: [message("m1")], email_provider_messages: [mapping("m1")] });
    await applyEmailMessageCommand("owner", "m1", { command: "archive" });
    expect(mocks.createMailAdapter).not.toHaveBeenCalled();
    expect(queued()).toEqual([{ message_id: "m1", account_id: "acc", action: "archive", action_group: "location" }]);
    expect(mocks.writeEmailTriage).toHaveBeenCalledOnce();
  });

  it("queues the change when the provider fails for now", async () => {
    adapter().action.mockRejectedValue(new mocks.MailAccountError("unavailable", 503));
    setup({ email_messages: [message("m1")], email_provider_messages: [mapping("m1")] });
    await applyEmailMessageCommand("owner", "m1", { command: "mark_trash" });
    expect(queued()).toEqual([{ message_id: "m1", account_id: "acc", action: "trash", action_group: "location" }]);
    expect(mocks.releaseMailAccount).toHaveBeenCalledWith(mocks.accounts.acc, "lease-acc", undefined);
  });

  it("stops the command when the account needs a new sign-in", async () => {
    const reauth = new mocks.MailAccountError("Reconnect this account.", 401);
    adapter().action.mockRejectedValue(reauth);
    setup({ email_messages: [message("m1")], email_provider_messages: [mapping("m1")] });
    await expect(applyEmailMessageCommand("owner", "m1", { command: "archive" })).rejects.toBe(reauth);
    expect(mocks.releaseMailAccount).toHaveBeenCalledWith(mocks.accounts.acc, "lease-acc", reauth);
    expect(mocks.writeEmailTriage).not.toHaveBeenCalled();
    expect(queued()).toEqual([]);
  });

  it("stops the command when the message was never synchronized", async () => {
    setup({ email_messages: [message("m1")], email_provider_messages: [] });
    await expect(applyEmailMessageCommand("owner", "m1", { command: "archive" })).rejects.toMatchObject({ status: 409 });
    expect(mocks.claimMailAccount).not.toHaveBeenCalled();
  });

  it("keeps the change local when the account does not mirror actions", async () => {
    setup({ email_messages: [message("m1", { account_id: "quiet", gmail_message_id: "g-1" })], email_provider_messages: [mapping("m1", "quiet")] });
    await applyEmailMessageCommand("owner", "m1", { command: "archive" });
    expect(mocks.claimMailAccount).not.toHaveBeenCalled();
    expect(mocks.applyGmailLabelMutation).not.toHaveBeenCalled();
    expect(mocks.writeEmailTriage).toHaveBeenCalledOnce();
  });

  it("sends the account's earlier queued changes with this one", async () => {
    setup({
      email_messages: [message("m1"), message("m2")],
      email_provider_messages: [mapping("m1"), mapping("m2")],
      email_mailbox_actions: [{ id: "q-1", user_id: "owner", account_id: "acc", message_id: "m2", action: "read", action_group: "read", folder_id: null, attempts: 0, created_at: new Date().toISOString() }],
    });
    await applyEmailMessageCommand("owner", "m1", { command: "archive" });
    expect(adapter().action.mock.calls.map((call) => [call[1], call[2]])).toEqual([["p-m1", "archive"], ["p-m2", "read"]]);
    expect(queued()).toEqual([]);
  });
});

describe("a marker command", () => {
  it.each([["flag", "flag", "star"], ["unflag", "unflag", "unstar"]])("%s reaches the account as %s and the legacy connector as %s", async (command, action, gmail) => {
    setup({
      email_messages: [message("m1", { user_flagged_at: command === "unflag" ? "t" : null }), message("m2", { account_id: null, gmail_message_id: "g-2", user_flagged_at: command === "unflag" ? "t" : null })],
      email_provider_messages: [mapping("m1")],
    });
    await applyEmailMessageCommand("owner", "m1", { command: command as never });
    await applyEmailMessageCommand("owner", "m2", { command: command as never });
    expect(adapter().action).toHaveBeenCalledWith({ id: "INBOX", name: "Inbox", role: "inbox" }, "p-m1", action, { removed: false });
    expect(mocks.applyGmailLabelMutation).toHaveBeenCalledWith("owner", gmail, [{ emailMessageId: "m2", gmailMessageId: "g-2" }]);
  });

  it("keeps a flag local when the account has no copy of the message", async () => {
    setup({ email_messages: [message("m1")], email_provider_messages: [] });
    await applyEmailMessageCommand("owner", "m1", { command: "flag" });
    expect(mocks.claimMailAccount).not.toHaveBeenCalled();
  });

  it("never mirrors a pin", async () => {
    setup({ email_messages: [message("m1"), message("m2", { account_id: null, gmail_message_id: "g-2" })], email_provider_messages: [mapping("m1")] });
    for (const id of ["m1", "m2"]) await applyEmailMessageCommand("owner", id, { command: "pin" });
    expect(mocks.claimMailAccount).not.toHaveBeenCalled();
    expect(mocks.isGmailActionSyncEnabled).not.toHaveBeenCalled();
  });
});

describe("a conversation command", () => {
  const conversation = () => ({
    email_conversation_members: [
      { user_id: "owner", conversation_id: "c1", message_id: "head" },
      { user_id: "owner", conversation_id: "c1", message_id: "m2" },
      { user_id: "owner", conversation_id: "c1", message_id: "m3" },
      { user_id: "owner", conversation_id: "c1", message_id: "m4" },
      { user_id: "owner", conversation_id: "c1", message_id: "m5" },
    ],
    email_messages: [
      message("head", { gmail_message_id: "g-head" }),
      message("m2"),
      message("m3", { account_id: null, gmail_message_id: "g-3" }),
      message("m4", { direction: "outgoing" }),
      message("m5", { account_id: "quiet" }),
    ],
    email_provider_messages: [mapping("head"), mapping("m2"), mapping("m4"), mapping("m5", "quiet")],
  });
  const rpcs = {
    om_conversation_head_for_message: () => ({ data: [message("head", { gmail_message_id: "g-head" })], error: null }),
    om_restore_conversation_status: () => ({ data: message("head"), error: null }),
  };

  it("leases for the head, then queues and flushes the other incoming account messages", async () => {
    setup(conversation(), rpcs);
    await applyEmailMessageCommand("owner", "m2", { command: "archive", conversation: true });
    expect(adapter().action.mock.calls.map((call) => [call[1], call[2]])).toEqual([["p-head", "archive"], ["p-m2", "archive"]]);
    expect(mocks.claimMailAccount.mock.calls.map((call) => call[1])).toEqual(["acc", "acc"]);
    expect(mocks.applyGmailLabelMutation).not.toHaveBeenCalled();
    expect(queued()).toEqual([]);
  });

  it("leaves the queued members for the next sync when the account is busy", async () => {
    setup(conversation(), rpcs);
    mocks.claimMailAccount.mockImplementationOnce(async (_userId: string, id: string) => ({ account: mocks.accounts[id], leaseId: "lease-head" }))
      .mockRejectedValueOnce(new mocks.MailAccountError("busy", 409, undefined, "MAIL_ACCOUNT_LEASE_UNAVAILABLE"));
    await applyEmailMessageCommand("owner", "m2", { command: "mark_spam", conversation: true });
    expect(adapter().action.mock.calls.map((call) => [call[1], call[2]])).toEqual([["p-head", "spam"]]);
    expect(queued()).toEqual([{ message_id: "m2", account_id: "acc", action: "spam", action_group: "location" }]);
  });

  it("mirrors only the head through the legacy Gmail connector when multi-account mail is off", async () => {
    delete process.env.ALBARQUE_MULTI_ACCOUNT_EMAIL;
    setup(conversation(), rpcs);
    await applyEmailMessageCommand("owner", "m2", { command: "archive", conversation: true });
    expect(mocks.applyGmailLabelMutation).toHaveBeenCalledExactlyOnceWith("owner", "archive", [{ emailMessageId: "head", gmailMessageId: "g-head" }]);
    expect(mocks.claimMailAccount).not.toHaveBeenCalled();
  });

  const archivedHead = (values: Record<string, unknown> = {}) => ({
    om_conversation_head_for_message: () => ({ data: [message("head", { triage_disposition: "archived", gmail_message_id: "g-head", ...values })], error: null }),
    om_restore_conversation_status: () => ({ data: message("head"), error: null }),
  });

  it("undoes a status change on every message the conversation action reached: the head now, the others queued then flushed", async () => {
    setup(conversation(), archivedHead());
    await updateEmailMessageTriage("owner", "m2", { disposition: "inbox", expectedConversationHeadId: "head", expectedUpdatedAt: "t0" });
    expect(adapter().action.mock.calls.map((call) => [call[1], call[2]])).toEqual([["p-head", "restore"], ["p-m2", "restore"]]);
    expect(mocks.claimMailAccount.mock.calls.map((call) => call[1])).toEqual(["acc", "acc"]);
    expect(mocks.applyGmailLabelMutation).not.toHaveBeenCalled();
    expect(queued()).toEqual([]);
  });

  it("undoes spam on the other members as not spam, and leaves them queued when the account is busy", async () => {
    setup(conversation(), archivedHead({ triage_disposition: "spam" }));
    mocks.claimMailAccount.mockImplementationOnce(async (_userId: string, id: string) => ({ account: mocks.accounts[id], leaseId: "lease-head" }))
      .mockRejectedValueOnce(new mocks.MailAccountError("busy", 409, undefined, "MAIL_ACCOUNT_LEASE_UNAVAILABLE"));
    await updateEmailMessageTriage("owner", "m2", { disposition: "inbox", expectedConversationHeadId: "head", expectedUpdatedAt: "t0" });
    expect(adapter().action.mock.calls.map((call) => [call[1], call[2]])).toEqual([["p-head", "not_spam"]]);
    expect(queued()).toEqual([{ message_id: "m2", account_id: "acc", action: "not_spam", action_group: "location" }]);
  });

  it("touches no other member when the undo does not revert the conversation", async () => {
    setup(conversation(), { ...archivedHead(), om_restore_conversation_status: () => ({ data: null, error: { message: "[conflict] Conversation changed." } }) });
    await expect(updateEmailMessageTriage("owner", "m2", { disposition: "inbox", expectedConversationHeadId: "head", expectedUpdatedAt: "t0" })).rejects.toMatchObject({ name: "EmailServiceConflictError" });
    expect(adapter().action.mock.calls.map((call) => [call[1], call[2]])).toEqual([["p-head", "restore"]]);
    expect(queued()).toEqual([]);

    vi.clearAllMocks();
    setup(conversation(), archivedHead());
    await updateEmailMessageTriage("owner", "m2", { queue: "fyi", disposition: "archived", expectedConversationHeadId: "head", expectedUpdatedAt: "t0" });
    expect(mocks.claimMailAccount).not.toHaveBeenCalled();
    expect(queued()).toEqual([]);
  });

  it("undoes a status change on the head alone through the legacy Gmail connector when multi-account mail is off", async () => {
    delete process.env.ALBARQUE_MULTI_ACCOUNT_EMAIL;
    setup(conversation(), archivedHead());
    await updateEmailMessageTriage("owner", "m2", { disposition: "inbox", expectedConversationHeadId: "head", expectedUpdatedAt: "t0" });
    expect(mocks.applyGmailLabelMutation).toHaveBeenCalledExactlyOnceWith("owner", "restore", [{ emailMessageId: "head", gmailMessageId: "g-head" }]);
    expect(mocks.claimMailAccount).not.toHaveBeenCalled();
  });

  it("archives a muted conversation's new arrival through the single-message path", async () => {
    setup({ email_messages: [message("m1")], email_provider_messages: [mapping("m1")] }, { om_route_email_mute_on_arrival: () => ({ data: "muted", error: null }) });
    await expect(routeMutedConversationArrival("owner", { id: "m1", direction: "incoming" })).resolves.toBe("muted");
    expect(adapter().action).toHaveBeenCalledWith({ id: "INBOX", name: "Inbox", role: "inbox" }, "p-m1", "archive", { removed: false });
  });
});

describe("a bulk read change", () => {
  it("mirrors per account: batched, one by one, or not at all", async () => {
    setup({
      email_messages: [message("a1"), message("a2"), message("i1", { account_id: "imap" }), message("q1", { account_id: "quiet" }), message("n1", { account_id: null, gmail_message_id: "g-n1" })],
      email_provider_messages: [mapping("a1"), mapping("a2"), mapping("i1", "imap"), mapping("q1", "quiet")],
    });
    const result = await applyBulkEmailMessageAction("owner", { messageIds: ["a1", "a2", "i1", "q1", "n1"], action: "mark_read" });
    expect(adapter().batchReadState).toHaveBeenCalledExactlyOnceWith(["p-a1", "p-a2"], "read");
    expect(adapter().action.mock.calls.map((call) => [call[1], call[2]])).toEqual([["p-i1", "read"]]);
    expect(mocks.applyGmailLabelMutation).not.toHaveBeenCalled();
    expect(result.errors).toEqual([]);
    expect(result.updated.sort()).toEqual(["a1", "a2", "i1", "n1", "q1"]);
  });

  it("keeps a message's read state when its mailbox refuses the change", async () => {
    adapter().action.mockRejectedValue(new mocks.MailAccountError("gone", 404));
    setup({ email_messages: [message("i1", { account_id: "imap" }), message("i2", { account_id: "imap", opened_at: "t" })], email_provider_messages: [mapping("i1", "imap"), mapping("i2", "imap")] });
    const result = await applyBulkEmailMessageAction("owner", { messageIds: ["i1", "i2"], action: "mark_read" });
    expect(result.errors).toEqual([{ messageId: "i1", error: "Mailbox action failed; local read state was preserved." }]);
    expect(result.updated).toEqual([]);
  });

  it("queues a batch the account cannot take now", async () => {
    mocks.claimMailAccount.mockRejectedValue(new mocks.MailAccountError("busy", 409, undefined, "MAIL_ACCOUNT_LEASE_UNAVAILABLE"));
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      setup({ email_messages: [message("a1", { opened_at: "t" }), message("a2", { opened_at: "t" }), message("a3", { opened_at: "t" })], email_provider_messages: [mapping("a1"), mapping("a2"), mapping("a3", "acc", { removed: true })] });
      const pending = applyBulkEmailMessageAction("owner", { messageIds: ["a1", "a2", "a3"], action: "mark_unread" });
      await vi.runAllTimersAsync();
      const result = await pending;
      expect(queued()).toEqual([
        { message_id: "a1", account_id: "acc", action: "unread", action_group: "read" },
        { message_id: "a2", account_id: "acc", action: "unread", action_group: "read" },
      ]);
      expect(result.updated.sort()).toEqual(["a1", "a2", "a3"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("never reaches a mailbox when multi-account mail is off", async () => {
    delete process.env.ALBARQUE_MULTI_ACCOUNT_EMAIL;
    setup({ email_messages: [message("a1"), message("n1", { account_id: null, gmail_message_id: "g-n1" })], email_provider_messages: [mapping("a1")] });
    const result = await applyBulkEmailMessageAction("owner", { messageIds: ["a1", "n1"], action: "mark_read" });
    expect(mocks.claimMailAccount).not.toHaveBeenCalled();
    expect(mocks.applyGmailLabelMutation).not.toHaveBeenCalled();
    expect(result.updated.sort()).toEqual(["a1", "n1"]);
  });
});

describe("opening a message", () => {
  const open = (id: string) => openMessage(new Request(`http://local/api/email/messages/${id}/open`, { method: "POST" }), { params: Promise.resolve({ id }) });

  it("mirrors read after the response, unless a newer change replaced it", async () => {
    mocks.markInboxMessageOpened.mockResolvedValue({ openedAt: "t1", changed: true });
    setup({ email_messages: [message("m1", { opened_at: "t1" }), message("m2", { opened_at: null })], email_provider_messages: [mapping("m1"), mapping("m2")] });
    const response = await open("m1");
    expect(await response.json()).toEqual({ openedAt: "t1" });
    expect(mocks.after).toHaveBeenCalledOnce();
    expect(adapter().action).not.toHaveBeenCalled();
    await (mocks.after.mock.calls[0]![0] as () => Promise<void>)();
    expect(adapter().action).toHaveBeenCalledWith({ id: "INBOX", name: "Inbox", role: "inbox" }, "p-m1", "read", { removed: false });

    await open("m2");
    await (mocks.after.mock.calls[1]![0] as () => Promise<void>)();
    expect(adapter().action).toHaveBeenCalledOnce();
    expect(mocks.releaseMailAccount).toHaveBeenCalledTimes(2);
  });

  it("logs a failed read mirror without a message body or address", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.markInboxMessageOpened.mockResolvedValue({ openedAt: "t1", changed: true });
    setup({ email_messages: [message("m1", { opened_at: "t1" })], email_provider_messages: [] });
    await open("m1");
    await (mocks.after.mock.calls[0]![0] as () => Promise<void>)();
    expect(warn).toHaveBeenCalledWith("[email-open] Could not sync read to mailbox", { messageId: "m1", errorName: "Error" });
    warn.mockRestore();
  });

  it("schedules nothing when the message was already open or multi-account mail is off", async () => {
    setup({ email_messages: [message("m1", { opened_at: "t1" })] });
    mocks.markInboxMessageOpened.mockResolvedValue({ openedAt: "t1", changed: false });
    await open("m1");
    delete process.env.ALBARQUE_MULTI_ACCOUNT_EMAIL;
    mocks.markInboxMessageOpened.mockResolvedValue({ openedAt: "t1", changed: true });
    await open("m1");
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it("never sends read to the legacy Gmail connector", async () => {
    mocks.markInboxMessageOpened.mockResolvedValue({ openedAt: "t1", changed: true });
    setup({ email_messages: [message("m1", { account_id: null, gmail_message_id: "g-1", opened_at: "t1" })] });
    await open("m1");
    await (mocks.after.mock.calls[0]![0] as () => Promise<void>)();
    expect(mocks.applyGmailLabelMutation).not.toHaveBeenCalled();
    expect(mocks.claimMailAccount).not.toHaveBeenCalled();
  });
});
