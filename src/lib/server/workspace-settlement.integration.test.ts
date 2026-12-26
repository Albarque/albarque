// @vitest-environment node
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LOCAL_USER_ID } from "@/lib/local-user";
import { createLocalSupabaseClient } from "./local-db/client";
import { openLocalDatabase, type LocalDatabase } from "./local-db/database";
import type { WorkspaceMutationAction } from "@/lib/workspace-mutations";
import { createFakeWorkspaceMirror, type WorkspaceExternalMirror } from "./workspace-external-mirror";
import { undoWorkspaceMutationAuditEvent } from "./workspace-mutation-store";
import {
  applyWorkspaceMutationsDirectly,
  clearEmailFollowUpTask,
  emailFollowUpTaskId,
  saveEmailFollowUpTask,
  settleWorkspaceAction,
  type SettlementProvenance,
} from "./workspace-settlement";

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

/** Settles one action and returns what it wrote, as the store's callers saw it. */
async function settle(action: WorkspaceMutationAction, mirror: WorkspaceExternalMirror = createFakeWorkspaceMirror().mirror,
  provenance: SettlementProvenance = "manual", calendarInviteId?: string) {
  return settleWorkspaceAction(user, action, { provenance, db, mirror, calendarInviteId });
}
async function applyWorkspaceMutationAction(action: WorkspaceMutationAction) {
  return (await settle(action)).result;
}

describe("settling a manual change", () => {
  it("writes a task row by row and reports it", async () => {
    const result = await applyWorkspaceMutationAction({
      action: "apply",
      mutation: { kind: "create_task", task: { title: "Send the deck", status: "open", deadlineDate: "2026-12-24" } },
    });
    expect(result.appliedRefs).toHaveLength(1);
    const [ref] = result.appliedRefs;
    expect(ref).toMatchObject({ kind: "create_task", operation: "insert", objectType: "task", table: "workspace_tasks", sourceRelation: "origin" });
    const [task] = await rows<Record<string, unknown>>("select * from public.workspace_tasks where id = $1", [ref.objectId]);
    expect(task).toMatchObject({
      user_id: user, title: "Send the deck", status: "open", priority: "medium", owner: "user",
      category_key: "work", blocked_reason: "", source_email_message_id: null, google_task_id: null,
    });
    expect(String(task.deadline_date)).toContain("2026");
  });

  it("deletes a calendar event that was never mirrored without asking Google", async () => {
    const created = await applyWorkspaceMutationAction({
      action: "create_calendar_item",
      calendarItem: { title: "Lunch", kind: "other", startsAt: "2026-12-22T03:00:00Z", endsAt: "2026-12-22T04:00:00Z" },
    });
    const id = created.appliedRefs[0].objectId;
    await expect(applyWorkspaceMutationAction({ action: "delete_calendar_item", calendarItemId: id }))
      .resolves.toEqual({ appliedRefs: [] });
    expect(await rows("select id from public.workspace_calendar_items where id = $1", [id])).toEqual([]);
    await expect(applyWorkspaceMutationAction({ action: "delete_calendar_item", calendarItemId: id }))
      .rejects.toThrow("Calendar event not found.");
  });

  it("opens the same daily note under a stable id", async () => {
    const first = await applyWorkspaceMutationAction({ action: "open_daily_note", date: "2026-12-21" });
    const again = await applyWorkspaceMutationAction({ action: "open_daily_note", date: "2026-12-21" });
    expect(first).toMatchObject({ created: true, note: { id: "b5b7ab7f-b80d-80a7-add3-3f41326431c5", title: "2026-12-21" } });
    expect(again).toMatchObject({ created: false, note: { id: "b5b7ab7f-b80d-80a7-add3-3f41326431c5" } });
    for (const opened of [first, again]) {
      expect(opened.note).toMatchObject({ createdBy: "user", createdAt: expect.any(String) });
    }
  });
});

