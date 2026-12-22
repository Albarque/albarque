// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mailCapabilities, type MailTransport } from "@/lib/email-accounts";
import type { MailAdapter, MailAdapterFactory, MailBatch, MailFolder } from "./mail-adapters";
import type { StoredMailAccount } from "./mail-accounts";

type Recorded = (...args: unknown[]) => Promise<void>;
const mocks = vi.hoisted(() => ({
  db: undefined as unknown,
  account: undefined as unknown,
  claimMailAccount: vi.fn(),
  releaseMailAccount: vi.fn<Recorded>(async () => {}),
  closeMailRemovedFromProviderInbox: vi.fn<Recorded>(async () => {}),
  reopenMailBackInProviderInbox: vi.fn<Recorded>(async () => {}),
  createMailAdapter: vi.fn<Recorded>(async () => { throw new Error("The real mailbox was opened."); }),
}));

vi.mock("./supabase-admin", () => ({ createSupabaseAdmin: () => mocks.db }));
vi.mock("./mail-accounts", () => ({
  MailAccountError: class MailAccountError extends Error {
    constructor(message: string, readonly status = 400, readonly retryAfterMs = 120000, readonly code?: string, readonly providerStatus?: number) {
      super(message);
    }
  },
  claimMailAccount: mocks.claimMailAccount,
  releaseMailAccount: mocks.releaseMailAccount,
  requireMailAccounts: () => {},
  loadMailAccount: async () => mocks.account,
}));
vi.mock("./mail-adapters", () => ({ createMailAdapter: mocks.createMailAdapter }));
vi.mock("./mail-imap-connection", () => ({ imapSyncSignal: () => undefined }));
vi.mock("./email-gmail-archive", () => ({
  closeMailRemovedFromProviderInbox: mocks.closeMailRemovedFromProviderInbox,
  reopenMailBackInProviderInbox: mocks.reopenMailBackInProviderInbox,
}));
vi.mock("./mail-notifications", () => ({ notifyNewMail: vi.fn(async () => {}) }));
vi.mock("./email-connectors", () => ({ ensureEmailRoute: vi.fn() }));
vi.mock("./email-inbound-routing", () => ({ routeInboundEmail: vi.fn() }));
vi.mock("./email-search-import", () => ({ syncImportPlacement: vi.fn(() => "inbox") }));

import { ensureEmailRoute } from "./email-connectors";
import { routeInboundEmail } from "./email-inbound-routing";
import { importAccountMail, syncMailAccount } from "./mail-sync";
import { mirrorMessageCommand } from "./mailbox-mirror";

/** A Supabase stand-in: every query on a table answers with that table's rows. */
function fakeDb(rows: Record<string, unknown[]>) {
  const rpc = vi.fn<(name: string, args?: unknown) => Promise<{ data: null; error: null }>>(async () => ({ data: null, error: null }));
  const from = (table: string) => {
    const result = { data: rows[table] ?? [], error: null };
    const chain: Record<string, unknown> = {
      maybeSingle: async () => ({ data: (rows[table] ?? [])[0] ?? null, error: null }),
      single: async () => ({ data: (rows[table] ?? [])[0] ?? null, error: null }),
      then: (resolve: (value: typeof result) => unknown, reject: (reason: unknown) => unknown) =>
        Promise.resolve(result).then(resolve, reject),
    };
    for (const method of ["select", "eq", "in", "not", "lte", "order", "range", "limit", "update", "upsert", "insert", "delete"])
      chain[method] = () => chain;
    return chain;
  };
  return { from, rpc };
}

/** A mailbox in memory, with the capabilities of the transport it stands in for. */
function fakeAdapter(transport: MailTransport, folders: MailFolder[], batch: MailBatch) {
  const adapter = {
    capabilities: mailCapabilities(transport),
    folders: vi.fn<MailAdapter["folders"]>(async () => folders),
    batch: vi.fn<MailAdapter["batch"]>(async () => batch),
    send: vi.fn<MailAdapter["send"]>(async () => ({ id: "sent", accepted: true })),
    action: vi.fn<MailAdapter["action"]>(async () => undefined),
    close: vi.fn<MailAdapter["close"]>(async () => {}),
  } satisfies MailAdapter;
  const factory = vi.fn<MailAdapterFactory>(async () => adapter);
  return { adapter, factory };
}

function account(transport: MailTransport): StoredMailAccount {
  return {
    id: "account-1", user_id: "owner", provider: transport === "gmail_api" ? "gmail" : "imap", transport,
    email: "owner@example.test", status: "connected", sync_actions: false, enabled: true,
    import_since: "2026-01-01T00:00:00Z", last_sync_at: null, retry_at: null, last_error: null, generation: 1,
    encrypted_credentials: null, lease_id: "lease-1", lease_until: null, legacy_connector_id: null,
  };
}

