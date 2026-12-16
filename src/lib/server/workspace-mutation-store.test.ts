import { describe, expect, it, vi } from "vitest";
import { InvalidCalendarRange } from "../calendar-range";
import type { ProposedWorkspaceMutation } from "../types";
import { canUseRpc } from "./database-rpc";
import {
  applyWorkspaceMutationBatchTransaction,
  applyWorkspaceMutationsDirectly,
  undoWorkspaceMutationAuditEvent,
} from "./workspace-mutation-store";

type Db = NonNullable<Parameters<typeof applyWorkspaceMutationBatchTransaction>[2]>;

const owner = "00000000-0000-4000-8000-000000000001";
const start = "2026-12-16T16:00:00Z";
const end = "2026-12-16T17:00:00Z";
const earlier = "2026-12-16T12:00:00Z";

// These batches need no reads, so any table access means a write slipped through.
function fakeDb(options: { rpc?: boolean } = {}) {
  const from = vi.fn(() => {
    throw new Error("Unexpected table access");
  });
  const rpc = vi.fn(async (fn: string, args?: Record<string, unknown>) => {
    void fn;
    void args;
    return { data: [] as unknown, error: null };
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

describe("settling workspace mutations", () => {
  it("commits a valid batch once, resolving an edit to an event created in the same batch", async () => {
    const { db, from, rpc } = fakeDb();
    await applyWorkspaceMutationBatchTransaction(owner, [createEvent("create"), moveEnd("move", "mutation:create", "2026-12-16T18:00:00Z")], db);

    expect(from).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledTimes(1);
    const [fn, args] = rpc.mock.calls[0];
    expect(fn).toBe("om_apply_workspace_transaction_v2");
    const operations = (args as { p_operations: Array<{ operation: string; row?: { id?: string }; targetId?: string }> }).p_operations;
    expect(operations.map(operation => operation.operation)).toEqual(["insert", "update"]);
    expect(operations[1].targetId).toBe(operations[0].row?.id);
  });

  it("rejects an invalid event anywhere in a transaction batch before it commits", async () => {
    const { db, rpc } = fakeDb();
    await expect(applyWorkspaceMutationBatchTransaction(owner, [createEvent("valid"), createEvent("reversed", earlier)], db))
      .rejects.toThrow(InvalidCalendarRange);
    // A partial edit is checked against the event the batch creates, not a stored row.
    await expect(applyWorkspaceMutationBatchTransaction(owner, [createEvent("create"), moveEnd("move", "pending:create", earlier)], db))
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
    await expect(applyWorkspaceMutationBatchTransaction(owner, [createEvent("valid")], db)).rejects.toThrow(/transactions/);
    await expect(undoWorkspaceMutationAuditEvent(owner, "event", db)).rejects.toThrow(/transactions/);
    expect(from).not.toHaveBeenCalled();
  });

  it("undoes an audited change through its database function", async () => {
    const { db, rpc } = fakeDb();
    rpc.mockResolvedValueOnce({ data: [{ undone: true }], error: null });
    await expect(undoWorkspaceMutationAuditEvent(owner, "event", db)).resolves.toEqual({ undone: true });
    expect(rpc).toHaveBeenCalledWith("om_undo_workspace_mutation_audit_event", { p_user_id: owner, p_audit_event_id: "event" });
  });
});
