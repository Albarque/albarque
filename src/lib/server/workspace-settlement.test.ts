import { describe, expect, it, vi } from "vitest";
import { InvalidCalendarRange } from "../calendar-range";
import type { ProposedWorkspaceMutation, WorkspaceAppliedMutationRef } from "../types";
import { canUseRpc } from "./database-rpc";
import { createFakeWorkspaceMirror } from "./workspace-external-mirror";
import { undoWorkspaceMutationAuditEvent } from "./workspace-mutation-store";
import {
  applyWorkspaceMutationsDirectly,
  mirrorReviewedCalendarItems,
  mirrorTasks,
  settleReviewedBatch,
} from "./workspace-settlement";

type Db = NonNullable<Parameters<typeof applyWorkspaceMutationsDirectly>[2]>;

const owner = "00000000-0000-4000-8000-000000000001";
const start = "2026-12-16T16:00:00Z";
const end = "2026-12-16T17:00:00Z";
const earlier = "2026-12-16T12:00:00Z";
const audit = { sourceType: "chat" as const, commandText: "add a session" };

// These batches need no reads, so any table access means a write slipped through.
function fakeDb(options: { rpc?: boolean } = {}) {
  const from = vi.fn(() => {
    throw new Error("Unexpected table access");
  });
  const rpc = vi.fn(async (fn: string, args?: Record<string, unknown>) => {
    void fn;
    void args;
    return { data: [{ audit_event_id: "audit-1" }] as unknown, error: null };
  });
  const db = (options.rpc === false ? { from } : { from, rpc }) as unknown as Db;
  return { db, from, rpc };
}

function createEvent(id: string, endsAt = end): ProposedWorkspaceMutation {
  return { id, kind: "create_calendar_item", calendarItem: { title: "Session", kind: "other", startsAt: start, endsAt } };
}

function moveEnd(id: string, calendarItemId: string, endsAt: string): ProposedWorkspaceMutation {
  return { id, kind: "update_calendar_item", calendarItemId, patch: { endsAt } };
}

function ref(objectType: WorkspaceAppliedMutationRef["objectType"], objectId: string): WorkspaceAppliedMutationRef {
  return { mutationId: objectId, kind: "create_task", operation: "insert", objectType, objectId, table: "t" };
}