beforeEach(() => {
  process.env.ALBARQUE_MULTI_ACCOUNT_EMAIL = "true";
});
afterEach(() => {
  delete process.env.ALBARQUE_MULTI_ACCOUNT_EMAIL;
  vi.clearAllMocks();
});

describe("syncMailAccount through a fake mailbox", () => {
  const storedFolder = { id: "folder-1", provider_id: "ALL", name: "All mail", role: "all", cursor: {}, last_sync_at: null };
  const known = [
    { provider_id: "archived", message_id: "message-archived" },
    { provider_id: "in-inbox", message_id: "message-in-inbox" },
  ];
  const batch: MailBatch = {
    items: [{ id: "archived", flags: [], read: true }, { id: "in-inbox", flags: ["INBOX"], read: false }],
    cursor: { history: "2" },
  };

  it("reads Inbox state from labels when the mailbox keeps it there", async () => {
    const synced = account("gmail_api");
    mocks.claimMailAccount.mockResolvedValue({ account: synced, leaseId: "lease-1" });
    const db = fakeDb({ email_account_folders: [storedFolder], email_provider_messages: known });
    mocks.db = db;
    const { adapter, factory } = fakeAdapter("gmail_api", [{ id: "ALL", name: "All mail", role: "all" }], batch);

    await expect(syncMailAccount("owner", "account-1", factory)).resolves.toEqual({ imported: 0, folders: 1, more: false });

    expect(factory).toHaveBeenCalledWith(synced, synced.email, undefined);
    expect(mocks.createMailAdapter).not.toHaveBeenCalled();
    expect(adapter.batch).toHaveBeenCalledWith({ id: "ALL", name: "All mail", role: "all" }, {}, synced.import_since, expect.any(Function));
    expect(db.rpc).toHaveBeenCalledWith("om_commit_mail_batch", expect.objectContaining({ p_cursor: { history: "2" } }));
    expect(mocks.closeMailRemovedFromProviderInbox).toHaveBeenCalledWith("owner", "gmail_api", ["message-archived"], db, new Map());
    expect(mocks.reopenMailBackInProviderInbox).toHaveBeenCalledWith("owner", "gmail_api", ["message-in-inbox"], db);
    expect(adapter.close).toHaveBeenCalledOnce();
    expect(mocks.releaseMailAccount).toHaveBeenCalledWith(synced, "lease-1", undefined, true, undefined);
  });

  it("reads Inbox state from folders when the mailbox has no system labels", async () => {
    const synced = account("imap_smtp");
    mocks.claimMailAccount.mockResolvedValue({ account: synced, leaseId: "lease-1" });
    const db = fakeDb({ email_account_folders: [storedFolder], email_provider_messages: known });
    mocks.db = db;
    const { adapter, factory } = fakeAdapter("imap_smtp", [{ id: "ALL", name: "All mail", role: "all" }], batch);

    await syncMailAccount("owner", "account-1", factory);

    // An IMAP "All Mail" folder is not the Inbox, and its flags say nothing about the Inbox.
    expect(adapter.batch).toHaveBeenCalledOnce();
    expect(mocks.closeMailRemovedFromProviderInbox).not.toHaveBeenCalled();
    expect(mocks.reopenMailBackInProviderInbox).not.toHaveBeenCalled();
    expect(adapter.close).toHaveBeenCalledOnce();
  });

  it("never opens a mailbox for an account that cannot sync", async () => {
    const synced = account("legacy_smtp");
    mocks.claimMailAccount.mockResolvedValue({ account: synced, leaseId: "lease-1" });
    mocks.db = fakeDb({});
    const { factory } = fakeAdapter("legacy_smtp", [], { items: [], cursor: {} });

    await expect(syncMailAccount("owner", "account-1", factory)).rejects.toThrow("Reconnect with OAuth");
    expect(factory).not.toHaveBeenCalled();
    expect(mocks.releaseMailAccount).toHaveBeenCalledOnce();
  });
});

