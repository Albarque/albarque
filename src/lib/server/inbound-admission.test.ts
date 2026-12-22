// @vitest-environment node
// Inbound admission through its store seam: an in-memory store stands in for the database
// and storage, so these tests read the order of stages, dedupe and recovery directly.
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EmailAttachmentSummary } from "@/lib/types";
import { attachmentRowIdentity } from "./email-attachment-identity";
import { routeInboundEmail, type InboundMessage } from "./email-inbound-routing";
import type { InboundAdmissionStore, NewAttachmentRow, StoredAttachmentRow, StoredInboundMessage } from "./inbound-admission-store";
import { gmailProviderPlacement } from "./provider-placement";

type Row = Record<string, unknown> & { id: string };

/** A store that keeps everything in memory and lists each call it receives, in order. */
/** raceOnInsert: another writer stores the same message first, under racedAccountId when given. */
function memoryStore({ raceOnInsert = false, racedAccountId = undefined as string | undefined } = {}) {
  const calls: string[] = [];
  const messages: Row[] = [];
  const attachmentRows: Array<StoredAttachmentRow & NewAttachmentRow> = [];
  const uploads = new Map<string, string>();
  const inviteAccounts: Array<string | null | undefined> = [];
  const route = { user_id: "user-1", route_key: "route-1", verification_token: "verify-123", forwarding_verified: false };
  let nextId = 1;
  let nextAttachmentId = 1;
  const call = (name: string) => calls.push(name);
  const findByKey = (userId: string, key: string) => messages.find((row) => row.user_id === userId && row.resend_email_id === key) ?? null;
  const store: InboundAdmissionStore = {
    attachments: {
      async listForMessage(userId, messageId) {
        call("attachments.listForMessage");
        return attachmentRows.filter((row) => row.user_id === userId && row.message_id === messageId).map((row) => ({ ...row }));
      },
      async filenamesWithContent(userId, contentSha256) {
        call("attachments.filenamesWithContent");
        return attachmentRows.filter((row) => row.user_id === userId && row.content_sha256 === contentSha256).slice(0, 10);
      },
      async rename(_userId, attachmentId, filename) {
        call("attachments.rename");
        const row = attachmentRows.find((candidate) => candidate.id === attachmentId);
        if (row) row.filename = filename;
      },
      async delete(_userId, attachmentIds) {
        call("attachments.delete");
        for (const id of attachmentIds) attachmentRows.splice(attachmentRows.findIndex((row) => row.id === id), 1);
      },
      async upsert(rows, identity) {
        call(`attachments.upsert:${identity}`);
        for (const row of rows) {
          const same = attachmentRows.findIndex((stored) => stored.message_id === row.message_id && attachmentRowIdentity(stored) === identity && (
            identity === "content" ? stored.content_sha256 === row.content_sha256
              : identity === "provider" ? stored.provider_attachment_id === row.provider_attachment_id
                : stored.filename === row.filename && stored.content_id === row.content_id));
          if (same === -1) attachmentRows.push({ ...row, id: `att-row-${nextAttachmentId++}` });
          else if (identity !== "content") attachmentRows[same] = { ...row, id: attachmentRows[same].id };
        }
        return null;
      },
      async download() {
        call("attachments.download");
        return undefined;
      },
      openContentStorage() {
        return {
          async upload(path, bytes) {
            call("attachments.upload");
            uploads.set(path, bytes.toString());
            return null;
          },
        };
      },
    },
    async findRoute(routeKey) {
      call("findRoute");
      return routeKey === route.route_key ? route : null;
    },
    async holdsMailboxLease(mailbox) {
      call("holdsMailboxLease");
      return mailbox.leaseId === "lease-1";
    },
    async findStoredMessage(userId, key) {
      call("findStoredMessage");
      const row = findByKey(userId, key);
      return row ? { id: row.id, account_id: row.account_id as string | null, direction: row.direction as string } : null;
    },
    async attachToMailbox(userId, messageId, mailboxId) {
      call("attachToMailbox");
      const row = messages.find((candidate) => candidate.id === messageId && candidate.user_id === userId && !candidate.account_id);
      if (row) row.account_id = mailboxId;
      return true;
    },
    async fillSentSnapshotHeaders() { call("fillSentSnapshotHeaders"); },
    async markForwardingVerified() {
      call("markForwardingVerified");
      route.forwarding_verified = true;
    },
    async firstConfiguredConnector() {
      call("firstConfiguredConnector");
      return null;
    },
    async findLegacyAccount() {
      call("findLegacyAccount");
      return { account: null, failed: false };
    },
    async isSenderCheck() {
      call("isSenderCheck");
      return false;
    },
    async isOwnSentCrossAccountCopy() {
      call("isOwnSentCrossAccountCopy");
      return false;
    },
    async insertMessage(row) {
      call("insertMessage");
      if (raceOnInsert) {
        messages.push({ ...row, ...(racedAccountId ? { account_id: racedAccountId } : {}), id: "msg-other-writer" });
        return { failure: { code: "23505", message: "duplicate key value violates unique constraint \"email_messages_user_id_resend_email_id_key\"" } };
      }
      if (findByKey(row.user_id as string, row.resend_email_id as string)) {
        return { failure: { code: "23505", message: "violates \"email_messages_user_id_resend_email_id_key\"" } };
      }
      // email_messages_gmail_message_idx is unique per owner, across mailboxes and import keys.
      if (row.gmail_message_id && messages.some((stored) => stored.user_id === row.user_id && stored.gmail_message_id === row.gmail_message_id)) {
        return { failure: { code: "23505", message: "violates \"email_messages_gmail_message_idx\"" } };
      }
      const stored = { ...row, id: `msg-${nextId++}` };
      messages.push(stored);
      return { message: stored as unknown as StoredInboundMessage };
    },
    async findRacedMessage(userId, key) {
      call("findRacedMessage");
      const row = findByKey(userId, key);
      return row ? { id: row.id, account_id: row.account_id as string | null, direction: row.direction as string } : null;
    },
    async hasGmailMessage() {
      call("hasGmailMessage");
      return false;
    },
    async findMailboxGmailMessage(userId, mailboxId, gmailMessageId) {
      call("findMailboxGmailMessage");
      const row = messages.find((stored) => stored.user_id === userId && stored.account_id === mailboxId && stored.gmail_message_id === gmailMessageId);
      return row ? { id: row.id, direction: row.direction as string } : null;
    },
    async upsertParticipants() {
      call("upsertParticipants");
      return null;
    },
    async recordCalendarInvites({ accountId }) {
      call("recordCalendarInvites");
      inviteAccounts.push(accountId);
    },
    async finishSearchImport() { call("finishSearchImport"); },
    async activeLabels() {
      call("activeLabels");
      return [];
    },
    async labelAssignments() {
      call("labelAssignments");
      return [];
    },
    async addCategoryLabels() {
      call("addCategoryLabels");
      return null;
    },
    async ensureDefaultLabels() { call("ensureDefaultLabels"); },
    async labelIdsForSlugs() {
      call("labelIdsForSlugs");
      return [];
    },
    async addClassifierLabels() { call("addClassifierLabels"); },
    async writeTriage() { call("writeTriage"); },
    async routeMutedArrival() {
      call("routeMutedArrival");
      return "none";
    },
    async settleTriage() {
      call("settleTriage");
      return undefined as never;
    },
  };
  return { store, calls, messages, attachmentRows, uploads, route, inviteAccounts };
}