describe("settling workspace mutations", () => {
  it("commits an audited batch once, resolving an edit to an event created in the same batch", async () => {
    const { db, from, rpc } = fakeDb();
    await expect(applyWorkspaceMutationsDirectly(owner, [createEvent("create"), moveEnd("move", "mutation:create", "2026-12-16T18:00:00Z")], db, { audit }))
      .resolves.toMatchObject({ undoToken: "audit-1" });

    expect(from).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledTimes(1);
    const [fn, args] = rpc.mock.calls[0];
    expect(fn).toBe("om_apply_workspace_transaction_v2");
    expect(args).toMatchObject({ p_user_id: owner, p_pending_delete_ids: [], p_packet_id: null, p_packet_status: null, p_packet_resolved: false, p_suppress_rule_key: null });
    expect(args).toMatchObject({ p_audit: { sourceType: "chat", commandText: "add a session", mutationIds: ["create", "move"] } });
    const operations = (args as { p_operations: Array<{ operation: string; row?: { id?: string }; targetId?: string }> }).p_operations;
    expect(operations.map(operation => operation.operation)).toEqual(["insert", "update"]);
    expect(operations[1].targetId).toBe(operations[0].row?.id);
  });

  it("rejects an invalid event anywhere in a transaction batch before it commits", async () => {
    const { db, rpc } = fakeDb();
    await expect(applyWorkspaceMutationsDirectly(owner, [createEvent("valid"), createEvent("reversed", earlier)], db, { audit }))
      .rejects.toThrow(InvalidCalendarRange);
    // A partial edit is checked against the event the batch creates, not a stored row.
    await expect(applyWorkspaceMutationsDirectly(owner, [createEvent("create"), moveEnd("move", "pending:create", earlier)], db, { audit }))
      .rejects.toThrow(InvalidCalendarRange);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("checks the whole batch before the row-by-row writer writes anything", async () => {
    const { db, from } = fakeDb();
    await expect(applyWorkspaceMutationsDirectly(owner, [createEvent("valid"), createEvent("reversed", earlier)], db))
      .rejects.toThrow(InvalidCalendarRange);
    expect(from).not.toHaveBeenCalled();
  });

  it("has no row-by-row fallback when the client cannot run a transaction", async () => {
    const { db, from } = fakeDb({ rpc: false });
    expect(canUseRpc(db)).toBe(false);
    await expect(applyWorkspaceMutationsDirectly(owner, [createEvent("valid")], db, { audit })).rejects.toThrow(/transactions/);
    await expect(undoWorkspaceMutationAuditEvent(owner, "event", db)).rejects.toThrow(/transactions/);
    expect(from).not.toHaveBeenCalled();
  });

  it("refuses a follow-up task from an email in a batch", async () => {
    const { db, rpc } = fakeDb();
    const followUp: ProposedWorkspaceMutation = { id: "task", kind: "create_task", task: { title: "Reply", status: "open", sourceEmailMessageId: "email" } };
    await expect(applyWorkspaceMutationsDirectly(owner, [followUp], db, { audit })).rejects.toThrow("ASSISTANT_UNAVAILABLE");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("undoes an audited change through its database function", async () => {
    const { db, rpc } = fakeDb();
    rpc.mockResolvedValueOnce({ data: [{ undone: true }], error: null });
    await expect(undoWorkspaceMutationAuditEvent(owner, "event", db)).resolves.toEqual({ undone: true });
    expect(rpc).toHaveBeenCalledWith("om_undo_workspace_mutation_audit_event", { p_user_id: owner, p_audit_event_id: "event" });
  });
});

describe("settling a reviewed batch", () => {
  const review = {
    sources: [{ proposalBatchId: "packet" }],
    pendingDeleteIds: ["create"],
    audit: { sourceType: "review" as const, sourceId: "packet", commandText: "Approve Proposal" },
  };

  it("commits a versioned review only against the suggestions it was shown", async () => {
    const { db, rpc } = fakeDb();
    await settleReviewedBatch(owner, [createEvent("create")], db, {
      ...review, reviewVersion: { packetId: "packet", updatedAt: "2026-12-16T00:00:00Z" },
      proposalIds: ["packet", "packet"], packet: { id: "packet", status: "approved", resolved: true },
    });
    const [fn, args] = rpc.mock.calls[0];
    expect(fn).toBe("om_apply_contextual_review_transaction_v2");
    expect(args).toMatchObject({
      p_expected_packet_id: "packet", p_expected_updated_at: "2026-12-16T00:00:00Z",
      // A new event carries only the fields the function compares.
      p_expected_mutations: [createEvent("create")],
      p_pending_delete_ids: ["create"], p_proposal_ids: ["packet"], p_packet_status: "approved", p_packet_resolved: true,
    });
    expect(args).not.toHaveProperty("p_packet_id");
  });

  it("settles whole proposals together, or moves one packet's status", async () => {
    const { db, rpc } = fakeDb();
    await settleReviewedBatch(owner, [createEvent("create")], db, { ...review, proposalIds: ["packet", "dependency"] });
    await settleReviewedBatch(owner, [createEvent("create")], db, { ...review, packet: { id: "packet", status: "partially_approved", resolved: false } });
    expect(rpc.mock.calls.map(([fn]) => fn)).toEqual(["om_apply_canonical_proposal_transaction_v2", "om_apply_workspace_transaction_v2"]);
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_proposal_ids: ["packet", "dependency"], p_pending_delete_ids: ["create"] });
    expect(rpc.mock.calls[1][1]).toMatchObject({ p_packet_id: "packet", p_packet_status: "partially_approved", p_packet_resolved: false, p_suppress_rule_key: null });
    // Each new row is linked to the review it came from.
    const operations = (rpc.mock.calls[1][1] as { p_operations: Array<{ table: string; row?: Record<string, unknown> }> }).p_operations;
    expect(operations.find(operation => operation.table === "workspace_object_source_refs")?.row).toMatchObject({ proposal_batch_id: "packet", relation: "origin" });
  });

  it("refuses to approve a new person from the queue", async () => {
    const { db, rpc } = fakeDb();
    const person: ProposedWorkspaceMutation = { id: "create", kind: "create_contact", contact: { label: "Ana", kind: "client", status: "active", notes: "" } };
    await expect(settleReviewedBatch(owner, [person], db, review)).rejects.toThrow("Add this person manually in Relationships.");
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("mirroring a reviewed approval", () => {
  it("adds events only while the connector allows suggestions on the calendar", async () => {
    const refs = [ref("calendar_item", "event-1"), ref("task", "task-1"), ref("calendar_item", "event-2")];
    const disconnected = createFakeWorkspaceMirror({ connected: false });
    await expect(mirrorReviewedCalendarItems(owner, refs, disconnected.mirror)).resolves.toEqual([
      { calendarItemId: "event-1", status: "not_connected" }, { calendarItemId: "event-2", status: "not_connected" },
    ]);
    const disabled = createFakeWorkspaceMirror({ proposalEventSyncEnabled: false });
    await expect(mirrorReviewedCalendarItems(owner, refs, disabled.mirror)).resolves.toEqual([
      { calendarItemId: "event-1", status: "disabled" }, { calendarItemId: "event-2", status: "disabled" },
    ]);
    expect([...disconnected.calls, ...disabled.calls]).toEqual([]);

    const allowed = createFakeWorkspaceMirror({ fail: ["event-2"] });
    await expect(mirrorReviewedCalendarItems(owner, refs, allowed.mirror)).resolves.toEqual([
      { calendarItemId: "event-1", status: "synced" },
      { calendarItemId: "event-2", status: "failed", error: "Mirror failed for event-2" },
    ]);
    expect(allowed.calls).toEqual([{ method: "syncCalendarItem", id: "event-1" }, { method: "syncCalendarItem", id: "event-2" }]);
  });

  it("reports a connector it cannot read as a failure for every event, and nothing without events", async () => {
    const { mirror, calls } = createFakeWorkspaceMirror();
    mirror.calendarConnector = async () => { throw new Error("connector unreadable"); };
    await expect(mirrorReviewedCalendarItems(owner, [ref("calendar_item", "event-1")], mirror))
      .resolves.toEqual([{ calendarItemId: "event-1", status: "failed", error: "connector unreadable" }]);
    const connector = vi.spyOn(mirror, "calendarConnector");
    await expect(mirrorReviewedCalendarItems(owner, [ref("task", "task-1")], mirror)).resolves.toEqual([]);
    expect(connector).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it("mirrors each task and reports a failure as that task's outcome", async () => {
    const { mirror, calls } = createFakeWorkspaceMirror({ fail: ["task-2"] });
    await expect(mirrorTasks(owner, [ref("task", "task-1"), ref("calendar_item", "event-1"), ref("task", "task-2")], mirror)).resolves.toEqual([
      { taskId: "task-1", googleTask: { status: "synced" }, calendar: { status: "cleared" } },
      { taskId: "task-2", status: "failed", error: "Mirror failed for task-2" },
    ]);
    expect(calls).toEqual([{ method: "syncTask", id: "task-1" }, { method: "syncTask", id: "task-2" }]);
  });
});
