// @vitest-environment node
// Characterization of inbound admission through its Supabase adapter: every database call,
// storage upload and collaborator call is traced in order, so the trace pins the rows, the
// columns and values, and the order of writes and external calls for each exit.
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EmailAttachmentSummary } from "@/lib/types";

type Response = { data?: unknown; error?: unknown };
type Query = {
  table: string;
  op: "select" | "insert" | "update" | "upsert" | "delete";
  columns?: string;
  returning?: string;
  payload?: unknown;
  options?: unknown;
  filters: string[];
  terminal?: string;
};

const h = vi.hoisted(() => ({
  trace: [] as string[],
  queries: [] as Query[],
  respond: (() => undefined) as (query: Query) => Response | undefined,
  db: undefined as unknown,
  state: {} as Record<string, unknown>,
}));

function render(value: unknown) {
  return JSON.stringify(value, (_key, item) => (Buffer.isBuffer(item) || (item && typeof item === "object" && (item as { type?: string }).type === "Buffer") ? "<bytes>" : item));
}

function fakeDb() {
  const from = (table: string) => {
    const query: Query = { table, op: "select", filters: [] };
    const settle = (terminal?: string) => {
      query.terminal = terminal;
      h.queries.push(query);
      const parts = [query.table, query.op];
      if (query.columns !== undefined) parts.push(`[${query.columns}]`);
      if (query.payload !== undefined) parts.push(render(query.payload));
      if (query.options !== undefined) parts.push(`options=${render(query.options)}`);
      if (query.filters.length) parts.push(`where ${query.filters.join(" ")}`);
      if (query.returning !== undefined) parts.push(`returning [${query.returning}]`);
      if (terminal) parts.push(terminal);
      h.trace.push(parts.join(" "));
      const answer = h.respond(query);
      const fallback = query.op === "select" && !terminal ? { data: [], error: null } : { data: null, error: null };
      return Promise.resolve({ ...fallback, ...answer });
    };
    const chain = {
      select: (columns?: string) => {
        if (query.op === "select") query.columns = columns;
        else query.returning = columns;
        return chain;
      },
      insert: (payload: unknown) => { query.op = "insert"; query.payload = payload; return chain; },
      update: (payload: unknown) => { query.op = "update"; query.payload = payload; return chain; },
      upsert: (payload: unknown, options?: unknown) => { query.op = "upsert"; query.payload = payload; query.options = options; return chain; },
      delete: () => { query.op = "delete"; return chain; },
      eq: (column: string, value: unknown) => { query.filters.push(`${column}=${render(value)}`); return chain; },
      is: (column: string, value: unknown) => { query.filters.push(`${column} is ${render(value)}`); return chain; },
      not: (column: string, operator: string, value: unknown) => { query.filters.push(`${column} not ${operator} ${render(value)}`); return chain; },
      gt: (column: string, value: unknown) => { query.filters.push(`${column}>${render(value)}`); return chain; },
      like: (column: string, value: unknown) => { query.filters.push(`${column} like ${render(value)}`); return chain; },
      in: (column: string, value: unknown) => { query.filters.push(`${column} in ${render(value)}`); return chain; },
      limit: (value: number) => { query.filters.push(`limit ${value}`); return chain; },
      maybeSingle: () => settle("maybeSingle"),
      single: () => settle("single"),
      then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => settle().then(resolve, reject),
    };
    return chain;
  };
  const storage = {
    from: (bucket: string) => ({
      upload: async (path: string, bytes: Buffer, options: unknown) => {
        h.trace.push(`storage upload ${bucket} ${path} ${bytes.toString()} options=${render(options)}`);
        const failure = (h.state.uploadError as Record<string, string> | undefined)?.[path];
        if (h.state.advanceClockOnUpload) vi.setSystemTime(Date.now() + 11_000);
        return { data: failure ? null : { path }, error: failure ? { message: failure } : null };
      },
    }),
  };
  return { from, storage };
}

function dbName(db: unknown) {
  return db === h.db ? "admin" : "other";
}

vi.mock("./supabase-admin", () => ({
  createSupabaseAdmin: (options?: { signal?: AbortSignal }) => {
    h.trace.push(`createSupabaseAdmin(${options?.signal ? "signal" : ""})`);
    return h.db;
  },
}));
vi.mock("./support-verification-mail", () => ({
  isSupportVerificationForward: () => {
    h.trace.push("isSupportVerificationForward");
    return Boolean(h.state.supportVerification);
  },
}));
vi.mock("./email-connectors", () => ({
  findRouteByKey: async (key: string) => {
    h.trace.push(`findRouteByKey ${key}`);
    return h.state.route ?? null;
  },
  getFirstConfiguredConnector: async (userId: string) => {
    h.trace.push(`getFirstConfiguredConnector ${userId}`);
    return h.state.connector ?? null;
  },
}));
vi.mock("./smtp-sender-check-triage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./smtp-sender-check-triage")>()),
  isSmtpSenderCheck: async (userId: string, message: unknown, db: unknown) => {
    h.trace.push(`isSmtpSenderCheck ${userId} ${render(message)} db=${dbName(db)}`);
    return Boolean(h.state.senderCheck);
  },
}));
vi.mock("./email-triage-message", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./email-triage-message")>()),
  isOwnSentCrossAccountCopy: async (userId: string, message: unknown, db: unknown) => {
    h.trace.push(`isOwnSentCrossAccountCopy ${userId} ${render(message)} db=${dbName(db)}`);
    return Boolean(h.state.ownSentCopy);
  },
}));
vi.mock("./email-calendar-invites", () => ({
  persistEmailCalendarInvites: async (input: { db: unknown; userId: string; messageId: string; accountId?: string; attachments: EmailAttachmentSummary[]; bytesById?: Map<string, Buffer> }) => {
    h.trace.push(`persistEmailCalendarInvites user=${input.userId} message=${input.messageId} account=${input.accountId} attachments=${input.attachments.map((a) => a.id).join(",")} bytes=${input.bytesById === undefined ? "undefined" : input.bytesById === h.state.bytes ? "given" : "other"} db=${dbName(input.db)}`);
  },
}));
vi.mock("./email-search-import", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./email-search-import")>()),
  finishSearchImport: async (userId: string, messageId: string, db: unknown) => {
    h.trace.push(`finishSearchImport ${userId} ${messageId} db=${dbName(db)}`);
  },
}));
vi.mock("./email-triage-label-store", () => ({
  listEmailLabels: async (userId: string, filter: unknown, db: unknown) => {
    h.trace.push(`listEmailLabels ${userId} ${render(filter)} db=${dbName(db)}`);
    return [{ id: "label-cat" }];
  },
  hydrateEmailLabelsForMessages: async (userId: string, ids: string[], db: unknown) => {
    h.trace.push(`hydrateEmailLabelsForMessages ${userId} ${render(ids)} db=${dbName(db)}`);
    return new Map();
  },
  ensureDefaultEmailLabels: async (userId: string, db: unknown) => {
    h.trace.push(`ensureDefaultEmailLabels ${userId} db=${dbName(db)}`);
  },
  getEmailLabelIdsForSlugs: async (userId: string, slugs: string[], db: unknown) => {
    h.trace.push(`getEmailLabelIdsForSlugs ${userId} ${render(slugs)} db=${dbName(db)}`);
    return ["label-a"];
  },
}));
vi.mock("./email-triage-label-policy", () => ({
  deterministicAutoCategoryLabelIds: (labels: unknown, current: unknown, message: { id: string }) => {
    h.trace.push(`deterministicAutoCategoryLabelIds ${render(labels)} ${render(current)} message=${message.id}`);
    return (h.state.categoryLabelIds as string[] | undefined) ?? [];
  },
}));
vi.mock("./email-forwarding", () => ({
  parseGmailForwardingConfirmation: (message: { id: string }) => {
    h.trace.push(`parseGmailForwardingConfirmation message=${message.id}`);
    return h.state.providerConfirmation ?? null;
  },
}));
vi.mock("./email-mute", () => ({
  routeMutedConversationArrival: async (userId: string, message: { id: string }, db: unknown) => {
    h.trace.push(`routeMutedConversationArrival ${userId} message=${message.id} db=${dbName(db)}`);
    return h.state.muted ? "muted" : "not_muted";
  },
}));
vi.mock("./email-triage-settlement", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./email-triage-settlement")>()),
  settleEmailTriage: async (input: { userId: string; messageId: string; db: unknown }) => {
    h.trace.push(`settleEmailTriage ${input.userId} ${input.messageId} db=${dbName(input.db)}`);
    return h.state.settlement;
  },
  writeEmailTriage: async (userId: string, messageId: string, patch: unknown, actor: string, db: unknown, copy: unknown) => {
    h.trace.push(`writeEmailTriage ${userId} ${messageId} ${render(patch)} ${actor} db=${dbName(db)} ${render(copy)}`);
  },
}));

