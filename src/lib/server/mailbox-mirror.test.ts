// @vitest-environment node
/** The mailbox mirror through its own interface, with fake adapters for both mailbox worlds. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EmailMessageCommand } from "@/lib/types";
import type { LegacyGmailConnectorAdapter, MailAdapter, MailAdapterFactory } from "./mail-adapters";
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
    applyGmailLabelMutation: vi.fn(),
    isGmailActionSyncEnabled: vi.fn(),
  };
});
vi.mock("./supabase-admin", () => ({ createSupabaseAdmin: () => mocks.db }));
vi.mock("./mail-accounts", () => ({
  MailAccountError: mocks.MailAccountError,
  claimMailAccount: mocks.claimMailAccount,
  releaseMailAccount: mocks.releaseMailAccount,
  requireMailAccounts: () => {},
  loadMailAccount: async (_userId: string, id: string) => mocks.accounts[id],
}));
vi.mock("./mail-adapters", () => ({ createMailAdapter: async () => { throw new Error("The real mailbox was opened."); } }));
vi.mock("./gmail-actions", () => ({
  applyGmailLabelMutation: mocks.applyGmailLabelMutation,
  isGmailActionSyncEnabled: mocks.isGmailActionSyncEnabled,
}));

import { legacyGmailConnectorAdapter } from "./legacy-gmail-mail-adapter";
import {
  MAILBOX_MIRROR_POLICIES, mailboxActionForCommand, mailboxWorldOf, mirrorConversationCommand, mirrorMessageCommand, mirrorOpenedMessage, mirrorReadState,
  type MailboxMirrorCommand,
} from "./mailbox-mirror";

const ALL_COMMANDS: MailboxMirrorCommand[] = [
  "archive", "restore", "mark_fyi", "mark_important", "mark_suggestions", "mark_waiting", "mark_spam", "mark_trash", "not_spam",
  "flag", "unflag", "pin", "unpin", "snooze", "unsnooze", "mute", "unmute", "permanent_delete",
  "add_to_work_queue", "defer_work_queue", "reactivate_work_queue", "complete_work_queue", "remove_from_work_queue",
  "mark_read", "mark_unread",
] satisfies Array<EmailMessageCommand | "mark_read" | "mark_unread">;
const MIRRORED: Partial<Record<MailboxMirrorCommand, string>> = {
  archive: "archive", mark_trash: "trash", mark_spam: "spam", not_spam: "not_spam", restore: "restore",
  flag: "flag", unflag: "unflag", mark_read: "read", mark_unread: "unread",
};
const INBOX = { provider_id: "INBOX", name: "Inbox", role: "inbox" };

function fakeMailbox() {
  const adapter = {
    capabilities: {} as MailAdapter["capabilities"],
    folders: vi.fn(), batch: vi.fn(), send: vi.fn(),
    action: vi.fn<MailAdapter["action"]>(async () => undefined),
    batchReadState: vi.fn<NonNullable<MailAdapter["batchReadState"]>>(async () => undefined),
    close: vi.fn<MailAdapter["close"]>(async () => {}),
  };
  const createAdapter = vi.fn<MailAdapterFactory>(async () => adapter as unknown as MailAdapter);
  return { adapter, createAdapter };
}
function fakeLegacyGmail(enabled = true) {
  return {
    mirrorsActions: vi.fn<LegacyGmailConnectorAdapter["mirrorsActions"]>(async () => enabled),
    action: vi.fn<LegacyGmailConnectorAdapter["action"]>(async (_userId, _action, targets) => ({ successful: targets.map((target) => target.gmailMessageId), failed: [] })),
  };
}
function account(id: string, transport = "gmail_api", syncActions = true) {
  return { id, user_id: "owner", provider: "gmail", transport, email: `${id}@example.test`, status: "connected", enabled: true, sync_actions: syncActions, generation: 1 };
}
function setup(messages: Array<Record<string, unknown>>, mappings: Array<Record<string, unknown>>, extra: Record<string, Array<Record<string, unknown>>> = {}) {
  const db = memoryDb({ email_messages: messages, email_provider_messages: mappings, email_mailbox_actions: [], ...extra });
  mocks.db = db;
  return db;
}
const accountMessage = { id: "m1", account_id: "acc", gmail_message_id: "g-1", provider: "gmail" as const };
const legacyMessage = { id: "m1", account_id: null, gmail_message_id: "g-1", provider: "gmail" as const };

beforeEach(() => {
  process.env.ALBARQUE_MULTI_ACCOUNT_EMAIL = "true";
  mocks.accounts = { acc: account("acc"), imap: account("imap", "imap_smtp"), quiet: account("quiet", "gmail_api", false) };
  mocks.claimMailAccount.mockImplementation(async (_userId: string, id: string) => ({ account: mocks.accounts[id], leaseId: `lease-${id}` }));
});
afterEach(() => {
  delete process.env.ALBARQUE_MULTI_ACCOUNT_EMAIL;
  vi.clearAllMocks();
});

describe("which world a message is in", () => {
  it("is its account while multi-account mail is on, else the legacy Gmail connector, else Albarque", () => {
    expect(mailboxWorldOf(accountMessage)).toBe("account");
    expect(mailboxWorldOf(legacyMessage)).toBe("legacy_gmail");
    expect(mailboxWorldOf({ id: "m1", gmail_message_id: "g-1", provider: "imap" })).toBe("local");
    expect(mailboxWorldOf({ id: "m1" })).toBe("local");
    delete process.env.ALBARQUE_MULTI_ACCOUNT_EMAIL;
    expect(mailboxWorldOf(accountMessage)).toBe("legacy_gmail");
    expect(mailboxWorldOf({ id: "m1", account_id: "acc" })).toBe("local");
  });

  it("names the worlds each policy reaches", () => {
    expect(MAILBOX_MIRROR_POLICIES).toEqual({
      message: { worlds: ["account", "legacy_gmail"] },
      conversation: { worlds: ["account"] },
      read: { worlds: ["account"] },
      open: { worlds: ["account"] },
    });
  });
});

describe("one table maps every command", () => {
  it.each(ALL_COMMANDS)("%s", (command) => {
    expect(mailboxActionForCommand(command)).toBe(MIRRORED[command]);
  });
});

describe("policy message, account world", () => {
  it.each(ALL_COMMANDS)("%s", async (command) => {
    setup([{ id: "m1", account_id: "acc" }], [{ message_id: "m1", provider_id: "p-1", removed: false, email_account_folders: INBOX }]);
    const { adapter, createAdapter } = fakeMailbox();
    const legacyGmail = fakeLegacyGmail();
    const outcome = await mirrorMessageCommand("owner", accountMessage, command, { createAdapter, legacyGmail });
    if (MIRRORED[command]) {
      expect(outcome).toBe("mirrored");
      expect(adapter.action).toHaveBeenCalledExactlyOnceWith({ id: "INBOX", name: "Inbox", role: "inbox" }, "p-1", MIRRORED[command], { removed: false });
      expect(adapter.close).toHaveBeenCalledOnce();
      expect(mocks.releaseMailAccount).toHaveBeenCalledWith(mocks.accounts.acc, "lease-acc", undefined);
    } else {
      expect(outcome).toBe("local-only");
      expect(createAdapter).not.toHaveBeenCalled();
    }
    expect(legacyGmail.mirrorsActions).not.toHaveBeenCalled();
  });

  it("answers queued when the account is busy, and local-only when there is nothing to change", async () => {
    const { createAdapter } = fakeMailbox();
    setup([{ id: "m1", account_id: "acc" }], [{ message_id: "m1", provider_id: "p-1", removed: true, email_account_folders: INBOX }]);
    await expect(mirrorMessageCommand("owner", accountMessage, "flag", { createAdapter })).resolves.toBe("local-only");
    setup([{ id: "m1", account_id: "acc" }], [{ message_id: "m1", provider_id: "p-1", removed: false, email_account_folders: INBOX }]);
    mocks.claimMailAccount.mockRejectedValueOnce(new mocks.MailAccountError("busy", 409, undefined, "MAIL_ACCOUNT_LEASE_UNAVAILABLE"));
    await expect(mirrorMessageCommand("owner", accountMessage, "archive", { createAdapter })).resolves.toBe("queued");
    expect(createAdapter).not.toHaveBeenCalled();
  });
});

describe("policy message, legacy Gmail world", () => {
  it.each(ALL_COMMANDS)("%s", async (command) => {
    const { createAdapter } = fakeMailbox();
    const legacyGmail = fakeLegacyGmail();
    const outcome = await mirrorMessageCommand("owner", legacyMessage, command, { createAdapter, legacyGmail });
    if (MIRRORED[command]) {
      expect(outcome).toBe("mirrored");
      expect(legacyGmail.action).toHaveBeenCalledExactlyOnceWith("owner", MIRRORED[command], [{ emailMessageId: "m1", gmailMessageId: "g-1" }]);
    } else {
      expect(outcome).toBe("local-only");
      expect(legacyGmail.mirrorsActions).not.toHaveBeenCalled();
    }
    expect(createAdapter).not.toHaveBeenCalled();
  });

  it("is local-only while sync-back is off, and throws when Gmail refuses", async () => {
    await expect(mirrorMessageCommand("owner", legacyMessage, "archive", { legacyGmail: fakeLegacyGmail(false) })).resolves.toBe("local-only");
    const refusing = fakeLegacyGmail();
    refusing.action.mockResolvedValue({ successful: [], failed: [{ gmailMessageId: "g-1", error: "Message not found in Gmail (already removed?)." }] });
    await expect(mirrorMessageCommand("owner", legacyMessage, "archive", { legacyGmail: refusing })).rejects.toMatchObject({ name: "GmailMirrorFailedError", message: "Message not found in Gmail (already removed?)." });
  });

  it("leaves Albarque-only mail alone", async () => {
    const legacyGmail = fakeLegacyGmail();
    await expect(mirrorMessageCommand("owner", { id: "m1", provider: "imap" }, "archive", { legacyGmail })).resolves.toBe("local-only");
    expect(legacyGmail.mirrorsActions).not.toHaveBeenCalled();
  });
});

describe("the legacy Gmail connector adapter", () => {
  it.each([
    ["archive", "archive"], ["trash", "trash"], ["spam", "spam"], ["not_spam", "unspam"], ["restore", "restore"],
    ["flag", "star"], ["unflag", "unstar"], ["read", "mark_read"], ["unread", "mark_unread"],
  ] as const)("changes Gmail labels for %s as %s", async (action, label) => {
    mocks.applyGmailLabelMutation.mockResolvedValue({ successful: ["g-1"], failed: [] });
    const targets = [{ emailMessageId: "m1", gmailMessageId: "g-1" }];
    await expect(legacyGmailConnectorAdapter.action("owner", action, targets)).resolves.toEqual({ successful: ["g-1"], failed: [] });
    expect(mocks.applyGmailLabelMutation).toHaveBeenCalledWith("owner", label, targets);
  });

  it("reads the connector's sync-back switch, and refuses to delete", async () => {
    mocks.isGmailActionSyncEnabled.mockResolvedValue(true);
    await expect(legacyGmailConnectorAdapter.mirrorsActions("owner")).resolves.toBe(true);
    await expect(legacyGmailConnectorAdapter.action("owner", "delete", [])).rejects.toThrow("cannot delete");
    expect(mocks.applyGmailLabelMutation).not.toHaveBeenCalled();
  });
});

describe("policy read", () => {
  it("gives every message an outcome and never reaches the legacy connector", async () => {
    setup(
      [{ id: "a1", account_id: "acc" }, { id: "a2", account_id: "acc" }, { id: "a3", account_id: "acc" }, { id: "i1", account_id: "imap" }, { id: "q1", account_id: "quiet" }],
      [
        { message_id: "a1", account_id: "acc", provider_id: "p-a1", removed: false },
        { message_id: "a2", account_id: "acc", provider_id: "p-a2", removed: true },
        { message_id: "i1", account_id: "imap", provider_id: "p-i1", removed: false, email_account_folders: INBOX },
      ],
    );
    const { adapter, createAdapter } = fakeMailbox();
    adapter.action.mockRejectedValue(new mocks.MailAccountError("gone", 404));
    const legacyGmail = fakeLegacyGmail();
    const outcomes = await mirrorReadState("owner", [
      { id: "a1", account_id: "acc" }, { id: "a2", account_id: "acc" }, { id: "a3", account_id: "acc" },
      { id: "i1", account_id: "imap" }, { id: "q1", account_id: "quiet" }, legacyMessage,
    ], "mark_read", { createAdapter, legacyGmail });
    expect(Object.fromEntries(outcomes)).toEqual({ a1: "mirrored", a2: "local-only", a3: "failed", i1: "failed", q1: "local-only", m1: "local-only" });
    expect(adapter.batchReadState).toHaveBeenCalledExactlyOnceWith(["p-a1"], "read");
    expect(legacyGmail.mirrorsActions).not.toHaveBeenCalled();
  });

  it("is local-only for everything while multi-account mail is off", async () => {
    delete process.env.ALBARQUE_MULTI_ACCOUNT_EMAIL;
    const { createAdapter } = fakeMailbox();
    const outcomes = await mirrorReadState("owner", [{ id: "a1", account_id: "acc" }, legacyMessage], "mark_unread", { createAdapter });
    expect(Object.fromEntries(outcomes)).toEqual({ a1: "local-only", m1: "local-only" });
    expect(createAdapter).not.toHaveBeenCalled();
  });
});

describe("policy conversation", () => {
  it("queues the other incoming account messages, then flushes them with the given adapter", async () => {
    const db = setup(
      [{ id: "head", account_id: "acc", direction: "incoming" }, { id: "m2", account_id: "acc", direction: "incoming" }],
      [{ message_id: "m2", account_id: "acc", provider_id: "p-2", removed: false, email_account_folders: INBOX }],
      { email_conversation_members: [{ conversation_id: "c1", message_id: "head" }, { conversation_id: "c1", message_id: "m2" }] },
    );
    const { adapter, createAdapter } = fakeMailbox();
    await expect(mirrorConversationCommand("owner", { id: "head" }, "mark_trash", { createAdapter })).resolves.toEqual({ mirrored: 1, failed: 0 });
    expect(db.writes.find((write) => write.kind === "upsert")?.values).toEqual([expect.objectContaining({ account_id: "acc", message_id: "m2", action: "trash", action_group: "location" })]);
    expect(adapter.action).toHaveBeenCalledExactlyOnceWith({ id: "INBOX", name: "Inbox", role: "inbox" }, "p-2", "trash", { removed: false });
  });

  it("does nothing for a command that stays in Albarque, or while multi-account mail is off", async () => {
    const db = setup([], [], { email_conversation_members: [{ conversation_id: "c1", message_id: "head" }] });
    await expect(mirrorConversationCommand("owner", { id: "head" }, "mark_fyi")).resolves.toEqual({ mirrored: 0, failed: 0 });
    delete process.env.ALBARQUE_MULTI_ACCOUNT_EMAIL;
    await expect(mirrorConversationCommand("owner", { id: "head" }, "archive")).resolves.toEqual({ mirrored: 0, failed: 0 });
    expect(db.writes).toEqual([]);
  });
});

describe("policy open", () => {
  it("schedules a read only for a newly opened message while multi-account mail is on", () => {
    const schedule = vi.fn();
    mirrorOpenedMessage("owner", "m1", { openedAt: "t1", changed: false }, schedule);
    expect(schedule).not.toHaveBeenCalled();
    mirrorOpenedMessage("owner", "m1", { openedAt: "t1", changed: true }, schedule);
    expect(schedule).toHaveBeenCalledOnce();
    delete process.env.ALBARQUE_MULTI_ACCOUNT_EMAIL;
    mirrorOpenedMessage("owner", "m1", { openedAt: "t1", changed: true }, schedule);
    expect(schedule).toHaveBeenCalledOnce();
  });
});
