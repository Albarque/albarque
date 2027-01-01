// @vitest-environment node
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { LOCAL_USER_ID } from "@/lib/local-user";
import { openLocalDatabase } from "./local-db/database";

// om_conversation_inbox_messages builds every conversation's full row, so it is the reference the
// lighter count, startup and first-page functions have to agree with.
const owner = LOCAL_USER_ID;
let database: Awaited<ReturnType<typeof openLocalDatabase>>;
const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await database.pg.query(sql, params)).rows as T[];

beforeAll(async () => {
  database = await openLocalDatabase({ migrationsDir: path.join(process.cwd(), "db/migrations") });
  await rows(`insert into email_accounts(user_id, provider, transport, email, status, enabled, ai_enabled)
    values ($1, 'gmail', 'gmail_api', 'me@example.test', 'connected', true, true)`, [owner]);
  await rows("insert into email_labels(user_id, slug, name, kind, application_mode) values ($1, 'project', 'Project', 'custom', 'manual')", [owner]);
  for (let index = 0; index < 48; index++) {
    const waiting = index % 4 === 1;
    await rows(`with added as (
        insert into email_messages(user_id, route_key, resend_email_id, sender, subject, message_id, received_at, account_id,
          triage_queue, triage_disposition, triage_priority, opened_at, user_snoozed_until, user_muted_at, user_pinned_at, triage_reason, triage_due_at)
        select $1, 'route', $2::text, 'Bo <bo@example.test>', $2, '<' || $2 || '@example.test>', now() - make_interval(days => $3::int), a.id,
          $4, $5, $6, case when $3::int % 3 = 0 then now() end, case when $3::int % 11 = 5 then now() + interval '1 day' end,
          case when $3::int % 5 = 0 then now() end, case when $3::int % 9 = 0 then now() end, $7, now() + interval '30 days'
        from email_accounts a where a.user_id = $1 returning id
      ) insert into email_message_labels(user_id, message_id, label_id, source)
        select $1, added.id, l.id, 'user' from added, email_labels l where l.user_id = $1 and l.slug = 'project' and $3::int % 7 = 0`,
      [owner, `mail-${index}`, index, waiting ? "waiting" : ["needs_reply", "fyi", "fyi", "to_do"][index % 4],
        index % 13 === 12 ? "trash" : index % 10 === 7 ? "archived" : "inbox", ["high", "medium", "low"][index % 3],
        // A stated due date in the future holds these back, where the three-day default would not.
        waiting && index > 30 ? "Automatic conversation: waiting for an answer" : ""]);
  }
}, 120_000);
afterAll(async () => { await database?.close(); });

// The reference has no `muted` option, so it is applied outside.
const REFERENCE = "(select * from public.om_conversation_inbox_messages($1, $2, $3, $4::jsonb - 'muted') where $4::jsonb->>'muted' is null or user_muted_at is not null) full_rows";
const views: Array<[string[], string[], object]> = [
  [[], [], {}], [["fyi"], [], {}], [["suggestions", "important"], ["project"], {}], [[], ["!project"], {}],
  [[], ["!"], {}], [["waiting"], ["!!"], {}], [[], [], { snoozed: true }], [[], [], { text: "mail-1" }],
  [[], [], { muted: true }], [["fyi"], [], { text: "", muted: true }],
];
it.each(views)("counts the same conversations as the full rows: %j %j %j", async (workflows, categories, spec) => {
  const [{ result }] = await rows<{ result: { counts: Record<string, number>; unreadCounts: Record<string, number>; hasPinned: boolean; hasUnpinned: boolean } }>(
    "select om_conversation_inbox_counts($1, $2, $3, $4) result", [owner, workflows, categories, spec]);
  for (const name of Object.keys(result.counts)) {
    const [expected] = await rows(`select count(*)::int total, (count(*) filter (where opened_at is null))::int unread from ${REFERENCE}`, [owner, [name], categories, spec]);
    expect({ name, total: result.counts[name], unread: result.unreadCounts[name] }).toEqual({ name, ...expected });
  }
  const [markers] = await rows(`select coalesce(bool_or(user_pinned_at is not null), false) pinned, coalesce(bool_or(user_pinned_at is null), false) unpinned from ${REFERENCE}`, [owner, workflows, categories, spec]);
  expect({ pinned: result.hasPinned, unpinned: result.hasUnpinned }).toEqual(markers);
});

it("opens the inbox and the Muted mailbox with the same rows in the same order", async () => {
  const page = `select coalesce(jsonb_agg(to_jsonb(p)), '[]') as rows from (select * from ${REFERENCE} where $5::boolean is false or user_muted_at is not null
    order by user_pinned_at is not null desc, conversation_activity_at desc, id desc limit 21) p`;
  const [startup] = await rows<{ result: { rows: unknown[] } }>("select om_conversation_inbox_startup_page($1, $2, $3, 21) result", [owner, ["fyi"], []]);
  const [inbox] = await rows<{ rows: unknown[] }>(page, [owner, ["fyi"], [], { text: "" }, false]);
  expect(startup.result.rows.length).toBeGreaterThan(5);
  expect(startup.result.rows).toEqual(inbox.rows);
  const [first] = await rows<{ result: { rows: unknown[] } }>("select om_conversation_inbox_first_page($1, null, null, $2, $3, 21) result",
    [owner, { text: "" }, { muted: true, includeOutgoing: true }]);
  const [muted] = await rows<{ rows: unknown[] }>(page, [owner, null, null, { text: "" }, true]);
  expect(first.result.rows.length).toBeGreaterThan(5);
  expect(first.result.rows).toEqual(muted.rows);
});

it("queues exactly the waiting conversations that are due", async () => {
  // Connecting an account starts automation from that moment; these messages are older.
  await rows("update email_accounts set automation_since = now() - interval '1 year'");
  await rows("delete from email_triage_jobs");
  const due = await rows(`select id from public.om_conversation_head_rows($1) where triage_disposition = 'inbox' and triage_queue = 'waiting'
    and conversation_next_check_at <= now() order by id`, [owner]);
  const [{ waiting }] = await rows<{ waiting: number }>("select count(*)::int waiting from public.om_conversation_head_rows($1) where triage_disposition = 'inbox' and triage_queue = 'waiting'", [owner]);
  expect(due.length).toBeGreaterThan(0);
  expect(due.length).toBeLessThan(waiting);
  await rows("select om_enqueue_due_email_conversations(100)");
  expect(await rows("select message_id id from email_triage_jobs where reason = 'automatic_conversation_due' order by 1")).toEqual(due);
});

it("counts a label's mail once per mailbox", async () => {
  const [counts] = await rows<Record<string, number>>("select c.* from email_labels l, om_email_label_counts($1, array[l.id]) c where l.slug = 'project'", [owner]);
  const [expected] = await rows(`select count(*) filter (where m.triage_disposition = 'inbox')::int inbox, count(*) filter (where m.opened_at is null)::int unread,
      count(*) filter (where om_inbox_workflow_view(m.triage_disposition, m.triage_queue) = 'fyi')::int fyi
    from email_message_labels ml join email_labels l on l.id = ml.label_id and l.slug = 'project' join email_messages m on m.id = ml.message_id`);
  expect({ inbox: Number(counts.inbox), unread: Number(counts.unread), fyi: Number(counts.fyi) }).toEqual(expected);
});