describe("approving a suggestion", () => {
  it("writes a lone suggestion row by row and removes it from the queue", async () => {
    await database.pg.query(
      `insert into public.pending_workspace_mutations(id, user_id, kind, payload) values ('lone-task', $1, 'create_task', $2::jsonb)`,
      [user, JSON.stringify({ id: "lone-task", kind: "create_task", task: { title: "Reply to Ana", status: "open" } })]);
    const result = await applyWorkspaceMutationAction({ action: "approve", mutationId: "lone-task" });
    expect(result.appliedRefs).toEqual([expect.objectContaining({ mutationId: "lone-task", objectType: "task" })]);
    expect(await rows("select id from public.pending_workspace_mutations where id = 'lone-task'")).toEqual([]);
    const [task] = await rows<{ title: string; owner: string }>("select title, owner from public.workspace_tasks where id = $1", [result.appliedRefs[0].objectId]);
    expect(task).toEqual({ title: "Reply to Ana", owner: "user" });
    expect(await rows("select id from public.workspace_mutation_audit_events where $1 = any(mutation_ids)", ["lone-task"])).toEqual([]);
  });

  it("settles a Relationship change from a review batch in one audited transaction", async () => {
    const [contact] = await rows<{ id: string }>(
      `insert into public.workspace_contacts(user_id, label, kind, status, notes) values ($1, 'Ana', 'client', 'active', '') returning id`, [user]);
    const [batch] = await rows<{ id: string }>(
      `insert into public.workspace_proposal_batches(user_id, source_type, title, dedupe_key) values ($1, 'manual', 'Ana', 'ana') returning id`, [user]);
    await database.pg.query("update public.workspace_proposal_batches set suggestion_admission_required = false where id = $1", [batch.id]);
    const payload = { id: "ana-phone", kind: "update_contact", contactId: contact.id, patch: { phone: "+81 3 0000 0000" } };
    await database.pg.query(
      `insert into public.pending_workspace_mutations(id, user_id, kind, payload, proposal_batch_id) values ('ana-phone', $1, 'update_contact', $2::jsonb, $3)`,
      [user, JSON.stringify(payload), batch.id]);
    const result = await applyWorkspaceMutationAction({ action: "approve", mutationId: "ana-phone" });
    expect(result).toEqual({ appliedRefs: [expect.objectContaining({ mutationId: "ana-phone", objectId: contact.id, operation: "update" })] });
    expect(await rows("select phone from public.workspace_contacts where id = $1", [contact.id])).toEqual([{ phone: "+81 3 0000 0000" }]);
    expect(await rows("select status from public.workspace_proposal_batches where id = $1", [batch.id])).toEqual([{ status: "approved" }]);
    expect(await rows("select source_type, source_id from public.workspace_mutation_audit_events where 'ana-phone' = any(mutation_ids)"))
      .toEqual([{ source_type: "review", source_id: batch.id }]);
    expect(await rows("select id from public.pending_workspace_mutations where id = 'ana-phone'")).toEqual([]);
  });
});

describe("applying a batch directly", () => {
  it("commits an audited batch that Undo can revert", async () => {
    const result = await applyWorkspaceMutationsDirectly(user, [
      { id: "plan", kind: "create_plan", plan: { title: "Launch", kind: "launch_plan", status: "active", goalIds: [], summary: "" } },
      { id: "step", kind: "create_task", task: { title: "Draft", status: "open", projectId: "mutation:plan" } },
    ], db, { audit: { sourceType: "chat", commandText: "create a launch plan" } });
    expect(result.undoToken).toEqual(expect.any(String));
    const [plan, task] = result.appliedRefs;
    expect(await rows("select project_id from public.workspace_tasks where id = $1", [task.objectId])).toEqual([{ project_id: plan.objectId }]);
    await expect(undoWorkspaceMutationAuditEvent(user, result.undoToken!, db)).resolves.toEqual({ undone: true });
    expect(await rows("select id from public.workspace_plans where id = $1", [plan.objectId])).toEqual([]);
  });

  it("writes an unaudited batch row by row without an Undo token", async () => {
    const result = await applyWorkspaceMutationsDirectly(user, [
      { id: "folder", kind: "create_folder", path: "Projects/Launch", role: "", routingGuidance: "" },
    ], db);
    expect(result.undoToken).toBeUndefined();
    expect(result.appliedRefs).toEqual([expect.objectContaining({ objectType: "folder" })]);
    expect(await rows("select created_by from public.note_folders where user_id = $1 and path = 'Projects/Launch'", [user])).toEqual([{ created_by: "agent" }]);
  });
});

