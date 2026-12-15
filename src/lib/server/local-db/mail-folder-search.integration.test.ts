// @vitest-environment node
import { readFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { openLocalDatabase, type LocalDatabase } from "./database";

const user = "00000000-0000-4000-8000-0000000000f1";
const account = "00000000-0000-4000-8000-0000000000f2";
const projects = "00000000-0000-4000-8000-0000000000f3";
const receipts = "00000000-0000-4000-8000-0000000000f4";
const inbox = "00000000-0000-4000-8000-0000000000f5";
let database: LocalDatabase;

async function message(id: string, folder: string, providerId: string, flags: string[] = [], removed = false) {
  await database.pg.query(
    `insert into public.email_messages(id, user_id, route_key, resend_email_id, sender, subject, message_id, received_at)
     values ($1::uuid, $2, 'route', $3, 'Ana <ana@example.com>', $4, $5, now())`,
    [id, user, id, `Subject ${id}`, `<${id}@example.com>`]);
  await database.pg.query(
    `insert into public.email_provider_messages(user_id, account_id, folder_id, provider_id, message_id, flags, removed)
     values ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
    [user, account, folder, providerId, id, JSON.stringify(flags), removed]);
}

async function matching(spec: Record<string, unknown>) {
  const { rows } = await database.pg.query<{ id: string }>(
    `select m.id from public.email_messages m where m.user_id = $1
       and public.om_email_matches_search(m, $2::jsonb) and public.om_conversation_message_matches(m, $2::jsonb)
     order by m.id`, [user, JSON.stringify(spec)]);
  return rows.map(row => row.id.slice(-2));
}

beforeAll(async () => {
  database = await openLocalDatabase({ migrationsDir: path.join(process.cwd(), "db/migrations") });
  await database.pg.query("insert into auth.users(id, email) values ($1, 'folders@example.test')", [user]);
  await database.pg.query(`insert into public.email_accounts(id, user_id, provider, transport, email) values ($1, $2, 'imap', 'imap_smtp', 'me@example.com')`, [account, user]);
  for (const [id, providerId, role] of [[inbox, "INBOX", "inbox"], [projects, "Projects", "custom"], [receipts, "Label_9", "label"]])
    await database.pg.query(`insert into public.email_account_folders(id, user_id, account_id, provider_id, name, role) values ($1, $2, $3, $4, $4, $5)`, [id, user, account, providerId, role]);
  await message("00000000-0000-4000-8000-0000000000a1", projects, "p-1");
  await message("00000000-0000-4000-8000-0000000000a2", inbox, "i-2", ["INBOX", "Label_9"]);
  await message("00000000-0000-4000-8000-0000000000a3", inbox, "i-3", ["INBOX"]);
  await message("00000000-0000-4000-8000-0000000000a4", projects, "p-4", [], true);
}, 120_000);

afterAll(async () => { await database?.close(); });

it("limits a search to the mail filed in one folder, leaving out copies that left it", async () => {
  expect(await matching({ text: "", folder: projects })).toEqual(["a1"]);
});

it("finds Gmail-style labels through the labels on the stored copy", async () => {
  expect(await matching({ text: "", folder: receipts })).toEqual(["a2"]);
});

it("combines the folder with the other conditions, and ignores it when absent", async () => {
  expect(await matching({ text: "a3", folder: projects })).toEqual([]);
  expect(await matching({ text: "" })).toEqual(["a1", "a2", "a3", "a4"]);
});

it("searches the stored search text, HTML without its tags, and follows edits", async () => {
  const id = "00000000-0000-4000-8000-0000000000a5";
  await database.pg.query(
    `insert into public.email_messages(id, user_id, route_key, resend_email_id, sender, subject, message_id, received_at, html_body)
     values ($1::uuid, $2, 'route', $1, 'Bo <bo@example.com>', 'Plans', '<a5@example.com>', now(), '<p class="Quarterly">The <b>Lisbon</b> offsite</p>')`,
    [id, user]);
  expect(await matching({ text: "LISBON offsite" })).toEqual(["a5"]);
  // Tag text is not message text.
  expect(await matching({ text: "quarterly" })).toEqual([]);
  await database.pg.query(`update public.email_messages set subject = 'Porto trip' where id = $1`, [id]);
  expect(await matching({ text: "porto" })).toEqual(["a5"]);
});

it("counts unread incoming mail per folder and label, leaving out read mail and copies that left", async () => {
  await database.pg.query(`update public.email_messages set opened_at = now() where id = '00000000-0000-4000-8000-0000000000a3'`);
  const { rows } = await database.pg.transaction(async (tx) => {
    await tx.exec("set local role service_role");
    return tx.query<{ folder_id: string; unread: string }>(
      "select folder_id, unread from public.om_mail_folder_unread($1) order by folder_id", [user]);
  });
  expect(rows.map(row => [row.folder_id, Number(row.unread)])).toEqual([[projects, 1], [receipts, 1]]);
});

it("restricts unread count execution to the service role on fresh and upgraded schemas", async () => {
  const privileges = `select
    has_function_privilege('anon', 'public.om_mail_folder_unread(uuid)', 'EXECUTE') as anon,
    has_function_privilege('authenticated', 'public.om_mail_folder_unread(uuid)', 'EXECUTE') as authenticated,
    has_function_privilege('service_role', 'public.om_mail_folder_unread(uuid)', 'EXECUTE') as service`;
  const restricted = [{ anon: false, authenticated: false, service: true }];
  expect((await database.pg.query(privileges)).rows).toEqual(restricted);

  const upgrade = await readFile(path.join(process.cwd(), "db/migrations/0054_restrict_mail_folder_unread.sql"), "utf8");
  await database.pg.transaction(async (tx) => {
    // Model both PostgreSQL's default PUBLIC access and explicit hosted grants.
    await tx.exec("grant execute on function public.om_mail_folder_unread(uuid) to public, anon, authenticated");
    await tx.exec(upgrade);
    expect((await tx.query(privileges)).rows).toEqual(restricted);
  });
});