const account = { id: "acct-1", userId: "user-1", provider: "gmail" as const, generation: 1, leaseId: "lease-1" };

function inbound(overrides: Partial<InboundMessage> = {}): InboundMessage {
  return {
    routeKey: "route-1",
    resendEmailId: "acct:1",
    from: "Ana <ana@example.com>",
    to: ["me@example.com"],
    cc: [],
    bcc: [],
    subject: "Hello",
    text: "Body",
    messageId: "<m1@example.com>",
    references: [],
    receivedAt: "2026-12-20T08:00:00.000Z",
    attachments: [],
    direction: "incoming",
    ...overrides,
  };
}

function pdf(overrides: Partial<EmailAttachmentSummary> = {}): EmailAttachmentSummary {
  return { id: "att-1", filename: "report.pdf", contentType: "application/pdf", ...overrides };
}

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("inbound admission", () => {
  it("runs the stages of an ordinary arrival in order", async () => {
    const memory = memoryStore();
    const result = await routeInboundEmail(inbound(), { account }, () => memory.store);
    expect(result).toEqual({ routed: true, duplicate: false });
    expect(memory.calls).toEqual([
      "findRoute",
      "holdsMailboxLease",
      "findStoredMessage",
      "isOwnSentCrossAccountCopy",
      "insertMessage",
      "upsertParticipants",
      "recordCalendarInvites",
      "activeLabels",
      "labelAssignments",
      "routeMutedArrival",
      "settleTriage",
    ]);
    expect(memory.messages).toEqual([expect.objectContaining({ account_id: "acct-1", provider: "gmail", triage_disposition: "inbox" })]);
  });

  it("stores nothing for an unknown route", async () => {
    const memory = memoryStore();
    await expect(routeInboundEmail(inbound({ routeKey: "other" }), { account }, () => memory.store)).resolves.toEqual({ routed: false });
    expect(memory.calls).toEqual(["findRoute"]);
  });

  it("stops at the mailbox check when the lease is gone", async () => {
    const memory = memoryStore();
    await expect(routeInboundEmail(inbound(), { account: { ...account, leaseId: "stale" } }, () => memory.store)).rejects.toThrow("Mailbox lease expired.");
    expect(memory.calls).toEqual(["findRoute", "holdsMailboxLease"]);
  });

  it("admits the same message twice as one stored message", async () => {
    const memory = memoryStore();
    const bytes = new Map([["att-1", Buffer.from("pdf bytes")]]);
    await routeInboundEmail(inbound({ attachments: [pdf()] }), { account, attachmentBytesById: bytes }, () => memory.store);
    memory.calls.length = 0;
    const replay = await routeInboundEmail(inbound({ attachments: [pdf()] }), { account, attachmentBytesById: bytes }, () => memory.store);
    expect(replay).toEqual({ routed: true, duplicate: true });
    expect(memory.calls).toEqual([
      "findRoute", "holdsMailboxLease", "findStoredMessage",
      "attachments.listForMessage", "attachments.upsert:content", "recordCalendarInvites",
    ]);
    expect(memory.messages).toHaveLength(1);
    expect(memory.attachmentRows).toHaveLength(1);
    expect(memory.uploads.size).toBe(1);
  });

  it("claims an unattributed copy for the syncing mailbox", async () => {
    const memory = memoryStore();
    await routeInboundEmail(inbound(), {}, () => memory.store);
    expect(memory.messages[0]).not.toHaveProperty("account_id");
    await expect(routeInboundEmail(inbound(), { account }, () => memory.store)).resolves.toEqual({ routed: true, duplicate: true });
    expect(memory.messages[0].account_id).toBe("acct-1");
  });

  it("admits the copy another writer stored first as a duplicate, recording its parts", async () => {
    const memory = memoryStore({ raceOnInsert: true });
    const result = await routeInboundEmail(inbound({ attachments: [pdf({ id: "" })] }), { account }, () => memory.store);
    expect(result).toEqual({ routed: true, duplicate: true });
    expect(memory.calls.slice(memory.calls.indexOf("insertMessage"))).toEqual([
      "insertMessage", "findRacedMessage", "attachments.listForMessage", "attachments.upsert:name", "recordCalendarInvites",
    ]);
    expect(memory.attachmentRows).toEqual([expect.objectContaining({ message_id: "msg-other-writer", filename: "report.pdf" })]);
  });

  it("records invites on a raced row under the account it already belongs to", async () => {
    const owned = memoryStore({ raceOnInsert: true, racedAccountId: "acct-9" });
    await expect(routeInboundEmail(inbound(), { account }, () => owned.store)).resolves.toEqual({ routed: true, duplicate: true });
    expect(owned.inviteAccounts).toEqual(["acct-9"]);
    const unowned = memoryStore({ raceOnInsert: true });
    await routeInboundEmail(inbound(), { account }, () => unowned.store);
    expect(unowned.inviteAccounts).toEqual(["acct-1"]);
  });

  it("admits a Gmail message the syncing mailbox stored under another import key as that copy", async () => {
    const memory = memoryStore();
    await routeInboundEmail(inbound({ resendEmailId: "automatic-sent:1", gmailMessageId: "g-1" }), { account }, () => memory.store);
    memory.calls.length = 0;
    const result = await routeInboundEmail(inbound({ gmailMessageId: "g-1" }), { account }, () => memory.store);
    expect(result).toEqual({ routed: true, duplicate: true });
    expect(memory.calls.slice(memory.calls.indexOf("insertMessage"))).toEqual(["insertMessage", "findMailboxGmailMessage"]);
    expect(memory.messages).toHaveLength(1);
  });

  it("does not take another mailbox's copy of the same Gmail message id", async () => {
    const memory = memoryStore();
    await routeInboundEmail(inbound({ resendEmailId: "other:1", gmailMessageId: "g-1" }), { account: { ...account, id: "acct-2" } }, () => memory.store);
    await expect(routeInboundEmail(inbound({ gmailMessageId: "g-1" }), { account }, () => memory.store)).rejects.toThrow("email_messages_gmail_message_idx");
  });

  it.each([
    [["TRASH"], "trash", "gmail_label"],
    [["SPAM"], "spam", "fallback"],
  ])("stores mail the provider filed under %j as it was filed, without sorting it", async (labels, disposition, source) => {
    const memory = memoryStore();
    const result = await routeInboundEmail(inbound({ gmailLabels: labels, providerPlacement: gmailProviderPlacement(labels) }), { account }, () => memory.store);
    expect(result).toEqual({ routed: true, duplicate: false });
    expect(memory.messages[0]).toMatchObject({ triage_disposition: disposition, triage_source: source });
    expect(memory.calls).not.toContain("isOwnSentCrossAccountCopy");
    expect(memory.calls).not.toContain("routeMutedArrival");
    expect(memory.calls).not.toContain("settleTriage");
  });

  it("stores search imports and stops before categories and triage", async () => {
    const memory = memoryStore();
    const result = await routeInboundEmail(inbound(), { account, searchImport: { placement: "archived" } }, () => memory.store);
    expect(result).toEqual({ routed: true, duplicate: false, searchImport: true });
    expect(memory.calls.slice(-3)).toEqual(["upsertParticipants", "recordCalendarInvites", "finishSearchImport"]);
    expect(memory.messages[0]).toMatchObject({ triage_disposition: "archived" });
  });

  it("verifies forwarding once and keeps setup mail out of settlement", async () => {
    const memory = memoryStore();
    const result = await routeInboundEmail(inbound({ text: "code verify-123" }), {}, () => memory.store);
    expect(result).toEqual({ routed: true, duplicate: false, verificationMatched: true });
    expect(memory.route.forwarding_verified).toBe(true);
    expect(memory.calls).toContain("markForwardingVerified");
    expect(memory.calls).not.toContain("settleTriage");
  });
});

