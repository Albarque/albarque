// @vitest-environment node
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LOCAL_USER_ID } from "@/lib/local-user";
import { createLocalSupabaseClient } from "./local-db/client";
import { openLocalDatabase, type LocalDatabase } from "./local-db/database";
import {
  applyWorkspaceMutationAction,
  applyWorkspaceMutationsDirectly,
  undoWorkspaceMutationAuditEvent,
} from "./workspace-mutation-store";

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

describe("settling a manual change", () => {
  it("writes a task row by row and reports it", async () => {
    const result = await applyWorkspaceMutationAction(user, {
      action: "apply",
      mutation: { kind: "create_task", task: { title: "Send the deck", status: "open", deadlineDate: "2026-12-24" } },
    }, db);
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
    const created = await applyWorkspaceMutationAction(user, {
      action: "create_calendar_item",
      calendarItem: { title: "Lunch", kind: "other", startsAt: "2026-12-22T03:00:00Z", endsAt: "2026-12-22T04:00:00Z" },
    }, db);
    const id = created.appliedRefs[0].objectId;
    await expect(applyWorkspaceMutationAction(user, { action: "delete_calendar_item", calendarItemId: id }, db))
      .resolves.toEqual({ appliedRefs: [] });
    expect(await rows("select id from public.workspace_calendar_items where id = $1", [id])).toEqual([]);
    await expect(applyWorkspaceMutationAction(user, { action: "delete_calendar_item", calendarItemId: id }, db))
      .rejects.toThrow("Calendar event not found.");
  });

  it("opens the same daily note under a stable id", async () => {
    const first = await applyWorkspaceMutationAction(user, { action: "open_daily_note", date: "2026-12-21" }, db);
    const again = await applyWorkspaceMutationAction(user, { action: "open_daily_note", date: "2026-12-21" }, db);
    expect(first).toMatchObject({ created: true, note: { id: "b5b7ab7f-b80d-80a7-add3-3f41326431c5", title: "2026-12-21" } });
    expect(again).toMatchObject({ created: false, note: { id: "b5b7ab7f-b80d-80a7-add3-3f41326431c5" } });
  });
});

describe("approving a suggestion", () => {
  it("writes a lone suggestion row by row and removes it from the queue", async () => {
    await database.pg.query(
      `insert into public.pending_workspace_mutations(id, user_id, kind, payload) values ('lone-task', $1, 'create_task', $2::jsonb)`,
      [user, JSON.stringify({ id: "lone-task", kind: "create_task", task: { title: "Reply to Ana", status: "open" } })]);
    const result = await applyWorkspaceMutationAction(user, { action: "approve", mutationId: "lone-task" }, db);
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
    const result = await applyWorkspaceMutationAction(user, { action: "approve", mutationId: "ana-phone" }, db);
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
      { id: "plan", kind: "create_plan", plan: { title: "Launch", kind: "project", status: "active", goalIds: [], summary: "" } },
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
      { id: "folder", kind: "create_folder", path: "Projects/Launch" },
    ], db);
    expect(result.undoToken).toBeUndefined();
    expect(result.appliedRefs).toEqual([expect.objectContaining({ objectType: "folder" })]);
    expect(await rows("select created_by from public.note_folders where user_id = $1 and path = 'Projects/Launch'", [user])).toEqual([{ created_by: "agent" }]);
  });
});
