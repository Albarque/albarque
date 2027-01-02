// @vitest-environment node
import path from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { storedInboxWorkflows } from "@/lib/inbox-query";
import { LOCAL_USER_ID } from "@/lib/local-user";
import { createLocalSupabaseClient } from "./local-db/client";
import { openLocalDatabase } from "./local-db/database";
import { listInboxMessagesWithTiming, type ListInboxMessagesFilters } from "./email-inbox-projection";

vi.mock("./supabase-admin", () => ({ createSupabaseAdmin: () => createLocalSupabaseClient("service_role", async () => database) }));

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
  // Mail that only one part of a search finds: the body, either kind of attachment, or an email without stored search text.
  await rows("update email_messages set text_body = 'Quarterly 100% Budget' where subject in ('mail-3', 'mail-14')");
  await rows("update email_messages set attachment_summaries = '[{\"filename\": \"Budget.pdf\", \"contentType\": \"application/pdf\"}]' where subject = 'mail-6'");
  await rows("insert into email_attachments(user_id, message_id, filename, content_type, size_bytes) select user_id, id, 'budget-old.PDF', 'application/pdf', 1 from email_messages where subject = 'mail-9'");
  await rows("update email_messages set html_body = '<p>budget</p>', sender = 'Ann <ann@example.test>' where subject = 'mail-20'");
  await rows("delete from email_message_search s using email_messages m where m.id = s.message_id and m.subject = 'mail-20'");
  await rows("update email_messages set text_body = 'budget', triage_disposition = 'system_hidden' where subject = 'mail-21'");
  // Conversations with the same time, so a page can end between them.
  await rows("update email_messages set received_at = (select received_at from email_messages where subject = 'mail-22') where subject in ('mail-26', 'mail-30')");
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

const searches: Array<[object, number]> = [
  [{ text: "BUDGET" }, 5], [{ text: "100%" }, 2], [{ text: "a" }, 47], [{ text: "nothing-like-this" }, 0], [{ text: "", from: "ann@" }, 1],
  [{ text: "budget", subject: "MAIL-1" }, 1], [{ text: "", hasAttachment: true }, 2], [{ text: "budget", fileType: "pdf" }, 2], [{ text: "", filename: "old" }, 1],
  [{ text: "budget", after: new Date(Date.now() - 10.5 * 86_400_000).toISOString(), before: new Date(Date.now() - 4.5 * 86_400_000).toISOString() }, 2],
  [{ text: "budget", snoozed: true }, 0], [{ text: "", folder: "00000000-0000-4000-8000-00000000000f" }, 0],
];
it.each(searches)("finds the same conversations as checking every message: %j", async (spec, found) => {
  const expected = await rows<{ id: string }>(`select distinct cm.conversation_id id from email_messages m join email_conversation_members cm on cm.message_id = m.id
    where m.user_id = $1 and m.triage_disposition <> 'system_hidden' and om_conversation_message_matches(m, $2) order by 1`, [owner, spec]);
  expect(await rows("select id from om_conversation_search_ids($1, $2) id order by 1", [owner, spec])).toEqual(expected);
  const visible = (await rows<{ id: string }>(`select id from ${REFERENCE}`, [owner, null, null, spec])).map(row => row.id).sort();
  const [{ page, counts }] = await rows<{ page: { rows: Array<{ id: string }> }; counts: { counts: Record<string, number> } }>(
    "select om_conversation_inbox_first_page($1, null, null, $2, '{\"includeOutgoing\": true}', 51) page, om_conversation_inbox_counts($1, null, null, $2) counts", [owner, spec]);
  expect(page.rows.map(row => row.id).sort()).toEqual(visible);
  expect(Object.values(counts.counts).reduce((sum, count) => sum + count, 0)).toBe(visible.length);
  if (!("snoozed" in spec)) expect(expected).toHaveLength(found);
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

const scrolls: Array<[ListInboxMessagesFilters, object, string]> = [
  [{}, {}, "true"], [{ sort: "priority" }, {}, "true"], [{ sort: "priority", priority: "medium" }, {}, "triage_priority = 'medium'"],
  [{ workflows: ["fyi"] }, {}, "true"], [{ label: ["!project"] }, {}, "true"], [{ unread: true }, {}, "opened_at is null"],
  [{ muted: true }, { muted: true }, "true"], [{ snoozed: true }, { snoozed: true }, "true"], [{ query: "mail-1" }, { text: "mail-1" }, "true"],
];
it.each(scrolls)("shows every conversation once, in order, while scrolling: %j", async (filters, spec, condition) => {
  const priority = filters.sort === "priority" ? "array_position(array['high', 'medium', 'low'], triage_priority)," : "";
  const expected = (await rows<{ id: string }>(`select id from ${REFERENCE} where ${condition} order by user_pinned_at is not null desc, ${priority} conversation_activity_at desc, id desc`,
    [owner, storedInboxWorkflows(filters.workflows), filters.label ?? [], spec])).map(row => row.id);
  expect(expected.length).toBeGreaterThan(3);
  const [markers] = await rows(`select bool_or(user_pinned_at is not null) pinned, bool_or(user_pinned_at is null) unpinned from ${REFERENCE} where ${condition}`,
    [owner, storedInboxWorkflows(filters.workflows), filters.label ?? [], spec]);
  for (const limit of [1, 3, 7]) {
    const shown: string[] = [];
    let cursor: string | undefined;
    do {
      const { payload } = await listInboxMessagesWithTiming(owner, { ...filters, conversations: true, includeOutgoing: true, includeCounts: false, limit, cursor });
      // The markers describe the whole list on every page.
      expect({ pinned: payload.hasPinned, unpinned: payload.hasUnpinned }).toEqual(markers);
      shown.push(...payload.messages.map(message => message.id));
      cursor = payload.nextCursor;
    } while (cursor && shown.length <= expected.length);
    expect(shown).toEqual(expected);
  }
}, 60_000);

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
