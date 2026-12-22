// @vitest-environment node
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { LOCAL_USER_ID } from "@/lib/local-user";
import { createLocalSupabaseClient } from "./local-db/client";
import { openLocalDatabase, type LocalDatabase } from "./local-db/database";
import { applySentCalendarReply, type CalendarReplyInvite } from "./calendar-invite-reply";
import { createFakeWorkspaceMirror } from "./workspace-external-mirror";

const user = LOCAL_USER_ID;
let database: LocalDatabase;
let db: SupabaseClient;

async function rows<T>(sql: string, params: unknown[] = []) {
  return (await database.pg.query<T>(sql, params)).rows;
}

beforeAll(async () => {
  database = await openLocalDatabase({ migrationsDir: path.join(process.cwd(), "db/migrations") });
  db = createLocalSupabaseClient("service_role", async () => database) as unknown as SupabaseClient;
}, 120_000);

afterAll(async () => { await database?.close(); });

/** An invitation the person has just answered, as the send path hands it over. */
async function sentReply(key: string, partstat: "ACCEPTED" | "TENTATIVE" | "DECLINED") {
  const [message] = await rows<{ id: string }>(
    `insert into public.email_messages(user_id, route_key, resend_email_id, sender, subject, message_id, received_at)
     values ($1, 'route', $2, 'Bo <bo@example.com>', 'Review', $3, now()) returning id`, [user, key, `<${key}@example.com>`]);
  const [invite] = await rows<CalendarReplyInvite>(
    `insert into public.email_calendar_invites(user_id, message_id, ical_uid, method, summary, starts_at, ends_at)
     values ($1, $2, $3, 'REQUEST', 'Review', '2026-12-23T01:00:00Z', '2026-12-23T02:00:00Z') returning *`, [user, message.id, `uid-${key}`]);
  return { draftId: "00000000-0000-4000-8000-0000000000d1", invite, partstat, icalEvent: { method: "REPLY" as const, filename: "invite.ics", content: "" } };
}
type SentReply = Parameters<typeof applySentCalendarReply>[1];

describe("following a sent invitation reply", () => {
  it("returns each event's mirror outcome, reporting a failed mirror as that event's outcome", async () => {
    const reply = await sentReply("accept", "ACCEPTED") as unknown as SentReply;
    const first = createFakeWorkspaceMirror();
    const accepted = await applySentCalendarReply(user, reply, db as never, { mirror: first.mirror });
    const [item] = await rows<{ id: string }>("select id from public.workspace_calendar_items where calendar_invite_id = $1", [reply.invite.id]);
    expect(accepted).toEqual({ calendarSync: [{ calendarItemId: item.id, status: "synced" }] });
    expect(first.calls).toEqual([{ method: "syncCalendarItem", id: item.id }]);

    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const failing = createFakeWorkspaceMirror({ fail: [item.id] });
      const maybe = await applySentCalendarReply(user, { ...reply, partstat: "TENTATIVE" } as SentReply, db as never, { mirror: failing.mirror });
      expect(maybe).toEqual({ calendarSync: [{ calendarItemId: item.id, status: "failed", error: `Mirror failed for ${item.id}` }] });
      // The reply was sent, so the Albarque event still follows it.
      expect(await rows("select notes from public.workspace_calendar_items where id = $1", [item.id]))
        .toEqual([{ notes: "Tentative: you answered Maybe to this invitation." }]);
    } finally {
      errors.mockRestore();
    }
  });

  it("reports no outcomes when the reply removes the event or cannot follow the invitation", async () => {
    const reply = await sentReply("decline", "ACCEPTED") as unknown as SentReply;
    const { mirror, calls } = createFakeWorkspaceMirror();
    await applySentCalendarReply(user, reply, db as never, { mirror });
    await expect(applySentCalendarReply(user, { ...reply, partstat: "DECLINED" } as SentReply, db as never, { mirror }))
      .resolves.toEqual({ calendarSync: [] });
    expect(await rows("select id from public.workspace_calendar_items where calendar_invite_id = $1", [reply.invite.id])).toEqual([]);
    expect(calls.map(call => call.method)).toEqual(["syncCalendarItem"]);

    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      // A newer revision arrived during delivery, so the reply settles nothing.
      await expect(applySentCalendarReply(user, { ...reply, invite: { ...reply.invite, sequence: reply.invite.sequence + 1 } }, db as never, { mirror }))
        .resolves.toEqual({ calendarSync: [] });
    } finally {
      errors.mockRestore();
    }
  });
});
