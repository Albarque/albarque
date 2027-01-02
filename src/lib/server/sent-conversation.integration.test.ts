// @vitest-environment node
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it } from "vitest";
import { conversationMessages, conversationParent, conversationTimeline } from "@/lib/email-conversation";
import { temporalConversationGraph } from "@/lib/email-conversation-graph";
import { LOCAL_USER_ID } from "@/lib/local-user";
import type { EmailThreadItem } from "@/lib/types";
import { loadEmailConversation } from "./email-conversation";
import type { EmailDraftRow, EmailMessageRow } from "./email-service-types";
import { createLocalSupabaseClient } from "./local-db/client";
import { openLocalDatabase } from "./local-db/database";

it("shows the saved outgoing reply once alongside a distinct send and an unsent draft", async () => {
  const database = await openLocalDatabase({ migrationsDir: path.join(process.cwd(), "db/migrations") });
  const db = createLocalSupabaseClient("service_role", async () => database) as unknown as SupabaseClient;
  const owner = LOCAL_USER_ID;
  try {
    const { rows: [account] } = await database.pg.query<{ id: string }>(
      `insert into email_accounts(user_id, provider, transport, email)
       values ($1, 'gmail', 'gmail_api', 'owner@example.test') returning id`, [owner]);
    const { rows: [original, latest] } = await database.pg.query<EmailMessageRow>(
      `insert into email_messages(user_id, account_id, provider, route_key, resend_email_id, sender,
        subject, gmail_thread_id, message_id, in_reply_to, received_at)
       values ($1, $2, 'gmail', 'route', 'first', 'reader@example.test', 'Report', 'first', '<first@test>', null, now()-interval '2 hours'),
              ($1, $2, 'gmail', 'route', 'latest', 'reader@example.test', 'New subject', 'second', '<latest@test>', '<saved@test>', now())
       returning *`, [owner, account.id]);
    const { rows: drafts } = await database.pg.query<EmailDraftRow>(
      `insert into email_drafts(user_id, account_id, provider, message_id, from_email, to_email, subject,
        summary, suggested_reply, state, send_method, sent_message_id, updated_at)
       select $1, $2, 'gmail', $3, 'owner@example.test', 'reader@example.test', 'Re: Report',
        '', 'Same text', (case when n=3 then 'draft' else 'sent' end)::email_draft_state, 'smtp',
        case when n<>3 then 'account:' || $2::uuid::text || ':send-' || n end, now()-interval '1 hour'
       from generate_series(1,3) n returning *`, [owner, account.id, original.id]);
    const [sent, separate, unsent] = drafts;
    const { rows: [saved] } = await database.pg.query<EmailMessageRow>(
      `insert into email_messages(user_id, account_id, provider, route_key, resend_email_id, sender, recipients,
        subject, text_body, gmail_thread_id, message_id, in_reply_to, received_at, direction, outgoing_draft_id)
       select user_id, account_id, provider, 'route', 'account-sent:'||account_id||':'||sent_message_id,
        from_email, array[to_email], subject, suggested_reply, 'first', '<saved@test>', '<first@test>', updated_at, 'outgoing', id
       from email_drafts where id=$1 returning *`, [sent.id]);
    const mapDraft = (row: EmailDraftRow): EmailThreadItem => ({
      id: row.id, kind: row.state === "draft" ? "draft" : "sent", state: row.state,
      fromLabel: row.from_email, fromEmail: row.from_email, toEmails: [row.to_email],
      subject: row.subject, bodyText: row.suggested_reply, occurredAt: row.updated_at,
      messageHeaderId: row.sent_message_id ?? undefined, inReplyTo: original.message_id,
    });
    const load = () => loadEmailConversation(owner, latest, [], db, 0, false, mapDraft);
    // The explicit draft link must work even if the provider key changed.
    await database.pg.query("update email_messages set resend_email_id='changed' where id=$1", [saved.id]);
    const page = await load();
    expect(page.messages.map(m => m.id).sort()).toEqual([original.id, latest.id, saved.id, separate.id, unsent.id].sort());
    // Loading another page can bring back the draft's parent without its saved reply.
    const messages = conversationMessages([...page.messages, { ...mapDraft(sent), source: "stored" }], latest.id);
    const timeline = conversationTimeline(messages, latest.id);
    expect(timeline.earlier.map(m => m.id).sort()).toEqual([original.id, saved.id, separate.id].sort());
    expect(timeline.drafts.map(m => m.id)).toEqual([unsent.id]);
    expect(conversationParent(timeline.anchor!, messages)).toBe(saved.id);
    const graph = temporalConversationGraph(messages, latest.id, latest.id, []);
    expect(graph.entries.map(e => e.id).sort()).toEqual([original.id, latest.id, saved.id, separate.id].sort());

    // Older snapshots have a scoped receipt but no direct draft link.
    await database.pg.query("update email_messages set outgoing_draft_id=null where id=$1", [saved.id]);
    expect((await load()).messages.map(m => m.id)).toContain(sent.id);
    await database.pg.query("update email_messages set resend_email_id=$2 where id=$1",
      [saved.id, `account-sent:${account.id}:${sent.sent_message_id}`]);
    expect((await load()).messages.map(m => m.id)).not.toContain(sent.id);
  } finally {
    await database.close();
  }
}, 120_000);
