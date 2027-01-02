// @vitest-environment node
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { LOCAL_USER_ID } from "@/lib/local-user";
import { createLocalSupabaseClient } from "./local-db/client";
import { openLocalDatabase } from "./local-db/database";
import type { StoredMailAccount } from "./mail-accounts";
import { OutboundSendFailure, type OutboundMessage } from "./outbound-sender";
import { mailAccountSender } from "./outbound-senders";

const fakes = vi.hoisted(() => ({ db: undefined as unknown, send: vi.fn() }));
vi.mock("./supabase-admin", () => ({ createSupabaseAdmin: () => fakes.db }));
vi.mock("./mail-adapters", async original => ({
  ...await original<typeof import("./mail-adapters")>(),
  createMailAdapter: async () => ({ send: fakes.send, close: async () => { } }),
}));

const message: OutboundMessage = {
  kind: "new", to: ["bo@example.test"], cc: [], bcc: [], subject: "Hello", text: "Hi", html: "<p>Hi</p>", highPriority: false,
  attachments: [], original: { messageId: null, references: null },
};
let database: Awaited<ReturnType<typeof openLocalDatabase>>;
let account: StoredMailAccount;
const set = (sql: string) => database.pg.query(`update email_accounts set ${sql}`);
const send = (beforeContact = vi.fn(async () => { })) =>
  mailAccountSender({ userId: LOCAL_USER_ID, account, fromEmail: "me@example.test" }).send(message, { beforeContact });
const failure = (sending: Promise<unknown>) => sending.then(() => { throw new Error("The send went out."); }, (error: OutboundSendFailure) => error);

beforeAll(async () => {
  database = await openLocalDatabase({ migrationsDir: path.join(process.cwd(), "db/migrations") });
  fakes.db = createLocalSupabaseClient("service_role", async () => database) as unknown as SupabaseClient;
  account = (await database.pg.query(`insert into email_accounts(user_id, provider, transport, email, status, enabled)
    values ($1, 'gmail', 'gmail_api', 'me@example.test', 'connected', true) returning *`, [LOCAL_USER_ID])).rows[0] as StoredMailAccount;
}, 120_000);
beforeEach(async () => {
  fakes.send.mockReset().mockResolvedValue({ id: "sent-id" });
  await set("status = 'connected', lease_id = null, lease_until = null, retry_at = null, last_error_reason = null");
});
afterAll(async () => { await database?.close(); });

it("waits for a sync to let go of the mailbox, then sends once", async () => {
  await set("lease_id = gen_random_uuid(), lease_until = now() + interval '90 seconds'");
  const beforeContact = vi.fn(async () => { });
  const sending = send(beforeContact);
  await new Promise(resolve => setTimeout(resolve, 700));
  // Still waiting: the attempt must not be marked as sending yet.
  expect(beforeContact).not.toHaveBeenCalled();
  await set("lease_id = null, lease_until = null");
  await sending;
  expect(beforeContact).toHaveBeenCalledOnce();
  expect(fakes.send).toHaveBeenCalledOnce();
  expect((await database.pg.query("select lease_id from email_accounts")).rows).toEqual([{ lease_id: null }]);
});

it("sends during the pause after a sync that failed on a message, and keeps the pause for sync", async () => {
  await set("retry_at = now() + interval '1 hour', last_error_reason = 'message_import'");
  await send();
  expect(fakes.send).toHaveBeenCalledOnce();
  expect((await database.pg.query("select lease_id, retry_at > now() paused from email_accounts")).rows).toEqual([{ lease_id: null, paused: true }]);
});

it.each([
  ["a provider limit", "retry_at = now() + interval '1 hour', last_error_reason = 'rate_limited'", /paused after an error/],
  ["an expired sign-in", "status = 'reauth_required'", /disconnected/],
])("fails at once, with nothing sent, for %s", async (_case, state, shown) => {
  await set(state);
  const beforeContact = vi.fn(async () => { });
  const error = await failure(send(beforeContact));
  expect(error).toMatchObject({ delivery: "not_sent" });
  expect(error.userError.message).toMatch(shown);
  expect(beforeContact).not.toHaveBeenCalled();
  expect(fakes.send).not.toHaveBeenCalled();
});

it("releases the mailbox when the attempt can no longer be marked as sending", async () => {
  const error = await failure(send(vi.fn(async () => { throw new Error("claim lost"); })));
  expect(error).toMatchObject({ delivery: "not_sent", recordedError: new Error("claim lost") });
  expect(fakes.send).not.toHaveBeenCalled();
  expect((await database.pg.query("select lease_id from email_accounts")).rows).toEqual([{ lease_id: null }]);
});