describe("importAccountMail finds the stored message", () => {
  /** email_messages answers no row by import key, and one row by Gmail id; every lookup is listed. */
  function messagesDb() {
    const lookups: string[] = [];
    const from = (table: string) => {
      const filters: string[] = [];
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: (column: string, value: unknown) => { filters.push(`${column}=${String(value)}`); return chain; },
        in: (column: string, values: unknown[]) => { filters.push(`${column} in ${values.join(",")}`); return chain; },
        limit: () => chain,
        single: async () => {
          lookups.push(`${table} single ${filters.join(" ")}`);
          return { data: null, error: { code: "PGRST116", message: "no rows" } };
        },
        maybeSingle: async () => {
          lookups.push(`${table} maybeSingle ${filters.join(" ")}`);
          return { data: filters.includes("gmail_message_id=gm-1") ? { id: "message-sent" } : null, error: null };
        },
      };
      return chain;
    };
    return { db: { from }, lookups };
  }
  const item = { id: "gm-1", flags: ["SENT"], raw: Buffer.from("From: owner@example.test\r\nTo: ana@example.test\r\nSubject: Hi\r\n\r\nBody\r\n") };

  beforeEach(() => {
    vi.mocked(ensureEmailRoute).mockResolvedValue({ route_key: "route-1" } as Awaited<ReturnType<typeof ensureEmailRoute>>);
  });

  it("maps a Gmail message admitted as this mailbox's copy under another import key to that copy", async () => {
    const { db, lookups } = messagesDb();
    mocks.db = db;
    vi.mocked(routeInboundEmail).mockResolvedValue({ routed: true, duplicate: true });
    await expect(importAccountMail(account("gmail_api"), item, "all")).resolves.toBe("message-sent");
    expect(lookups.at(-1)).toBe("email_messages maybeSingle user_id=owner account_id=account-1 gmail_message_id=gm-1");
  });

  it("still fails when a new message was not stored under its import key", async () => {
    const { db, lookups } = messagesDb();
    mocks.db = db;
    vi.mocked(routeInboundEmail).mockResolvedValue({ routed: true, duplicate: false });
    await expect(importAccountMail(account("gmail_api"), item, "all")).rejects.toThrow("Imported message was not persisted.");
    expect(lookups.some((lookup) => lookup.includes("gmail_message_id"))).toBe(false);
  });
});

describe("mirrorMessageCommand through a fake mailbox", () => {
  const sourceHash = "a".repeat(64);
  const rows = {
    email_messages: [{ account_id: "account-1", message_id: "<moved@example.test>", resend_email_id: `account:account-1:${sourceHash}` }],
    email_provider_messages: [{ provider_id: "42", removed: false, email_account_folders: { provider_id: "Archive", name: "Archive", role: "archive" } }],
    email_mailbox_actions: [],
  };

  it("finds a message moved back by its Message-ID and import hash when ids belong to a folder", async () => {
    const mirrored = { ...account("imap_smtp"), sync_actions: true };
    mocks.account = mirrored;
    mocks.claimMailAccount.mockResolvedValue({ account: mirrored, leaseId: "lease-1" });
    mocks.db = fakeDb(rows);
    const { adapter, factory } = fakeAdapter("imap_smtp", [], { items: [], cursor: {} });

    await expect(mirrorMessageCommand("owner", { id: "message-1", account_id: "account-1" }, "restore", { createAdapter: factory })).resolves.toBe("mirrored");

    expect(mocks.createMailAdapter).not.toHaveBeenCalled();
    expect(adapter.action).toHaveBeenCalledWith(
      { id: "Archive", name: "Archive", role: "archive" }, "42", "restore",
      { removed: false, messageIdHeader: "<moved@example.test>", imapSourceHash: sourceHash },
    );
    expect(adapter.close).toHaveBeenCalledOnce();
    expect(mocks.releaseMailAccount).toHaveBeenCalledWith(mirrored, "lease-1", undefined);
  });

  it("sends the provider id alone when ids stay with the message", async () => {
    const mirrored = { ...account("gmail_api"), sync_actions: true };
    mocks.account = mirrored;
    mocks.claimMailAccount.mockResolvedValue({ account: mirrored, leaseId: "lease-1" });
    mocks.db = fakeDb(rows);
    const { adapter, factory } = fakeAdapter("gmail_api", [], { items: [], cursor: {} });

    await mirrorMessageCommand("owner", { id: "message-1", account_id: "account-1" }, "restore", { createAdapter: factory });

    expect(adapter.action).toHaveBeenCalledWith({ id: "Archive", name: "Archive", role: "archive" }, "42", "restore", { removed: false });
  });

  it("keeps the change local, without a mailbox, when the account does not mirror actions", async () => {
    const local = account("imap_smtp");
    mocks.account = local;
    mocks.db = fakeDb(rows);
    const { factory } = fakeAdapter("imap_smtp", [], { items: [], cursor: {} });

    await expect(mirrorMessageCommand("owner", { id: "message-1", account_id: "account-1" }, "archive", { createAdapter: factory })).resolves.toBe("local-only");
    expect(factory).not.toHaveBeenCalled();
    expect(mocks.claimMailAccount).not.toHaveBeenCalled();
  });
});
