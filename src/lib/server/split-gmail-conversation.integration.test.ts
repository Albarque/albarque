// @vitest-environment node
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it } from "vitest";
import { conversationMessages, conversationParent } from "@/lib/email-conversation";
import { temporalConversationGraph } from "@/lib/email-conversation-graph";
import { LOCAL_USER_ID } from "@/lib/local-user";
import { loadEmailConversation } from "./email-conversation";
import type { EmailMessageRow } from "./email-service-types";
import { createLocalSupabaseClient } from "./local-db/client";
import { openLocalDatabase } from "./local-db/database";

it("reunites saved Gmail replies across subject changes in either direction before paging", async () => {
  const database = await openLocalDatabase({ migrationsDir: path.join(process.cwd(), "db/migrations") });
  const db = createLocalSupabaseClient("service_role", async () => database) as unknown as SupabaseClient;
  const owner = LOCAL_USER_ID;
  try {
    const { rows: accounts } = await database.pg.query<{ id: string }>(
      `insert into email_accounts(user_id, provider, transport, email)
       values ($1, 'gmail', 'gmail_api', 'one@example.test'), ($1, 'gmail', 'gmail_api', 'two@example.test')
       returning id`, [owner],
    );
    // Four Gmail threads. One boundary has only References, another only In-Reply-To.
    // Reply metadata for message 5 is missing, but its Gmail thread still supplies the next link.
    const { rows } = await database.pg.query<EmailMessageRow>(
      `insert into email_messages(user_id, account_id, provider, route_key, resend_email_id, sender,
          subject, gmail_thread_id, message_id, in_reply_to, references_header, received_at)
       select $1, $2, 'gmail', 'route', 'mail-' || n, 'Alex <alex@example.test>',
          'Subject ' || (n / 4), 'thread-' || (n / 4), '<' || n || '@example.test>',
          case when n not in (0, 4, 5) then (n-1) || '@example.test' end,
          case when n in (4, 12) then array['<' || (n-1) || '@example.test>'] else '{}'::text[] end,
          now() - (200-n) * interval '1 hour'
       from generate_series(0, 12) n returning *`, [owner, accounts[0].id],
    );
    await database.pg.query(
      `insert into email_messages(user_id, account_id, provider, route_key, resend_email_id, sender,
          subject, gmail_thread_id, message_id, in_reply_to, received_at)
       select $1, case when n = 0 then $3::uuid else $2::uuid end, 'gmail', 'route', 'other-' || n,
          'Alex <alex@example.test>', 'Subject 3', 'other-' || n, 'other-' || n || '@example.test',
          case when n = 0 then '<12@example.test>' end, now()
       from generate_series(0, 105) n`, [owner, accounts[0].id, accounts[1].id],
    );
    const first = rows.find(m => m.message_id === "<0@example.test>")!;
    const last = rows.find(m => m.message_id === "<12@example.test>")!;
    for (const source of [last, first]) {
      const page = await loadEmailConversation(owner, source, [], db);
      const messages = conversationMessages(page.messages, source.id);
      const graph = temporalConversationGraph(messages, source.id, source.id, []);
      expect(graph.entries.map(entry => entry.id)).toEqual(rows.map(m => m.id));
      expect(messages.filter(m => !m.relatedTopic).map(m => m.id))
        .toEqual(rows.filter(m => m.gmail_thread_id === source.gmail_thread_id).map(m => m.id));
      expect(conversationParent(messages.at(-1)!, messages)).toBe(messages.at(-2)!.id);
      expect(page.truncated).toBe(false);
    }

    await database.pg.query(
      `insert into email_messages(user_id, account_id, provider, route_key, resend_email_id, sender,
          subject, gmail_thread_id, message_id, in_reply_to, received_at)
       select $1, $2, 'gmail', 'route', 'reply-' || n, 'Alex <alex@example.test>',
          'Another subject', 'later', '<reply-' || n || '@example.test>', '<12@example.test>', now()
       from generate_series(1, 40) n`, [owner, accounts[0].id],
    );
    const head = await loadEmailConversation(owner, first, [], db);
    expect(head.nextOffset).toBe(50);
    const tail = await loadEmailConversation(owner, first, [], db, head.nextOffset);
    expect(tail.nextOffset).toBeUndefined();
    expect(new Set([...head.messages, ...tail.messages].map(m => m.id)).size).toBe(53);
  } finally {
    await database.close();
  }
}, 120_000);
