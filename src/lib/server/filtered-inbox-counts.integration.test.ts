// @vitest-environment node
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it } from "vitest";
import { inboxCountFilters, inboxQueryFilters, normalizeInboxQuery } from "@/lib/inbox-query";
import { inboxMatchingCount } from "@/lib/inbox-queues";
import { LOCAL_USER_ID } from "@/lib/local-user";
import { createLocalSupabaseClient } from "./local-db/client";
import { openLocalDatabase } from "./local-db/database";
import { getInboxCountBundle } from "./email-inbox-counts";
import { getSpecialMailboxCounts, inboxScopedMessagesQuery } from "./email-inbox-projection";

it("counts the conversation heads selected by the filtered bulk query in each mailbox", async () => {
  const database = await openLocalDatabase({ migrationsDir: path.join(process.cwd(), "db/migrations") });
  const db = createLocalSupabaseClient("service_role", async () => database) as unknown as SupabaseClient;
  const owner = LOCAL_USER_ID;
  try {
    await database.pg.query("insert into email_labels(user_id, slug, name, kind, application_mode) values ($1, 'project', 'Project', 'custom', 'manual')", [owner]);
    for (const key of ["new", "read", "later", "muted", "other", "trash"]) {
      await database.pg.query(
        `with added as (
          insert into email_messages(user_id, route_key, resend_email_id, sender, subject, message_id, received_at,
              triage_queue, triage_disposition, opened_at, user_snoozed_until, user_muted_at)
          values ($1, 'route', $2, 'Bo <bo@example.test>', $2, $3, now(), 'fyi',
            case when $2 = 'trash' then 'trash' else 'inbox' end, case when $2 = 'read' then now() end,
            case when $2 = 'later' then now() + interval '1 day' end, case when $2 = 'muted' then now() end)
          returning id
        ) insert into email_message_labels(user_id, message_id, label_id, source)
          select l.user_id, added.id, l.id, 'user' from added, email_labels l
          where l.user_id = $1 and l.slug = 'project' and $2 <> 'other'`,
        [owner, key, `<${key}@example.test>`],
      );
    }

    for (const view of [{}, { unread: true }, { snoozed: true }, { muted: true }]) {
      const query = normalizeInboxQuery({ ...view, workflows: ["fyi"], category: ["project"], conversations: true, includeOutgoing: true })!;
      const filters = inboxQueryFilters(query);
      const snapshot = query.snoozed || query.muted
        ? await getSpecialMailboxCounts(owner, filters, db)
        : await getInboxCountBundle(owner, inboxCountFilters(query), db);
      const { data, error } = await inboxScopedMessagesQuery(owner, filters, db).select("id");
      expect(error).toBeNull();
      expect(data).toHaveLength(query.snoozed || query.muted ? 1 : query.unread ? 2 : 3);
      expect(inboxMatchingCount(query, snapshot)).toBe(Array.isArray(data) && data.length);
    }
  } finally {
    await database.close();
  }
}, 120_000);