import { routeInboundEmail } from "./email-inbound-routing";
import { gmailProviderPlacement } from "./provider-placement";

const NOW = "2026-12-21T09:00:00.000Z";
const LEASE_UNTIL_AFTER = `lease_until>"${NOW}"`;
const route = { user_id: "user-1", route_key: "route-1", verification_token: "verify-123", forwarding_verified: false };
const account = { id: "acct-1", userId: "user-1", provider: "gmail" as const, generation: 7, leaseId: "lease-1" };
const stored = { id: "msg-1", user_id: "user-1" };

function event(overrides: Partial<Parameters<typeof routeInboundEmail>[0]> = {}): Parameters<typeof routeInboundEmail>[0] {
  return {
    routeKey: "route-1",
    resendEmailId: "acct:msg-provider-1",
    from: "Ana <ana@example.com>",
    to: ["Me <me@example.com>", "me@example.com"],
    cc: ["Bo <bo@example.com>"],
    bcc: [],
    subject: "Quarterly numbers",
    text: "Here are the numbers.",
    html: "<p>Here are the numbers.</p>",
    messageId: "<m1@example.com>",
    references: ["<m0@example.com>"],
    inReplyTo: "<m0@example.com>",
    receivedAt: "2026-12-20T08:00:00.000Z",
    attachments: [],
    direction: "incoming",
    ...overrides,
  };
}

function attachment(overrides: Partial<EmailAttachmentSummary> = {}): EmailAttachmentSummary {
  return { id: "att-1", filename: "report.pdf", contentType: "application/pdf", size: 3, ...overrides };
}

/** Answers by table, operation and terminal; tests override the pieces they care about. */
function respondWith(answers: Record<string, Response | ((query: Query) => Response | undefined)>) {
  h.respond = (query) => {
    const key = `${query.table} ${query.op}${query.terminal ? ` ${query.terminal}` : ""}`;
    const answer = answers[key];
    return typeof answer === "function" ? answer(query) : answer;
  };
}

const leaseHeld = { "email_accounts select maybeSingle": { data: { id: "acct-1" } } };
const inserted = { "email_messages insert single": { data: stored } };