describe("mirroring a settled change", () => {
  const event = { title: "Review", kind: "other" as const, startsAt: "2026-12-23T01:00:00Z", endsAt: "2026-12-23T02:00:00Z" };

  it("mirrors a manual change's events and tasks, reporting each failure as that item's outcome", async () => {
    const { mirror, calls } = createFakeWorkspaceMirror();
    const created = await settle({ action: "create_calendar_item", calendarItem: event }, mirror);
    const eventId = created.result.appliedRefs[0].objectId;
    expect(created.calendarSync).toEqual([{ calendarItemId: eventId, status: "synced" }]);
    expect(created.taskSync).toEqual([]);

    const task = await settle({ action: "create_task", task: { title: "Prepare", status: "open" } }, mirror);
    const taskId = task.result.appliedRefs[0].objectId;
    expect(task.taskSync).toEqual([{ taskId, googleTask: { status: "synced" }, calendar: { status: "cleared" } }]);
    expect(calls).toEqual([{ method: "syncCalendarItem", id: eventId }, { method: "syncTask", id: taskId }]);

    const failing = createFakeWorkspaceMirror({ fail: [eventId] });
    const moved = await settle({ action: "update_calendar_item", calendarItemId: eventId, patch: { title: "Moved review" } }, failing.mirror);
    expect(moved.calendarSync).toEqual([{ calendarItemId: eventId, status: "failed", error: `Mirror failed for ${eventId}` }]);
    // The change stands when the mirror fails.
    expect(await rows("select title from public.workspace_calendar_items where id = $1", [eventId])).toEqual([{ title: "Moved review" }]);
  });

  it("mirrors an approved suggestion's event only while the connector allows it", async () => {
    await database.pg.query(
      `insert into public.pending_workspace_mutations(id, user_id, kind, payload) values ('lone-event', $1, 'create_calendar_item', $2::jsonb)`,
      [user, JSON.stringify({ id: "lone-event", kind: "create_calendar_item", calendarItem: event })]);
    const { mirror, calls } = createFakeWorkspaceMirror({ proposalEventSyncEnabled: false });
    const approved = await settle({ action: "approve", mutationId: "lone-event" }, mirror);
    expect(approved.calendarSync).toEqual([{ calendarItemId: approved.result.appliedRefs[0].objectId, status: "disabled" }]);
    expect(approved.taskSync).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("follows an invitation reply, reporting a failed mirror as that event's outcome like a manual change", async () => {
    const [message] = await rows<{ id: string }>(
      `insert into public.email_messages(user_id, route_key, resend_email_id, sender, subject, message_id, received_at)
       values ($1, 'route', 'invite-mail', 'Bo <bo@example.com>', 'Review', '<invite@example.com>', now()) returning id`, [user]);
    const [invite] = await rows<{ id: string }>(
      `insert into public.email_calendar_invites(user_id, message_id, ical_uid, method, starts_at) values ($1, $2, 'uid-1', 'REQUEST', now()) returning id`,
      [user, message.id]);
    const first = createFakeWorkspaceMirror();
    const created = await settle({ action: "apply", mutation: { kind: "create_calendar_item", calendarItem: { ...event, icalUid: "uid-1" } } }, first.mirror, "invite_reply", invite.id);
    const eventId = created.result.appliedRefs[0].objectId;
    expect(await rows("select calendar_invite_id, ical_uid from public.workspace_calendar_items where id = $1", [eventId]))
      .toEqual([{ calendar_invite_id: invite.id, ical_uid: "uid-1" }]);
    expect(created).toMatchObject({ calendarSync: [{ calendarItemId: eventId, status: "synced" }], taskSync: [] });
    expect(first.calls).toEqual([{ method: "syncCalendarItem", id: eventId }]);

    const failing = createFakeWorkspaceMirror({ fail: [eventId] });
    const updated = await settle({ action: "apply", mutation: { kind: "update_calendar_item", calendarItemId: eventId, patch: { notes: "Tentative" } } }, failing.mirror, "invite_reply");
    expect(updated.calendarSync).toEqual([{ calendarItemId: eventId, status: "failed", error: `Mirror failed for ${eventId}` }]);
    // The change stands when the mirror fails.
    expect(await rows("select notes from public.workspace_calendar_items where id = $1", [eventId])).toEqual([{ notes: "Tentative" }]);
  });

  it("deletes a mirrored event from Google before removing it, and keeps it when Google cannot be reached", async () => {
    const created = await settle({ action: "create_calendar_item", calendarItem: event });
    const id = created.result.appliedRefs[0].objectId;
    await database.pg.query("update public.workspace_calendar_items set external_event_id = 'google-1' where id = $1", [id]);

    const disconnected = createFakeWorkspaceMirror({ connected: false });
    await expect(settle({ action: "delete_calendar_item", calendarItemId: id }, disconnected.mirror))
      .rejects.toThrow("Reconnect Google Calendar before deleting this synced event.");
    const failing = createFakeWorkspaceMirror({ fail: [id] });
    await expect(settle({ action: "delete_calendar_item", calendarItemId: id }, failing.mirror)).rejects.toThrow(`Mirror failed for ${id}`);
    expect(await rows("select id from public.workspace_calendar_items where id = $1", [id])).toEqual([{ id }]);

    const { mirror, calls } = createFakeWorkspaceMirror();
    await expect(settle({ action: "delete_calendar_item", calendarItemId: id }, mirror))
      .resolves.toEqual({ result: { appliedRefs: [] }, calendarSync: [], taskSync: [] });
    expect(calls).toEqual([{ method: "deleteCalendarItem", id }]);
    expect(await rows("select id from public.workspace_calendar_items where id = $1", [id])).toEqual([]);
  });
});

describe("an email's follow-up task", () => {
  const messageId = "00000000-0000-4000-8000-0000000000aa";
  const audits = (taskId: string) => rows<{ command_text: string; source_type: string; source_id: string; refs: unknown; undo: unknown }>(
    `select command_text, source_type, source_id, applied_refs as refs, undo_payload->'operations' as undo
       from public.workspace_mutation_audit_events where applied_refs::text like $1 order by created_at, id`, [`%${taskId}%`]);

  it("saves, moves, clears and reopens one task per owner and email, auditing and mirroring each change", async () => {
    await database.pg.query(
      `insert into public.email_messages(id, user_id, route_key, resend_email_id, sender, subject, message_id, received_at)
       values ($1, $2, 'route', 'follow-up-mail', 'Ana <ana@example.com>', 'Quote', '<quote@example.com>', now())`, [messageId, user]);
    // The id the route has always used, so existing follow-ups keep matching.
    expect(emailFollowUpTaskId(user, messageId.toUpperCase())).toBe("4def146d-6019-8546-a74e-2b90ce3276ac");
    const taskId = "4def146d-6019-8546-a74e-2b90ce3276ac";
    const { mirror, calls } = createFakeWorkspaceMirror();
    const synced = [{ taskId, googleTask: { status: "synced" }, calendar: { status: "cleared" } }];

    const saved = await saveEmailFollowUpTask(user, messageId, { title: "Chase the quote", deadlineDate: "2026-12-24" }, db, mirror);
    expect(saved.task).toMatchObject({ id: taskId, title: "Chase the quote", deadline_date: "2026-12-24", source_email_message_id: messageId });
    // Undo would delete only the local row and leave the Google copy, so a follow-up returns no Undo token.
    expect(saved).not.toHaveProperty("undoToken");
    expect(saved.taskSync).toEqual(synced);
    // Moving the date updates the same task.
    const moved = await saveEmailFollowUpTask(user, messageId, { title: "Chase again", deadlineDate: "2026-12-28" }, db, mirror);
    expect(moved).toEqual({ task: expect.objectContaining({ id: taskId }), taskSync: synced });

    await expect(clearEmailFollowUpTask(user, messageId, db, mirror)).resolves.toEqual({ taskId, taskSync: synced });
    expect(await rows("select status, deadline_date, dismissed_at is not null as dismissed from public.workspace_tasks where id = $1", [taskId]))
      .toEqual([{ status: "dismissed", deadline_date: null, dismissed: true }]);
    // Clearing again changes nothing, so it records nothing, but it mirrors again so a failed copy can be retried.
    await expect(clearEmailFollowUpTask(user, messageId, db, mirror)).resolves.toEqual({ taskId, taskSync: synced });

    const reopened = await saveEmailFollowUpTask(user, messageId, { title: "Chase once more", deadlineDate: "2027-01-05" }, db, mirror);
    expect(reopened).not.toHaveProperty("undoToken");
    expect(await rows<Record<string, unknown>>(
      "select title, owner, status, priority, category_key, completed_at, dismissed_at, google_task_id, calendar_item_id from public.workspace_tasks where id = $1", [taskId]))
      .toEqual([{ title: "Chase once more", owner: "user", status: "open", priority: "medium", category_key: "work", completed_at: null, dismissed_at: null, google_task_id: null, calendar_item_id: null }]);
    expect(calls).toEqual(Array.from({ length: 5 }, () => ({ method: "syncTask", id: taskId })));

    const ref = (kind: string, operation: string) => [expect.objectContaining({ kind, operation, objectType: "task", objectId: taskId, table: "workspace_tasks" })];
    expect(await audits(taskId)).toEqual([
      { command_text: "Set email follow-up", source_type: "manual", source_id: messageId, refs: ref("create_task", "insert"), undo: [{ type: "delete", table: "workspace_tasks", objectType: "task", objectId: taskId }] },
      { command_text: "Set email follow-up", source_type: "manual", source_id: messageId, refs: ref("update_task", "update"), undo: [] },
      { command_text: "Clear email follow-up", source_type: "manual", source_id: messageId, refs: ref("update_task", "update"), undo: [] },
      { command_text: "Set email follow-up", source_type: "manual", source_id: messageId, refs: ref("update_task", "update"), undo: [] },
    ]);
  });

  it("retries a follow-up's Google cleanup when clearing it again after a failed copy", async () => {
    const otherMessage = "00000000-0000-4000-8000-0000000000ac";
    await database.pg.query(
      `insert into public.email_messages(id, user_id, route_key, resend_email_id, sender, subject, message_id, received_at)
       values ($1, $2, 'route', 'follow-up-mail-3', 'Cy <cy@example.com>', 'Contract', '<contract@example.com>', now())`, [otherMessage, user]);
    const taskId = emailFollowUpTaskId(user, otherMessage);
    const working = createFakeWorkspaceMirror();
    await saveEmailFollowUpTask(user, otherMessage, { title: "Sign the contract", deadlineDate: "2026-12-31" }, db, working.mirror);
    const failing = createFakeWorkspaceMirror({ fail: [taskId] });
    await expect(clearEmailFollowUpTask(user, otherMessage, db, failing.mirror))
      .resolves.toEqual({ taskId, taskSync: [{ taskId, status: "failed", error: `Mirror failed for ${taskId}` }] });

    await expect(clearEmailFollowUpTask(user, otherMessage, db, working.mirror)).resolves.toEqual({ taskId, taskSync: [expect.objectContaining({ taskId })] });
    expect(working.calls).toEqual([{ method: "syncTask", id: taskId }, { method: "syncTask", id: taskId }]);
    // The retry is not a new change, so only the first clear is recorded.
    expect((await audits(taskId)).map(event => event.command_text)).toEqual(["Set email follow-up", "Clear email follow-up"]);
  });

  it("keeps a new follow-up when Google cannot be reached", async () => {
    const otherMessage = "00000000-0000-4000-8000-0000000000ab";
    await database.pg.query(
      `insert into public.email_messages(id, user_id, route_key, resend_email_id, sender, subject, message_id, received_at)
       values ($1, $2, 'route', 'follow-up-mail-2', 'Bo <bo@example.com>', 'Invoice', '<invoice@example.com>', now())`, [otherMessage, user]);
    const taskId = emailFollowUpTaskId(user, otherMessage);
    const failing = createFakeWorkspaceMirror({ fail: [taskId] });
    const saved = await saveEmailFollowUpTask(user, otherMessage, { title: "Pay the invoice", deadlineDate: "2026-12-30" }, db, failing.mirror);
    expect(saved.taskSync).toEqual([{ taskId, status: "failed", error: `Mirror failed for ${taskId}` }]);
    expect(await rows("select status from public.workspace_tasks where id = $1", [taskId])).toEqual([{ status: "open" }]);
  });
});
