// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EmailAttachmentSummary } from "@/lib/types";
import {
  compareInviteVersion,
  isCalendarAttachment,
  parseMessageCalendarInvites,
  persistEmailCalendarInvites,
} from "./email-calendar-invites";

const ics = (name: string) => Buffer.from(readFileSync(join(__dirname, "__fixtures__", "calendar-invites", name), "utf8"));
const attachment = (id: string, extra: Partial<EmailAttachmentSummary> = {}): EmailAttachmentSummary =>
  ({ id, filename: "invite.ics", contentType: "text/calendar", ...extra });

type Query = { table: string; filters: Array<[string, unknown]> };

function fakeDb(rows: Record<string, unknown[]>, rpcResult: { data?: unknown; error?: { message: string } | null } = { data: 1, error: null }) {
  const queries: Query[] = [];
  const rpc = vi.fn(async () => rpcResult);
  const from = (table: string) => {
    const query: Query = { table, filters: [] };
    queries.push(query);
    const result = () => {
      // Apply the equality filters so a query without a user filter would see other tenants' rows.
      const data = (rows[table] ?? []).filter((row) => query.filters.every(([key, value]) => (row as Record<string, unknown>)[key] === value));
      return { data, error: null };
    };
    const chain: Record<string, unknown> = {
      select: () => chain,
      eq: (key: string, value: unknown) => { query.filters.push([key, value]); return chain; },
      maybeSingle: async () => ({ data: result().data[0] ?? null, error: null }),
      then: (resolve: (value: unknown) => unknown) => Promise.resolve(result()).then(resolve),
    };
    return chain;
  };
  return { db: { from, rpc } as never, queries, rpc };
}

const tenantRows = {
  email_accounts: [
    { id: "acct-a", user_id: "user-a", email: "Owner@Example.org" },
    { id: "acct-b", user_id: "user-b", email: "owner.alias@example.org" },
  ],
  email_account_verified_reply_aliases: [
    { account_id: "acct-a", user_id: "user-a", email: "owner.alias@example.org" },
    { account_id: "acct-b", user_id: "user-b", email: "owner@example.org" },
  ],
  email_connectors: [
    { user_id: "user-a", from_email: "legacy@example.org" },
    { user_id: "user-b", from_email: "owner.alias@example.org" },
  ],
};

describe("isCalendarAttachment", () => {
  it.each([
    [{ contentType: "text/calendar; method=REQUEST", filename: "invite.ics" }, true],
    [{ contentType: "application/ics", filename: "x" }, true],
    [{ contentType: "application/octet-stream", filename: "Meeting.ICS" }, true],
    [{ contentType: "application/pdf", filename: "report.pdf" }, false],
  ])("%j is %s", (value, expected) => expect(isCalendarAttachment(value)).toBe(expected));
});

describe("parseMessageCalendarInvites", () => {
  it("collapses the inline part and invite.ics copy and keeps the newest version", () => {
    const bytes = new Map([["inline", ics("google-request.ics")], ["file", ics("google-request.ics")], ["pdf", Buffer.from("%PDF")]]);
    const invites = parseMessageCalendarInvites(
      [attachment("inline"), attachment("file", { contentType: "application/ics" }), attachment("pdf", { contentType: "application/pdf", filename: "a.pdf" })],
      bytes, ["owner@example.org"],
    );
    expect(invites).toHaveLength(1);
  });

  it("passes the MIME method through for files without METHOD", () => {
    const text = ics("google-request.ics").toString("utf8").replace("METHOD:REQUEST\n", "");
    const bytes = new Map([["a", Buffer.from(text)]]);
    expect(parseMessageCalendarInvites([attachment("a")], bytes, [])).toEqual([]);
    expect(parseMessageCalendarInvites([attachment("a", { calendarMethod: "REQUEST" })], bytes, [])).toHaveLength(1);
  });

  it("orders versions by SEQUENCE, then DTSTAMP", () => {
    expect(compareInviteVersion({ sequence: 2, dtstamp: null }, { sequence: 1, dtstamp: "2030-01-01T00:00:00Z" })).toBeGreaterThan(0);
    expect(compareInviteVersion({ sequence: 1, dtstamp: "2026-01-02T00:00:00Z" }, { sequence: 1, dtstamp: "2026-01-01T00:00:00Z" })).toBeGreaterThan(0);
    expect(compareInviteVersion({ sequence: 1, dtstamp: null }, { sequence: 1, dtstamp: "2026-01-01T00:00:00Z" })).toBeLessThan(0);
    expect(compareInviteVersion({ sequence: 1, dtstamp: null }, { sequence: 1, dtstamp: null })).toBe(0);
  });
});

