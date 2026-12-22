// @vitest-environment node
/** Pins what the follow-up route returns after saving or clearing an email's follow-up task. */
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ saveEmailFollowUpTask: vi.fn(), clearEmailFollowUpTask: vi.fn() }));
vi.mock("@/lib/server/supabase-server", () => ({ requireAuthenticatedUser: async () => ({ id: "owner" }), authApiErrorResponse: () => undefined }));
vi.mock("@/lib/server/supabase-admin", () => ({
  createSupabaseAdmin: () => {
    const query = {
      select: () => query, eq: () => query,
      maybeSingle: async () => ({ data: { id: ID, triage_disposition: null }, error: null }),
    };
    return { from: () => query };
  },
}));
vi.mock("@/lib/server/workspace-settlement", () => ({
  saveEmailFollowUpTask: mocks.saveEmailFollowUpTask,
  clearEmailFollowUpTask: mocks.clearEmailFollowUpTask,
  emailFollowUpTaskId: () => "task-1",
}));

import { DELETE, POST } from "./route";

const ID = "00000000-0000-4000-8000-000000000001";
const saved = { id: "task-1", title: "Reply to Ana", deadline_date: "2026-12-24", source_email_message_id: ID, updated_at: "2026-12-22T00:00:00.000Z" };
const task = { id: "task-1", title: "Reply to Ana", status: "open", owner: "user", deadlineDate: "2026-12-24", sourceEmailMessageId: ID, updatedAt: "2026-12-22T00:00:00.000Z" };
async function call(handler: typeof POST, method: string, body: unknown) {
  const response = await handler(new Request(`http://local/api/email/messages/${ID}/follow-up-task`, {
    method, body: JSON.stringify(body), headers: { "content-type": "application/json" },
  }) as never, { params: Promise.resolve({ id: ID }) });
  return { status: response.status, body: await response.json() };
}
const save = () => call(POST, "POST", { title: "Reply to Ana", deadlineDate: "2026-12-24", expectedOwnerId: "owner" });

afterEach(() => { vi.clearAllMocks(); });

describe("/api/email/messages/[id]/follow-up-task", () => {
  it("returns a new follow-up's Undo token and its mirror outcomes, a failed copy included", async () => {
    const taskSync = [{ taskId: "task-1", status: "failed", error: "Google is unavailable" }];
    mocks.saveEmailFollowUpTask.mockResolvedValue({ task: saved, undoToken: "audit-1", taskSync });
    expect(await save()).toEqual({ status: 200, body: { task, undoToken: "audit-1", taskSync } });
    expect(mocks.saveEmailFollowUpTask).toHaveBeenCalledWith("owner", ID, { title: "Reply to Ana", deadlineDate: "2026-12-24" }, expect.anything());
  });

  it("leaves the Undo token out when the save updated an existing follow-up", async () => {
    mocks.saveEmailFollowUpTask.mockResolvedValue({ task: saved, undoToken: undefined, taskSync: [] });
    expect(await save()).toEqual({ status: 200, body: { task, taskSync: [] } });
  });

  it("returns the cleared task's id and mirror outcomes", async () => {
    const taskSync = [{ taskId: "task-1", googleTask: { id: "g-1" } }];
    mocks.clearEmailFollowUpTask.mockResolvedValue({ taskId: "task-1", taskSync });
    expect(await call(DELETE, "DELETE", { expectedOwnerId: "owner" })).toEqual({ status: 200, body: { taskId: "task-1", taskSync } });
    expect(mocks.clearEmailFollowUpTask).toHaveBeenCalledWith("owner", ID);
  });

  it("refuses a save for another account without saving", async () => {
    expect((await call(POST, "POST", { title: "Reply to Ana", deadlineDate: "2026-12-24", expectedOwnerId: "other" })).status).toBe(409);
    expect(mocks.saveEmailFollowUpTask).not.toHaveBeenCalled();
  });
});