function messageInsert() {
  return h.queries.find((query) => query.table === "email_messages" && query.op === "insert")?.payload as Record<string, unknown> | undefined;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
  h.trace = [];
  h.queries = [];
  h.db = fakeDb();
  h.state = { route };
  h.respond = () => undefined;
  vi.stubEnv("ALBARQUE_MULTI_ACCOUNT_EMAIL", "");
  vi.stubEnv("ALBARQUE_INDEPENDENT_SMTP", "");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("routeInboundEmail exits before storing", () => {
  it("excludes a support verification forward before opening the database", async () => {
    h.state.supportVerification = true;
    await expect(routeInboundEmail(event())).resolves.toEqual({ routed: false, excluded: "support_verification" });
    expect(h.trace).toEqual(["isSupportVerificationForward"]);
  });

  it("never checks outgoing mail for a support verification forward", async () => {
    h.state.supportVerification = true;
    h.state.route = null;
    await expect(routeInboundEmail(event({ direction: "outgoing" }))).resolves.toEqual({ routed: false });
    expect(h.trace).toEqual(["createSupabaseAdmin()", "findRouteByKey route-1"]);
  });

  it("does not route mail for an unknown route key", async () => {
    h.state.route = null;
    await expect(routeInboundEmail(event())).resolves.toEqual({ routed: false });
    expect(h.trace).toEqual(["isSupportVerificationForward", "createSupabaseAdmin()", "findRouteByKey route-1"]);
  });

  it("refuses a mailbox owned by someone else before any query", async () => {
    await expect(routeInboundEmail(event(), { account: { ...account, userId: "user-2" } })).rejects.toThrow("Mailbox owner mismatch.");
    expect(h.trace).toEqual(["isSupportVerificationForward", "createSupabaseAdmin()", "findRouteByKey route-1"]);
  });

  it("checks the mailbox lease with the generation and lease id", async () => {
    await expect(routeInboundEmail(event(), { account })).rejects.toThrow("Mailbox lease expired.");
    expect(h.trace).toEqual([
      "isSupportVerificationForward",
      "createSupabaseAdmin()",
      "findRouteByKey route-1",
      `email_accounts select [id] where id="acct-1" user_id="user-1" status="connected" enabled=true generation=7 lease_id="lease-1" ${LEASE_UNTIL_AFTER} maybeSingle`,
    ]);
  });

  it("treats a lease query error as an expired lease", async () => {
    respondWith({ "email_accounts select maybeSingle": { data: { id: "acct-1" }, error: { message: "boom" } } });
    await expect(routeInboundEmail(event(), { account })).rejects.toThrow("Mailbox lease expired.");
  });

  it("refuses a legacy Gmail connector owned by someone else", async () => {
    await expect(routeInboundEmail(event(), { legacyGmailConnector: { id: "conn-1", userId: "user-2" } })).rejects.toThrow("Mailbox owner mismatch.");
    expect(h.trace).toEqual(["isSupportVerificationForward", "createSupabaseAdmin()", "findRouteByKey route-1"]);
  });
});

describe("routeInboundEmail admits a duplicate", () => {
  const duplicateLookup = `email_messages select [id,account_id,direction,classifier_source,triage_decision_evidence,triage_reason] where user_id="user-1" resend_email_id="acct:msg-provider-1" maybeSingle`;

  it("records parts again and reports the duplicate for a legacy import", async () => {
    h.state.bytes = new Map();
    respondWith({ "email_messages select maybeSingle": { data: { id: "msg-old", account_id: null, direction: "incoming" } } });
    const result = await routeInboundEmail(event({ attachments: [attachment({ id: "" , filename: "a.txt" })] }), { legacyGmailConnector: { id: "conn-1", userId: "user-1" }, attachmentBytesById: h.state.bytes as Map<string, Buffer> });
    expect(result).toEqual({ routed: true, duplicate: true });
    expect(h.trace).toEqual([
      "isSupportVerificationForward",
      "createSupabaseAdmin()",
      "findRouteByKey route-1",
      duplicateLookup,
      `email_attachments select [id, filename, content_id, content_sha256, provider_attachment_id, storage_path] where user_id="user-1" message_id="msg-old"`,
      `email_attachments upsert [{"user_id":"user-1","message_id":"msg-old","filename":"a.txt","content_type":"application/pdf","size_bytes":3,"disposition":null,"content_id":null,"provider_attachment_id":"","storage_bucket":"email-attachments","storage_path":null,"content_sha256":null}] options={"onConflict":"user_id,message_id,filename,content_id","ignoreDuplicates":true}`,
      "persistEmailCalendarInvites user=user-1 message=msg-old account=undefined attachments= bytes=given db=admin",
    ]);
  });

  it("attaches an unattributed duplicate to the syncing mailbox", async () => {
    respondWith({ ...leaseHeld, "email_messages select maybeSingle": { data: { id: "msg-old", account_id: null, direction: "incoming" } } });
    await expect(routeInboundEmail(event(), { account })).resolves.toEqual({ routed: true, duplicate: true });
    expect(h.trace.slice(4)).toEqual([
      duplicateLookup,
      `email_messages update {"account_id":"acct-1"} where user_id="user-1" id="msg-old" account_id is null`,
      "persistEmailCalendarInvites user=user-1 message=msg-old account=acct-1 attachments= bytes=undefined db=admin",
    ]);
  });

  it("fails when the duplicate cannot be attached to the mailbox", async () => {
    respondWith({
      ...leaseHeld,
      "email_messages select maybeSingle": { data: { id: "msg-old", account_id: null, direction: "incoming" } },
      "email_messages update": { error: { message: "nope" } },
    });
    await expect(routeInboundEmail(event(), { account })).rejects.toThrow("Unable to associate imported message.");
  });

  it("keeps the duplicate's own mailbox for invites", async () => {
    respondWith({ ...leaseHeld, "email_messages select maybeSingle": { data: { id: "msg-old", account_id: "acct-1", direction: "incoming" } } });
    await routeInboundEmail(event(), { account });
    expect(h.trace.slice(4)).toEqual([duplicateLookup, "persistEmailCalendarInvites user=user-1 message=msg-old account=acct-1 attachments= bytes=undefined db=admin"]);
  });

  it("refuses a duplicate that belongs to another mailbox", async () => {
    respondWith({ ...leaseHeld, "email_messages select maybeSingle": { data: { id: "msg-old", account_id: "acct-9", direction: "incoming" } } });
    await expect(routeInboundEmail(event(), { account })).rejects.toThrow("Message belongs to another mailbox.");
  });

  it("refuses a duplicate stored in the other direction", async () => {
    respondWith({ "email_messages select maybeSingle": { data: { id: "msg-old", account_id: null, direction: "outgoing" } } });
    await expect(routeInboundEmail(event())).rejects.toThrow("Message direction mismatch.");
  });

  it("fills real transport headers into the confirmed sent snapshot", async () => {
    respondWith({ "email_messages select maybeSingle": { data: { id: "msg-old", account_id: null, direction: "outgoing", triage_reason: "x" } } });
    await routeInboundEmail(event({ direction: "outgoing", gmailMessageId: "g-1", gmailThreadId: "t-1" }));
    expect(h.trace.slice(2)).toEqual([
      duplicateLookup,
      "persistEmailCalendarInvites user=user-1 message=msg-old account=undefined attachments= bytes=undefined db=admin",
      `email_messages update {"message_id":"<m1@example.com>","gmail_message_id":"g-1","gmail_thread_id":"t-1","references_header":["<m0@example.com>"],"in_reply_to":"<m0@example.com>"} where user_id="user-1" id="msg-old" message_id like "<albarque-review-%"`,
    ]);
  });

  it("leaves out an absent Gmail message id from the sent snapshot update", async () => {
    respondWith({ "email_messages select maybeSingle": { data: { id: "msg-old", account_id: null, direction: "outgoing" } } });
    await routeInboundEmail(event({ direction: "outgoing", inReplyTo: undefined }));
    expect(h.trace.at(-1)).toBe(`email_messages update {"message_id":"<m1@example.com>","gmail_thread_id":null,"references_header":["<m0@example.com>"],"in_reply_to":null} where user_id="user-1" id="msg-old" message_id like "<albarque-review-%"`);
  });
});

describe("routeInboundEmail stores a new message", () => {
  it("stores, records parts and settles an ordinary arrival from a mailbox", async () => {
    respondWith({ ...leaseHeld, ...inserted });
    h.state.settlement = { settledBy: "classification" };
    const result = await routeInboundEmail(event({ gmailLabels: ["INBOX", "UNREAD"], gmailThreadId: "t-1", gmailMessageId: "g-1", providerRead: false }), { account });
    expect(result).toEqual({ routed: true, duplicate: false });
    expect(h.trace).toEqual([
      "isSupportVerificationForward",
      "createSupabaseAdmin()",
      "findRouteByKey route-1",
      `email_accounts select [id] where id="acct-1" user_id="user-1" status="connected" enabled=true generation=7 lease_id="lease-1" ${LEASE_UNTIL_AFTER} maybeSingle`,
      `email_messages select [id,account_id,direction,classifier_source,triage_decision_evidence,triage_reason] where user_id="user-1" resend_email_id="acct:msg-provider-1" maybeSingle`,
      `isOwnSentCrossAccountCopy user-1 {"sender":"Ana <ana@example.com>","normalized_from_email":"ana@example.com","recipients":["Me <me@example.com>","me@example.com"],"cc":["Bo <bo@example.com>"]} db=admin`,
      expect.stringMatching(/^email_messages insert \{.*\} returning \[\*\] single$/),
      `email_message_participants upsert [{"user_id":"user-1","message_id":"msg-1","role":"from","email":"ana@example.com","email_normalized":"ana@example.com","display_name":"Ana","domain":"example.com"},{"user_id":"user-1","message_id":"msg-1","role":"to","email":"me@example.com","email_normalized":"me@example.com","display_name":"Me","domain":"example.com"},{"user_id":"user-1","message_id":"msg-1","role":"cc","email":"bo@example.com","email_normalized":"bo@example.com","display_name":"Bo","domain":"example.com"}] options={"onConflict":"user_id,message_id,role,email_normalized"}`,
      "persistEmailCalendarInvites user=user-1 message=msg-1 account=acct-1 attachments= bytes=undefined db=admin",
      `listEmailLabels user-1 {"status":"active"} db=admin`,
      `hydrateEmailLabelsForMessages user-1 ["msg-1"] db=admin`,
      `deterministicAutoCategoryLabelIds [{"id":"label-cat"}] [] message=msg-1`,
      "parseGmailForwardingConfirmation message=msg-1",
      "routeMutedConversationArrival user-1 message=msg-1 db=admin",
      "settleEmailTriage user-1 msg-1 db=admin",
    ]);
    expect(messageInsert()).toEqual({
      user_id: "user-1",
      route_key: "route-1",
      resend_email_id: "acct:msg-provider-1",
      provider: "gmail",
      account_id: "acct-1",
      sender: "Ana <ana@example.com>",
      recipients: ["Me <me@example.com>", "me@example.com"],
      cc: ["Bo <bo@example.com>"],
      bcc: [],
      subject: "Quarterly numbers",
      text_body: "Here are the numbers.",
      html_body: "<p>Here are the numbers.</p>",
      message_id: "<m1@example.com>",
      references_header: ["<m0@example.com>"],
      in_reply_to: "<m0@example.com>",
      attachment_summaries: [],
      verification_matched: false,
      normalized_from_email: "ana@example.com",
      return_path: null,
      dkim_domain: null,
      spf_result: null,
      dmarc_result: null,
      list_id: null,
      list_unsubscribe: null,
      bulk_indicators: [],
      forwarding_source: "unknown",
      gmail_labels: ["INBOX", "UNREAD"],
      gmail_thread_id: "t-1",
      gmail_message_id: "g-1",
      direction: "incoming",
      classifier_source: "fallback",
      matched_rule_id: null,
      llm_called: false,
      triage_decision_evidence: { source: "fallback", skippedLlm: true },
      triage_queue: "review",
      triage_priority: "medium",
      triage_disposition: "inbox",
      triage_flags: [],
      triage_due_at: null,
      triage_confidence: null,
      triage_reason: "Manual review",
      triage_source: "fallback",
      triage_summary: "",
      triage_suggested_action: "",
      triage_version: 2,
      triage_system_reason: null,
      triage_user_locked_fields: [],
      triage_updated_at: NOW,
      card_preview: expect.any(String),
      card_content_flags: expect.anything(),
      card_updated_at: NOW,
      received_at: "2026-12-20T08:00:00.000Z",
    });
  });

  it("stores optional provider metadata and read state", async () => {
    respondWith({ ...inserted });
    await routeInboundEmail(event({
      normalizedFromEmail: "ANA@example.com", returnPath: "bounce@example.com", dkimDomain: "example.com", spfResult: "pass", dmarcResult: "pass",
      listId: "<list.example.com>", listUnsubscribe: "<mailto:u@example.com>", mailingListMetadata: { listId: "<list.example.com>" } as never,
      bulkIndicators: ["precedence"], forwardingSource: "direct", providerRead: true, originalRecipientHints: ["alias@example.com"],
    }));
    expect(messageInsert()).toMatchObject({
      provider: null,
      normalized_from_email: "ANA@example.com",
      return_path: "bounce@example.com",
      dkim_domain: "example.com",
      spf_result: "pass",
      dmarc_result: "pass",
      list_id: "<list.example.com>",
      list_unsubscribe: "<mailto:u@example.com>",
      mailing_list_metadata: { listId: "<list.example.com>" },
      bulk_indicators: ["precedence"],
      forwarding_source: "direct",
      gmail_labels: [],
      gmail_thread_id: null,
      gmail_message_id: null,
      opened_at: "2026-12-20T08:00:00.000Z",
    });
    expect(messageInsert()).not.toHaveProperty("account_id");
    expect(messageInsert()).not.toHaveProperty("original_recipient_hints");
    expect(h.trace).toContain("getFirstConfiguredConnector user-1");
  });

  it("confirms forwarding when the verification token arrives, then stops after categories", async () => {
    respondWith({ ...inserted });
    const result = await routeInboundEmail(event({ subject: "Code verify-123" }));
    expect(result).toEqual({ routed: true, duplicate: false, verificationMatched: true });
    expect(h.trace.slice(3)).toEqual([
      `email_messages select [id,account_id,direction,classifier_source,triage_decision_evidence,triage_reason] where user_id="user-1" resend_email_id="acct:msg-provider-1" maybeSingle`,
      `email_routes update {"forwarding_verified":true,"verified_at":"${NOW}","updated_at":"${NOW}"} where user_id="user-1"`,
      "getFirstConfiguredConnector user-1",
      expect.stringMatching(/^email_messages insert /),
      expect.stringMatching(/^email_message_participants upsert /),
      "persistEmailCalendarInvites user=user-1 message=msg-1 account=undefined attachments= bytes=undefined db=admin",
      `listEmailLabels user-1 {"status":"active"} db=admin`,
      `hydrateEmailLabelsForMessages user-1 ["msg-1"] db=admin`,
      `deterministicAutoCategoryLabelIds [{"id":"label-cat"}] [] message=msg-1`,
      "parseGmailForwardingConfirmation message=msg-1",
    ]);
    expect(messageInsert()).toMatchObject({ verification_matched: true, triage_disposition: "system_hidden", triage_source: "system", triage_reason: "Mail setup", triage_system_reason: "email_setup", classifier_source: "system" });
  });

  it("does not verify an already verified route again", async () => {
    h.state.route = { ...route, forwarding_verified: true };
    respondWith({ ...inserted });
    await routeInboundEmail(event({ text: "verify-123" }));
    expect(h.trace.some((line) => line.startsWith("email_routes"))).toBe(false);
  });

  it("stores Gmail Trash placement as Trash and stops before mute and settlement", async () => {
    respondWith({ ...inserted });
    const result = await routeInboundEmail(event({ gmailLabels: ["TRASH", "SPAM"], providerPlacement: gmailProviderPlacement(["TRASH", "SPAM"]) }), { legacyGmailConnector: { id: "conn-1", userId: "user-1" } });
    expect(result).toEqual({ routed: true, duplicate: false });
    expect(h.trace.slice(4)).toEqual([
      expect.stringMatching(/^email_messages insert /),
      expect.stringMatching(/^email_message_participants upsert /),
      "persistEmailCalendarInvites user=user-1 message=msg-1 account=undefined attachments= bytes=undefined db=admin",
      `listEmailLabels user-1 {"status":"active"} db=admin`,
      `hydrateEmailLabelsForMessages user-1 ["msg-1"] db=admin`,
      `deterministicAutoCategoryLabelIds [{"id":"label-cat"}] [] message=msg-1`,
      "parseGmailForwardingConfirmation message=msg-1",
    ]);
    expect(messageInsert()).toMatchObject({
      provider: "gmail", classifier_source: "gmail_label", triage_decision_evidence: { source: "gmail_label", skippedLlm: true },
      triage_disposition: "trash", triage_queue: "fyi", triage_priority: "low", triage_source: "gmail_label",
      triage_reason: "Gmail moved this message to Trash.", triage_summary: "Quarterly numbers", triage_suggested_action: "",
    });
  });

  it("stores Gmail Spam placement as Spam and stops before mute and settlement", async () => {
    respondWith({ ...inserted });
    const result = await routeInboundEmail(event({ gmailLabels: ["SPAM"], providerPlacement: gmailProviderPlacement(["SPAM"]) }), { legacyGmailConnector: { id: "conn-1", userId: "user-1" } });
    expect(result).toEqual({ routed: true, duplicate: false });
    expect(h.trace.at(-1)).toBe("parseGmailForwardingConfirmation message=msg-1");
    expect(h.trace.some((line) => line.startsWith("isOwnSentCrossAccountCopy"))).toBe(false);
    expect(messageInsert()).toMatchObject({ classifier_source: "fallback", triage_disposition: "spam", triage_source: "fallback", triage_queue: "review" });
  });

  it("lets the verification token win over provider placement", async () => {
    respondWith({ ...inserted });
    const result = await routeInboundEmail(event({ gmailLabels: ["TRASH"], providerPlacement: gmailProviderPlacement(["TRASH"]), text: "verify-123" }));
    expect(result).toEqual({ routed: true, duplicate: false, verificationMatched: true });
    expect(messageInsert()).toMatchObject({ triage_disposition: "system_hidden", classifier_source: "system" });
  });

  it("files a copy of the user's own sent mail as FYI", async () => {
    h.state.ownSentCopy = true;
    h.state.settlement = { settledBy: "classification" };
    respondWith({ ...inserted });
    await expect(routeInboundEmail(event())).resolves.toEqual({ routed: true, duplicate: false });
    expect(messageInsert()).toMatchObject({
      classifier_source: "policy_guard", triage_decision_evidence: { source: "system", skippedLlm: true },
      triage_queue: "fyi", triage_priority: "low", triage_disposition: "inbox", triage_source: "system",
      triage_reason: "Copy of an email sent from another of your connected accounts.", triage_summary: "Quarterly numbers",
      triage_suggested_action: "No action needed; sent from another connected account.",
    });
  });

  it("never checks outgoing mail for a cross-account copy", async () => {
    respondWith({ ...inserted });
    await routeInboundEmail(event({ direction: "outgoing" }));
    expect(h.trace.some((line) => line.startsWith("isOwnSentCrossAccountCopy"))).toBe(false);
    expect(messageInsert()).toMatchObject({ direction: "outgoing" });
  });

  it("stores search imports in their mailbox state and stops before triage", async () => {
    respondWith({ ...leaseHeld, ...inserted });
    const result = await routeInboundEmail(event(), { account, searchImport: { placement: "archived" } });
    expect(result).toEqual({ routed: true, duplicate: false, searchImport: true });
    expect(h.trace.slice(-3)).toEqual([
      expect.stringMatching(/^email_message_participants upsert /),
      "persistEmailCalendarInvites user=user-1 message=msg-1 account=acct-1 attachments= bytes=undefined db=admin",
      "finishSearchImport user-1 msg-1 db=admin",
    ]);
    expect(messageInsert()).toMatchObject({
      search_imported_at: NOW, classifier_source: "system", triage_disposition: "archived", triage_queue: "fyi",
      triage_decision_evidence: { source: "system", searchImport: true, skippedLlm: true, skipReason: "mailbox_search_import", needsLlmConfirmation: false, reason: "Older mail found by mailbox search. It was not sorted automatically." },
    });
  });

  it("reports a duplicate search import like any duplicate", async () => {
    respondWith({ ...leaseHeld, "email_messages select maybeSingle": { data: { id: "msg-old", account_id: "acct-1", direction: "incoming" } } });
    await expect(routeInboundEmail(event(), { account, searchImport: { placement: "inbox" } })).resolves.toEqual({ routed: true, duplicate: true });
  });

  it("keeps an SMTP sender check reviewable and stops after its parts", async () => {
    vi.stubEnv("ALBARQUE_INDEPENDENT_SMTP", "true");
    h.state.senderCheck = true;
    respondWith({ ...leaseHeld, ...inserted });
    const result = await routeInboundEmail(event({ gmailLabels: ["INBOX"], originalRecipientHints: ["alias@example.com"] }), { account });
    expect(result).toEqual({ routed: true, duplicate: false });
    expect(h.trace.slice(5)).toEqual([
      `isSmtpSenderCheck user-1 {"sender":"Ana <ana@example.com>","subject":"Quarterly numbers","textBody":"Here are the numbers.","htmlBody":"<p>Here are the numbers.</p>","recipients":["Me <me@example.com>","me@example.com"],"direction":"incoming","gmailLabels":["INBOX"]} db=admin`,
      expect.stringMatching(/^isOwnSentCrossAccountCopy /),
      expect.stringMatching(/^email_messages insert /),
      expect.stringMatching(/^email_message_participants upsert /),
      "persistEmailCalendarInvites user=user-1 message=msg-1 account=acct-1 attachments= bytes=undefined db=admin",
    ]);
    expect(messageInsert()).toMatchObject({ original_recipient_hints: ["alias@example.com"], triage_queue: "review", triage_source: "system", classifier_source: "system", triage_reason: expect.any(String) });
  });

  it("skips the sender check when the verification token matched", async () => {
    vi.stubEnv("ALBARQUE_INDEPENDENT_SMTP", "true");
    h.state.senderCheck = true;
    respondWith({ ...inserted });
    await routeInboundEmail(event({ text: "verify-123" }));
    expect(h.trace.some((line) => line.startsWith("isSmtpSenderCheck"))).toBe(false);
  });

  it("stores the provider confirmation as mail setup", async () => {
    h.state.providerConfirmation = { code: "123" };
    h.state.categoryLabelIds = ["label-cat"];
    respondWith({ ...inserted });
    const result = await routeInboundEmail(event());
    expect(result).toEqual({ routed: true, duplicate: false, providerConfirmation: true });
    expect(h.trace.slice(-3)).toEqual([
      `email_message_labels upsert [{"user_id":"user-1","message_id":"msg-1","label_id":"label-cat","source":"system","confidence":1,"reason":"Matched active automatic category by visible sender domain."}] options={"onConflict":"message_id,label_id","ignoreDuplicates":true}`,
      "parseGmailForwardingConfirmation message=msg-1",
      `writeEmailTriage user-1 msg-1 {"queue":"fyi","priority":"medium","disposition":"system_hidden","flags":[],"dueAt":null,"confidence":null,"reason":"Mail setup"} system db=admin {"summary":"","suggestedAction":"","systemReason":"email_setup"}`,
    ]);
  });

  it("logs and continues when the category assignment fails", async () => {
    h.state.categoryLabelIds = ["label-cat"];
    h.state.settlement = undefined;
    respondWith({ ...inserted, "email_message_labels upsert": { error: { message: "denied" } } });
    await expect(routeInboundEmail(event())).resolves.toEqual({ routed: true, duplicate: false });
    expect(console.error).toHaveBeenCalledWith("[email-service] deterministic inbound category assignment failed:", new Error("denied"));
  });

  it("keeps a muted conversation out of settlement", async () => {
    h.state.muted = true;
    respondWith({ ...inserted });
    await expect(routeInboundEmail(event())).resolves.toEqual({ routed: true, duplicate: false, muted: true });
    expect(h.trace.at(-1)).toBe("routeMutedConversationArrival user-1 message=msg-1 db=admin");
  });

  it("reports the rule that settled the message", async () => {
    respondWith({ ...inserted });
    h.state.settlement = { settledBy: "rules", personalRule: { ruleId: "rule-1" } };
    await expect(routeInboundEmail(event())).resolves.toEqual({ routed: true, duplicate: false, triageRuleMatched: true, triageRuleId: "rule-1" });
    h.state.settlement = { settledBy: "rules", organizationRule: { ruleIds: ["org-1"] } };
    await expect(routeInboundEmail(event())).resolves.toEqual({ routed: true, duplicate: false, organizationRuleMatched: true, organizationRuleIds: ["org-1"] });
    h.state.settlement = { settledBy: "classification", personalRule: { ruleId: "rule-2" } };
    await expect(routeInboundEmail(event())).resolves.toEqual({ routed: true, duplicate: false, triageRuleMatched: true, triageRuleId: "rule-2" });
  });

  it("logs a participant write failure and continues", async () => {
    respondWith({ ...inserted, "email_message_participants upsert": { error: { message: "denied" } } });
    await routeInboundEmail(event());
    expect(console.error).toHaveBeenCalledWith("[email-service] email participant persistence failed:", "denied");
  });

  it("skips the participant write when no address is usable", async () => {
    respondWith({ ...inserted });
    await routeInboundEmail(event({ from: "", to: [], cc: [] }));
    expect(h.trace.some((line) => line.startsWith("email_message_participants"))).toBe(false);
  });
});

describe("routeInboundEmail attributes legacy mail to an account", () => {
  const legacy = { id: "conn-1", userId: "user-1" };

  it("does not look up an account while multi-account mail is off", async () => {
    respondWith({ ...inserted });
    await routeInboundEmail(event(), { legacyGmailConnector: legacy });
    expect(h.trace.some((line) => line.startsWith("email_accounts"))).toBe(false);
    expect(messageInsert()).not.toHaveProperty("account_id");
  });

  it("attributes a legacy Gmail import to the account made from its connector", async () => {
    vi.stubEnv("ALBARQUE_MULTI_ACCOUNT_EMAIL", "true");
    vi.stubEnv("ALBARQUE_INDEPENDENT_SMTP", "true");
    respondWith({ ...inserted, "email_accounts select maybeSingle": { data: { id: "acct-legacy", enabled: true } } });
    await routeInboundEmail(event({ originalRecipientHints: ["alias@example.com"] }), { legacyGmailConnector: legacy });
    expect(h.trace).toContain(`email_accounts select [id,enabled] where user_id="user-1" provider="gmail" legacy_connector_id="conn-1" maybeSingle`);
    expect(messageInsert()).toMatchObject({ account_id: "acct-legacy", provider: "gmail", original_recipient_hints: ["alias@example.com"] });
  });

  it("attributes forwarded mail to the account made from any legacy connector", async () => {
    vi.stubEnv("ALBARQUE_MULTI_ACCOUNT_EMAIL", "true");
    h.state.connector = { provider: "smtp" };
    respondWith({ ...inserted, "email_accounts select maybeSingle": { data: { id: "acct-legacy", enabled: true } } });
    await routeInboundEmail(event({ originalRecipientHints: ["alias@example.com"] }));
    expect(h.trace.slice(3, 6)).toEqual([
      expect.stringMatching(/^email_messages select /),
      "getFirstConfiguredConnector user-1",
      `email_accounts select [id,enabled] where user_id="user-1" provider="smtp" legacy_connector_id not is null maybeSingle`,
    ]);
    expect(messageInsert()).toMatchObject({ account_id: "acct-legacy", provider: "smtp" });
    expect(messageInsert()).not.toHaveProperty("original_recipient_hints");
  });

  it("keeps mail unattributed when no account was made from a connector", async () => {
    vi.stubEnv("ALBARQUE_MULTI_ACCOUNT_EMAIL", "true");
    respondWith({ ...inserted });
    await routeInboundEmail(event(), { legacyGmailConnector: legacy });
    expect(messageInsert()).not.toHaveProperty("account_id");
  });

  it("refuses mail for a paused account", async () => {
    vi.stubEnv("ALBARQUE_MULTI_ACCOUNT_EMAIL", "true");
    respondWith({ "email_accounts select maybeSingle": { data: { id: "acct-legacy", enabled: false } } });
    await expect(routeInboundEmail(event(), { legacyGmailConnector: legacy })).rejects.toThrow("Email account is paused.");
  });

  it("fails when the account lookup fails", async () => {
    vi.stubEnv("ALBARQUE_MULTI_ACCOUNT_EMAIL", "true");
    respondWith({ "email_accounts select maybeSingle": { error: { message: "down" } } });
    await expect(routeInboundEmail(event(), { legacyGmailConnector: legacy })).rejects.toThrow("Could not resolve the legacy mailbox account.");
  });

  it("never looks up a legacy account for a mailbox sync", async () => {
    vi.stubEnv("ALBARQUE_MULTI_ACCOUNT_EMAIL", "true");
    respondWith({ ...leaseHeld, ...inserted });
    await routeInboundEmail(event(), { account });
    expect(h.trace.filter((line) => line.startsWith("email_accounts"))).toHaveLength(1);
  });
});

describe("routeInboundEmail recovers from a racing insert", () => {
  const conflict = { error: { code: "23505", message: "duplicate key value violates unique constraint \"email_messages_user_id_resend_email_id_key\"" } };
  const racedColumns = "id,account_id,direction,classifier_source,triage_decision_evidence";

  it("records parts on the row stored by the other writer", async () => {
    respondWith({
      "email_messages insert single": conflict,
      "email_messages select maybeSingle": (query) => (query.columns === racedColumns ? { data: { id: "msg-race", direction: "incoming" } } : undefined),
    });
    await expect(routeInboundEmail(event({ attachments: [attachment({ id: "" })] }))).resolves.toEqual({ routed: true, duplicate: true });
    expect(h.trace.slice(7)).toEqual([
      `email_messages select [${racedColumns}] where user_id="user-1" resend_email_id="acct:msg-provider-1" maybeSingle`,
      `email_attachments select [id, filename, content_id, content_sha256, provider_attachment_id, storage_path] where user_id="user-1" message_id="msg-race"`,
      expect.stringMatching(/^email_attachments upsert /),
      "persistEmailCalendarInvites user=user-1 message=msg-race account=undefined attachments= bytes=undefined db=admin",
    ]);
  });

  it("uses the attributed account for invites on an unattributed recovered row", async () => {
    respondWith({
      ...leaseHeld,
      "email_messages insert single": conflict,
      "email_messages select maybeSingle": (query) => (query.columns === racedColumns ? { data: { id: "msg-race", direction: "incoming" } } : undefined),
    });
    await routeInboundEmail(event(), { account });
    expect(h.trace.at(-1)).toBe("persistEmailCalendarInvites user=user-1 message=msg-race account=acct-1 attachments= bytes=undefined db=admin");
  });

  it("keeps the recovered row's own mailbox for invites when another account already owns it", async () => {
    vi.stubEnv("ALBARQUE_MULTI_ACCOUNT_EMAIL", "true");
    respondWith({
      "email_accounts select maybeSingle": { data: { id: "acct-legacy", enabled: true } },
      "email_messages insert single": conflict,
      "email_messages select maybeSingle": (query) => (query.columns === racedColumns ? { data: { id: "msg-race", account_id: "acct-9", direction: "incoming" } } : undefined),
    });
    await expect(routeInboundEmail(event(), { legacyGmailConnector: { id: "conn-1", userId: "user-1" } })).resolves.toEqual({ routed: true, duplicate: true });
    expect(messageInsert()).toMatchObject({ account_id: "acct-legacy" });
    expect(h.trace.at(-1)).toBe("persistEmailCalendarInvites user=user-1 message=msg-race account=acct-9 attachments= bytes=undefined db=admin");
  });

  it("refuses a recovered row stored in the other direction", async () => {
    respondWith({
      "email_messages insert single": conflict,
      "email_messages select maybeSingle": (query) => (query.columns === racedColumns ? { data: { id: "msg-race", direction: "outgoing" } } : undefined),
    });
    await expect(routeInboundEmail(event())).rejects.toThrow("Message direction mismatch.");
  });

  it("fails with the database message when nothing was recovered", async () => {
    respondWith({ "email_messages insert single": conflict });
    await expect(routeInboundEmail(event())).rejects.toThrow("email_messages_user_id_resend_email_id_key");
    expect(console.error).toHaveBeenCalledWith("[mail-import-store] failed", expect.any(Object));
  });

  it("treats a legacy Gmail message already stored by native sync as a duplicate", async () => {
    respondWith({
      "email_messages insert single": { error: { code: "23505", message: "violates \"email_messages_gmail_message_idx\"" } },
      "email_messages select maybeSingle": (query) => (query.columns === "id" ? { data: { id: "msg-native" } } : undefined),
    });
    await expect(routeInboundEmail(event({ gmailMessageId: "g-1" }), { legacyGmailConnector: { id: "conn-1", userId: "user-1" } })).resolves.toEqual({ routed: true, duplicate: true });
    expect(h.trace.at(-1)).toBe(`email_messages select [id] where user_id="user-1" gmail_message_id="g-1" maybeSingle`);
  });

  it("treats a Gmail message this mailbox already stored under another import key as a duplicate", async () => {
    respondWith({
      ...leaseHeld,
      "email_messages insert single": { error: { code: "23505", message: "violates \"email_messages_gmail_message_idx\"" } },
      "email_messages select maybeSingle": (query) => (query.columns === "id,direction" ? { data: { id: "msg-sent", direction: "incoming" } } : undefined),
    });
    await expect(routeInboundEmail(event({ gmailMessageId: "g-1" }), { account })).resolves.toEqual({ routed: true, duplicate: true });
    expect(h.trace.at(-1)).toBe(`email_messages select [id,direction] where user_id="user-1" account_id="acct-1" gmail_message_id="g-1" maybeSingle`);
  });

  it("fails on the Gmail index conflict when no copy in the syncing mailbox holds it", async () => {
    respondWith({ ...leaseHeld, "email_messages insert single": { error: { code: "23505", message: "violates \"email_messages_gmail_message_idx\"" } } });
    await expect(routeInboundEmail(event({ gmailMessageId: "g-1" }), { account })).rejects.toThrow("email_messages_gmail_message_idx");
    expect(h.trace.at(-1)).toBe(`email_messages select [id,direction] where user_id="user-1" account_id="acct-1" gmail_message_id="g-1" maybeSingle`);
  });

  it("refuses the syncing mailbox's Gmail copy stored in the other direction", async () => {
    respondWith({
      ...leaseHeld,
      "email_messages insert single": { error: { code: "23505", message: "violates \"email_messages_gmail_message_idx\"" } },
      "email_messages select maybeSingle": (query) => (query.columns === "id,direction" ? { data: { id: "msg-sent", direction: "outgoing" } } : undefined),
    });
    await expect(routeInboundEmail(event({ gmailMessageId: "g-1" }), { account })).rejects.toThrow("Message direction mismatch.");
  });

  it("fails on the Gmail index conflict for forwarded mail", async () => {
    respondWith({ "email_messages insert single": { error: { code: "23505", message: "violates \"email_messages_gmail_message_idx\"" } } });
    await expect(routeInboundEmail(event({ gmailMessageId: "g-1" }))).rejects.toThrow("email_messages_gmail_message_idx");
    expect(h.trace.at(-1)).toMatch(/^email_messages insert /);
  });

  it("fails with the database message on any other insert error", async () => {
    respondWith({ "email_messages insert single": { error: { code: "XX000", message: "disk full" } } });
    await expect(routeInboundEmail(event())).rejects.toThrow("disk full");
  });
});

describe("routeInboundEmail records attachments", () => {
  const existingLookup = `email_attachments select [id, filename, content_id, content_sha256, provider_attachment_id, storage_path] where user_id="user-1" message_id="msg-1"`;
  const sha = (text: string) => createHash("sha256").update(Buffer.from(text)).digest("hex");

  function withExisting(rows: unknown[], extra: Record<string, Response | ((query: Query) => Response | undefined)> = {}) {
    respondWith({ ...inserted, "email_attachments select": { data: rows }, ...extra });
  }

  function attachmentTrace() {
    return h.trace.filter((line) => line.startsWith("email_attachments") || line.startsWith("storage") || line.startsWith("createSupabaseAdmin(signal)"));
  }

  it("stores given bytes once and upserts rows by content hash", async () => {
    withExisting([]);
    const bytes = new Map([["att-1", Buffer.from("abc")], ["att-2", Buffer.from("abc")]]);
    await routeInboundEmail(event({ attachments: [attachment(), attachment({ id: "att-2", filename: "copy.pdf", contentId: "<cid-1>", disposition: "inline" })] }), { attachmentBytesById: bytes });
    const hash = sha("abc");
    expect(attachmentTrace()).toEqual([
      existingLookup,
      "createSupabaseAdmin(signal)",
      `storage upload email-attachments user-1/msg-1/${hash} abc options={"contentType":"application/pdf","upsert":true}`,
      `email_attachments upsert [{"user_id":"user-1","message_id":"msg-1","filename":"report.pdf","content_type":"application/pdf","size_bytes":3,"disposition":null,"content_id":null,"provider_attachment_id":"att-1","storage_bucket":"email-attachments","storage_path":"user-1/msg-1/${hash}","content_sha256":"${hash}"},{"user_id":"user-1","message_id":"msg-1","filename":"copy.pdf","content_type":"application/pdf","size_bytes":3,"disposition":"inline","content_id":"cid-1","provider_attachment_id":"att-2","storage_bucket":"email-attachments","storage_path":"user-1/msg-1/${hash}","content_sha256":"${hash}"}] options={"onConflict":"user_id,message_id,content_sha256","ignoreDuplicates":true}`,
    ]);
    expect(messageInsert()?.attachment_summaries).toEqual([
      { id: "att-1", filename: "report.pdf", contentType: "application/pdf", size: 3 },
      { id: "att-2", filename: "copy.pdf", contentType: "application/pdf", size: 3, contentId: "<cid-1>", disposition: "inline" },
    ]);
  });

  it("downloads content from a URL and leaves the URL out of the stored summary", async () => {
    withExisting([]);
    const fetchMock = vi.fn(async (_url: string, init: { signal?: AbortSignal }) => {
      h.trace.push(`fetch ${_url} signal=${Boolean(init.signal)}`);
      return new Response("xyz");
    });
    vi.stubGlobal("fetch", fetchMock);
    await routeInboundEmail(event({ attachments: [attachment({ contentType: "", downloadUrl: "https://files.example.com/a" })] }));
    expect(h.trace).toContain("fetch https://files.example.com/a signal=true");
    expect(attachmentTrace()[2]).toBe(`storage upload email-attachments user-1/msg-1/${sha("xyz")} xyz options={"contentType":"application/octet-stream","upsert":true}`);
    expect(messageInsert()?.attachment_summaries).toEqual([{ id: "att-1", filename: "report.pdf", contentType: "", size: 3 }]);
  });

  it("records a failed download without content", async () => {
    withExisting([]);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("no", { status: 404 })));
    await routeInboundEmail(event({ attachments: [attachment({ downloadUrl: "https://files.example.com/a" })] }));
    expect(attachmentTrace()).toEqual([
      existingLookup,
      `email_attachments upsert [{"user_id":"user-1","message_id":"msg-1","filename":"report.pdf","content_type":"application/pdf","size_bytes":3,"disposition":null,"content_id":null,"provider_attachment_id":"att-1","storage_bucket":"email-attachments","storage_path":null,"content_sha256":null}] options={"onConflict":"user_id,message_id,provider_attachment_id","ignoreDuplicates":true}`,
    ]);
  });

  it("records an upload failure without content and logs it", async () => {
    withExisting([]);
    const hash = sha("abc");
    h.state.uploadError = { [`user-1/msg-1/${hash}`]: "bucket full" };
    await routeInboundEmail(event({ attachments: [attachment()] }), { attachmentBytesById: new Map([["att-1", Buffer.from("abc")]]) });
    expect(attachmentTrace().at(-1)).toContain(`"storage_path":null,"content_sha256":null}] options={"onConflict":"user_id,message_id,provider_attachment_id","ignoreDuplicates":true}`);
    expect(console.error).toHaveBeenCalledWith("[email-service] email attachment content persistence failed:", "bucket full");
  });

  it("reuses content already stored for the message", async () => {
    const hash = sha("abc");
    withExisting([{ id: "row-1", filename: "report.pdf", content_id: null, content_sha256: hash, provider_attachment_id: "att-old", storage_path: "stored/path" }]);
    await routeInboundEmail(event({ attachments: [attachment()] }), { attachmentBytesById: new Map([["att-1", Buffer.from("abc")]]) });
    expect(attachmentTrace()).toEqual([
      existingLookup,
      `email_attachments upsert [{"user_id":"user-1","message_id":"msg-1","filename":"report.pdf","content_type":"application/pdf","size_bytes":3,"disposition":null,"content_id":null,"provider_attachment_id":"att-1","storage_bucket":"email-attachments","storage_path":"stored/path","content_sha256":"${hash}"}] options={"onConflict":"user_id,message_id,content_sha256","ignoreDuplicates":true}`,
    ]);
  });

  it("carries a clean name from a row with the same content to a degraded name", async () => {
    const hash = sha("abc");
    withExisting([{ id: "row-1", filename: "clean.pdf", content_id: null, content_sha256: hash, provider_attachment_id: "other", storage_path: "stored/path" }]);
    await routeInboundEmail(event({ attachments: [attachment({ filename: "attachment" })] }), { attachmentBytesById: new Map([["att-1", Buffer.from("abc")]]) });
    expect(attachmentTrace().at(-1)).toContain(`"filename":"clean.pdf"`);
  });

  it("carries a clean name from a row with the same provider id to a degraded name", async () => {
    withExisting([{ id: "row-1", filename: "clean.pdf", content_id: null, content_sha256: "older", provider_attachment_id: "att-1", storage_path: "stored/older" }]);
    await routeInboundEmail(event({ attachments: [attachment({ filename: "attachment" })] }), { attachmentBytesById: new Map([["att-1", Buffer.from("abc")]]) });
    expect(attachmentTrace().slice(3)).toEqual([expect.stringContaining(`"filename":"clean.pdf"`)]);
  });

  it("looks up a clean name across the owner's attachments with the same content", async () => {
    const hash = sha("abc");
    withExisting([], { "email_attachments select": (query) => ({ data: query.columns === "filename,content_sha256" ? [{ filename: "attachment" }, { filename: "owner-clean.pdf" }] : [] }) });
    await routeInboundEmail(event({ attachments: [attachment({ filename: "attachment" })] }), { attachmentBytesById: new Map([["att-1", Buffer.from("abc")]]) });
    expect(attachmentTrace()).toEqual([
      existingLookup,
      "createSupabaseAdmin(signal)",
      `storage upload email-attachments user-1/msg-1/${hash} abc options={"contentType":"application/pdf","upsert":true}`,
      `email_attachments select [filename,content_sha256] where user_id="user-1" content_sha256="${hash}" limit 10`,
      expect.stringContaining(`"filename":"owner-clean.pdf"`),
    ]);
  });

  it("repairs a degraded stored name and replaces stale placeholders once content is stored", async () => {
    const hash = sha("abc");
    withExisting([
      { id: "row-degraded", filename: "attachment", content_id: null, content_sha256: hash, provider_attachment_id: "x", storage_path: "stored/path" },
      { id: "row-placeholder", filename: "attachment", content_id: null, content_sha256: null, provider_attachment_id: "att-1", storage_path: null },
      { id: "row-name", filename: "report.pdf", content_id: null, content_sha256: null, provider_attachment_id: null, storage_path: null },
    ]);
    await routeInboundEmail(event({ attachments: [attachment()] }), { attachmentBytesById: new Map([["att-1", Buffer.from("abc")]]) });
    expect(attachmentTrace()).toEqual([
      existingLookup,
      `email_attachments update {"filename":"report.pdf"} where user_id="user-1" id="row-degraded"`,
      `email_attachments delete where user_id="user-1" id in ["row-placeholder","row-name"]`,
      expect.stringContaining(`"storage_path":"stored/path","content_sha256":"${hash}"`),
    ]);
  });

  it("does not repair the name of a placeholder about to be replaced", async () => {
    withExisting([{ id: "row-placeholder", filename: "attachment", content_id: null, content_sha256: null, provider_attachment_id: "att-1", storage_path: null }]);
    await routeInboundEmail(event({ attachments: [attachment()] }), { attachmentBytesById: new Map([["att-1", Buffer.from("abc")]]) });
    expect(attachmentTrace().filter((line) => line.includes(" update "))).toEqual([]);
    expect(attachmentTrace()).toContain(`email_attachments delete where user_id="user-1" id in ["row-placeholder"]`);
  });

  it("skips an attachment without content when a stored row has its name", async () => {
    withExisting([{ id: "row-1", filename: "report.pdf", content_id: null, content_sha256: "h", provider_attachment_id: "other", storage_path: "stored/path" }]);
    await routeInboundEmail(event({ attachments: [attachment()] }));
    expect(attachmentTrace()).toEqual([existingLookup]);
  });

  it("keeps a stored row when an attachment without content has its provider id under another name", async () => {
    withExisting([{ id: "row-1", filename: "old-name.pdf", content_id: null, content_sha256: "h", provider_attachment_id: "att-1", storage_path: "stored/path" }]);
    await routeInboundEmail(event({ attachments: [attachment()] }));
    expect(attachmentTrace()).toEqual([existingLookup]);
  });

  it("skips an attachment without content when a placeholder already records it", async () => {
    withExisting([{ id: "row-1", filename: "other.pdf", content_id: null, content_sha256: null, provider_attachment_id: "att-1", storage_path: null }]);
    await routeInboundEmail(event({ attachments: [attachment()] }));
    expect(attachmentTrace()).toEqual([existingLookup]);
  });

  it("records attachments without content once the time budget runs out, skipping recorded ones", async () => {
    withExisting([{ id: "row-1", filename: "old.pdf", content_id: null, content_sha256: "h", provider_attachment_id: "att-2", storage_path: "stored/path" }]);
    h.state.advanceClockOnUpload = true;
    const bytes = new Map([["att-1", Buffer.from("abc")], ["att-2", Buffer.from("def")], ["att-3", Buffer.from("ghi")]]);
    await routeInboundEmail(event({ attachments: [attachment(), attachment({ id: "att-2", filename: "two.pdf" }), attachment({ id: "att-3", filename: "three.pdf" })] }), { attachmentBytesById: bytes });
    expect(attachmentTrace()).toEqual([
      existingLookup,
      "createSupabaseAdmin(signal)",
      `storage upload email-attachments user-1/msg-1/${sha("abc")} abc options={"contentType":"application/pdf","upsert":true}`,
      expect.stringContaining(`options={"onConflict":"user_id,message_id,content_sha256","ignoreDuplicates":true}`),
      `email_attachments upsert [{"user_id":"user-1","message_id":"msg-1","filename":"three.pdf","content_type":"application/pdf","size_bytes":3,"disposition":null,"content_id":null,"provider_attachment_id":"att-3","storage_bucket":"email-attachments","storage_path":null,"content_sha256":null}] options={"onConflict":"user_id,message_id,provider_attachment_id","ignoreDuplicates":true}`,
    ]);
    expect(console.warn).toHaveBeenCalledWith("[email-service] attachment time budget ran out; 1 attachment(s) recorded without stored content");
  });

  it("logs each failed attachment row write", async () => {
    withExisting([], { "email_attachments upsert": { error: { message: "denied" } } });
    await routeInboundEmail(event({ attachments: [attachment()] }));
    expect(console.error).toHaveBeenCalledWith("[email-service] email attachment metadata persistence failed:", "denied");
  });

  it("keeps at most the inbound attachment limit", async () => {
    withExisting([]);
    const many = Array.from({ length: 52 }, (_, index) => attachment({ id: `att-${index}`, filename: `f${index}.txt` }));
    await routeInboundEmail(event({ attachments: many }));
    expect((messageInsert()?.attachment_summaries as unknown[]).length).toBe(50);
  });
});