describe("inbound attachment identity", () => {
  const sha = (text: string) => createHash("sha256").update(text).digest("hex");

  it("keeps one row for the same bytes replayed under a fresh provider id", async () => {
    const memory = memoryStore();
    await routeInboundEmail(inbound({ attachments: [pdf()] }), { attachmentBytesById: new Map([["att-1", Buffer.from("same")]]) }, () => memory.store);
    await routeInboundEmail(inbound({ attachments: [pdf({ id: "att-9" })] }), { attachmentBytesById: new Map([["att-9", Buffer.from("same")]]) }, () => memory.store);
    expect(memory.attachmentRows).toEqual([expect.objectContaining({ provider_attachment_id: "att-1", content_sha256: sha("same") })]);
  });

  it("does not add a placeholder beside a stored row of the same name", async () => {
    const memory = memoryStore();
    await routeInboundEmail(inbound({ attachments: [pdf()] }), { attachmentBytesById: new Map([["att-1", Buffer.from("x")]]) }, () => memory.store);
    await routeInboundEmail(inbound({ attachments: [pdf({ id: "att-2" })] }), {}, () => memory.store);
    expect(memory.attachmentRows).toHaveLength(1);
  });

  it("replaces a placeholder once the content arrives", async () => {
    const memory = memoryStore();
    await routeInboundEmail(inbound({ attachments: [pdf()] }), {}, () => memory.store);
    expect(memory.attachmentRows).toEqual([expect.objectContaining({ storage_path: null })]);
    await routeInboundEmail(inbound({ attachments: [pdf()] }), { attachmentBytesById: new Map([["att-1", Buffer.from("late")]]) }, () => memory.store);
    expect(memory.attachmentRows).toEqual([expect.objectContaining({ storage_path: `user-1/msg-1/${sha("late")}`, content_sha256: sha("late") })]);
    expect(memory.calls).toContain("attachments.delete");
  });

  it("takes a clean filename from the stored copy with the same bytes", async () => {
    const memory = memoryStore();
    await routeInboundEmail(inbound({ attachments: [pdf()] }), { attachmentBytesById: new Map([["att-1", Buffer.from("b")]]) }, () => memory.store);
    await routeInboundEmail(inbound({ resendEmailId: "acct:2", attachments: [pdf({ id: "att-7", filename: "attachment" })] }), { attachmentBytesById: new Map([["att-7", Buffer.from("b")]]) }, () => memory.store);
    expect(memory.calls).toContain("attachments.filenamesWithContent");
    expect(memory.attachmentRows.map((row) => [row.message_id, row.filename])).toEqual([["msg-1", "report.pdf"], ["msg-2", "report.pdf"]]);
  });
});