describe("persistEmailCalendarInvites", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("matches the attendee against the receiving mailbox and its aliases only", async () => {
    const { db, rpc, queries } = fakeDb(tenantRows);
    const stored = await persistEmailCalendarInvites({
      db, userId: "user-a", messageId: "msg-a", accountId: "acct-a",
      attachments: [attachment("ics")], bytesById: new Map([["ics", ics("google-request.ics")]]),
    });
    expect(stored).toBe(1);
    for (const query of queries) expect(query.filters).toContainEqual(["user_id", "user-a"]);
    expect(rpc).toHaveBeenCalledWith("om_record_email_calendar_invites", expect.objectContaining({
      p_user_id: "user-a", p_account_id: "acct-a", p_message_id: "msg-a",
    }));
    const [, args] = rpc.mock.calls[0] as unknown as [string, { p_invites: Array<Record<string, unknown>> }];
    expect(args.p_invites).toEqual([expect.objectContaining({
      method: "REQUEST", uid: "4k2v9q0d8l7s3f1h6m5n2p8r0t@google.com", recurrence_id: null, sequence: 0,
      starts_at: "2026-12-10T15:00:00.000Z", attendee_email: "owner.alias@example.org", partstat: "NEEDS-ACTION",
      organizer_email: "dana@example.com", conference_url: "https://meet.google.com/abc-defg-hij",
    })]);
  });

  it("does not take another tenant's addresses for the same message shape", async () => {
    const { db, rpc } = fakeDb({ ...tenantRows, email_account_verified_reply_aliases: tenantRows.email_account_verified_reply_aliases.filter((row) => row.user_id === "user-b") });
    await persistEmailCalendarInvites({
      db, userId: "user-a", messageId: "msg-a", accountId: "acct-a",
      attachments: [attachment("ics")], bytesById: new Map([["ics", ics("google-request.ics")]]),
    });
    const [, args] = rpc.mock.calls[0] as unknown as [string, { p_invites: Array<Record<string, unknown>> }];
    // user-b's alias list names owner.alias@example.org; user-a's mailbox is only owner@example.org.
    expect(args.p_invites[0].attendee_email).toBeNull();
  });

  it("uses every connected address of the owner for a legacy message without an account", async () => {
    const { db, rpc, queries } = fakeDb({ ...tenantRows, email_connectors: [{ user_id: "user-a", from_email: "owner.alias@example.org" }, ...tenantRows.email_connectors] });
    await persistEmailCalendarInvites({
      db, userId: "user-a", messageId: "msg-a", accountId: null,
      attachments: [attachment("ics")], bytesById: new Map([["ics", ics("google-request.ics")]]),
    });
    expect(queries.map((query) => query.table).sort()).toEqual(["email_accounts", "email_connectors"]);
    for (const query of queries) expect(query.filters).toEqual([["user_id", "user-a"]]);
    const [, args] = rpc.mock.calls[0] as unknown as [string, { p_account_id: string | null; p_invites: Array<Record<string, unknown>> }];
    expect(args.p_account_id).toBeNull();
    expect(args.p_invites[0].attendee_email).toBe("owner.alias@example.org");
  });

  it("does nothing for mail without calendar parts or bytes", async () => {
    const { db, rpc, queries } = fakeDb(tenantRows);
    await persistEmailCalendarInvites({ db, userId: "user-a", messageId: "m", accountId: "acct-a", attachments: [attachment("pdf", { contentType: "application/pdf", filename: "a.pdf" })], bytesById: new Map([["pdf", Buffer.from("x")]]) });
    await persistEmailCalendarInvites({ db, userId: "user-a", messageId: "m", accountId: "acct-a", attachments: [attachment("ics")], bytesById: undefined });
    await persistEmailCalendarInvites({ db, userId: "user-a", messageId: "m", accountId: "acct-a", attachments: [attachment("ics")], bytesById: new Map([["ics", ics("publish.ics")]]) });
    expect(rpc).not.toHaveBeenCalled();
    expect(queries.filter((query) => query.table !== "email_accounts" && query.table !== "email_account_verified_reply_aliases")).toEqual([]);
  });

  it("logs and continues when storage fails, so the mail still imports", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { db } = fakeDb(tenantRows, { data: null, error: { message: "Message not found for this mailbox" } });
    await expect(persistEmailCalendarInvites({
      db, userId: "user-a", messageId: "msg-a", accountId: "acct-a",
      attachments: [attachment("ics")], bytesById: new Map([["ics", ics("google-cancel.ics")]]),
    })).resolves.toBe(0);
    expect(error).toHaveBeenCalledWith("[mail-import] calendar invite not stored", expect.objectContaining({ messageId: "msg-a" }));
  });

  it("stores nothing for a malformed file", async () => {
    const { db, rpc } = fakeDb(tenantRows);
    await persistEmailCalendarInvites({
      db, userId: "user-a", messageId: "msg-a", accountId: "acct-a",
      attachments: [attachment("ics")], bytesById: new Map([["ics", ics("malformed.ics")]]),
    });
    expect(rpc).not.toHaveBeenCalled();
  });
});
