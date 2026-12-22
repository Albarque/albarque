import { afterEach, describe, expect, it, vi } from "vitest";
import { onChange } from "@/lib/change-events";
import { createMemoryTransport, memoryInboxMessage } from "@/lib/product-transport/memory";
import type { InboxMessageListItem, ReviewPacketSummary, WorkspaceTask } from "@/lib/types";
import type { TodayItemTarget } from "./today-feed";
import { createTodayItemCommands, type TodayCommandWords } from "./today-item-commands";
import type { TodayState } from "./today-state";

const day = "2026-12-16";
const now = new Date("2026-12-16T09:00:00.000Z");
const words: TodayCommandWords = {
  markedDone: "Marked as done", undo: "Undo", dismissedFromToday: "Dismissed from Today",
  couldNotUpdateTodo: "Could not update the to-do.", couldNotDismissProposal: "Could not dismiss the proposal.",
};
const invoice = memoryInboxMessage({
  id: "m1", deliveryKey: "d1", subject: "Invoice 4411", deliveryCopies: [{ id: "m2", accountId: "a2", isUnread: false, workflowState: "important" }],
  triage: { queue: "needs_reply", suggestedAction: "Pay invoice 4411" },
});
const copy = memoryInboxMessage({ id: "m2", deliveryKey: "d1", subject: "Invoice 4411", triage: { queue: "needs_reply" } });
const mailRow = (email: InboxMessageListItem | undefined = invoice): TodayItemTarget =>
  ({ card: "mail", key: "email:delivery:d1", title: "Pay invoice 4411", email, pinned: false, chat: false });
const settled = () => new Promise(resolve => setTimeout(resolve, 0));

function harness(input: { proposals?: ReviewPacketSummary[]; decide?: (id: string, body: Record<string, unknown>) => Promise<{ proposal: ReviewPacketSummary }>; saveTaskStatus?: () => Promise<unknown> } = {}) {
  const transport = createMemoryTransport({ messages: [invoice, copy], proposals: input.proposals, now: () => now.getTime() });
  let state: TodayState = { done: {}, dismissed: {}, cards: { mail: { day, ids: ["email:delivery:d1"], unseen: ["email:delivery:d1"] }, work: { day, ids: ["task:t1"], unseen: ["task:t1"] } } };
  const toasts: Array<{ id: string; body: string; durationMs?: number; actions?: Array<{ label: string; onClick: () => void }> }> = [];
  const dismissedToasts: string[] = [];
  let proposals = input.proposals ?? [];
  const decide = vi.fn(input.decide ?? transport.proposals.decide);
  const saveTaskStatus = vi.fn(input.saveTaskStatus ?? (async () => undefined));
  const commands = createTodayItemCommands({
    changeToday: update => { state = update(state); },
    mail: transport.mailMessages,
    decisions: { decide },
    saveTaskStatus,
    proposals,
    setProposals: update => { proposals = update(proposals); },
    ownerId: "owner-1",
    toasts: { toast: toast => { const id = `toast-${toasts.length}`; toasts.push({ id, ...toast }); return id; }, dismiss: id => { dismissedToasts.push(id); } },
    words,
    pending: { tasks: new Set(), proposals: new Set() },
    now: () => now,
  });
  return { commands, transport, toasts, dismissedToasts, decide, saveTaskStatus, state: () => state, proposals: () => proposals };
}
const queueOf = (transport: ReturnType<typeof createMemoryTransport>, id: string) => {
  const message = transport.mailbox.get(id)!;
  return `${message.triage.disposition}/${message.triage.queue}`;
};

afterEach(() => window.localStorage.clear());

describe("Done", () => {
  it("records the item as Done, acknowledges it, settles its emails in Inbox and offers Undo", async () => {
    const { commands, transport, toasts, dismissedToasts, state } = harness();
    commands.done(mailRow());
    expect(JSON.stringify(state().done["email:delivery:d1"])).toBe(
      '{"key":"email:delivery:d1","card":"mail","title":"Pay invoice 4411","emailId":"m1","emailIds":["m1","m2"],"queue":"needs_reply","completedAt":"2026-12-16T09:00:00.000Z"}');
    expect(state().cards.mail?.unseen).toEqual([]);
    await settled();
    expect(transport.mailbox.requests.map(request => [request.operation, request.args])).toEqual([["runBulkMessageAction", [{ action: "move_done", messageIds: ["m1", "m2"] }]]]);
    expect(toasts.map(toast => [toast.body, toast.durationMs, toast.actions?.map(action => action.label)])).toEqual([["Marked as done", undefined, ["Undo"]]]);

    toasts[0].actions![0].onClick();
    expect(state().done).toEqual({});
    expect(dismissedToasts).toEqual(["toast-0"]);
    await settled();
    expect(transport.mailbox.requests.slice(1).map(request => [request.operation, request.args])).toEqual([
      ["reopenEmailInQueue", ["m1", "needs_reply"]], ["reopenEmailInQueue", ["m2", "needs_reply"]],
    ]);
    expect([queueOf(transport, "m1"), queueOf(transport, "m2")]).toEqual(["inbox/needs_reply", "inbox/needs_reply"]);
  });

  it("records a row with no email without an Inbox change", async () => {
    const { commands, transport, state } = harness();
    commands.done({ card: "work", key: "project:p1:", title: "Send the brief", pinned: false, chat: false });
    expect(state().done["project:p1:"]).toEqual({ key: "project:p1:", card: "work", title: "Send the brief", completedAt: now.toISOString() });
    await settled();
    expect(transport.mailbox.requests).toEqual([]);
  });

  it("saves a to-do as done, acknowledges it, and Undo puts back the status it had", async () => {
    const task: WorkspaceTask = { id: "t1", title: "Call the printer", status: "in_progress", updatedAt: "" };
    const { commands, saveTaskStatus, toasts, state } = harness();
    commands.done({ card: "work", key: "task:t1", title: task.title, task, pinned: false, chat: false });
    commands.done({ card: "work", key: "task:t1", title: task.title, task, pinned: false, chat: false });
    await settled();
    expect(saveTaskStatus.mock.calls).toEqual([[task, { status: "done", completedAt: now.toISOString() }]]);
    expect(state().cards.work?.unseen).toEqual([]);
    toasts[0].actions![0].onClick();
    await settled();
    expect(saveTaskStatus.mock.calls[1]).toEqual([task, { status: "in_progress", completedAt: null }]);
    expect(toasts).toHaveLength(1);
  });

  it("says so when a to-do could not be saved, and lets the next press try again", async () => {
    const task: WorkspaceTask = { id: "t1", title: "Call the printer", status: "open", updatedAt: "" };
    const { commands, saveTaskStatus, toasts } = harness({ saveTaskStatus: () => Promise.reject(new Error("offline")) });
    await commands.setTaskCompletion(task, "done");
    await commands.setTaskCompletion(task, "done");
    expect(saveTaskStatus).toHaveBeenCalledTimes(2);
    expect(toasts.map(toast => toast.body)).toEqual(["Could not update the to-do.", "Could not update the to-do."]);
  });
});

describe("Dismiss", () => {
  it("records the item as Dismissed, settles its emails, and Undo restores only that dismissal", async () => {
    const { commands, transport, toasts, state } = harness();
    commands.dismiss(mailRow());
    expect(JSON.stringify(state().dismissed["email:delivery:d1"])).toBe(
      '{"key":"email:delivery:d1","title":"Pay invoice 4411","card":"mail","emailId":"m1","emailIds":["m1","m2"],"queue":"needs_reply","dismissedAt":"2026-12-16T09:00:00.000Z"}');
    await settled();
    expect(queueOf(transport, "m1")).toBe("archived/needs_reply");
    expect(toasts.map(toast => [toast.body, toast.durationMs])).toEqual([["Dismissed from Today", 9000]]);
    toasts[0].actions![0].onClick();
    await settled();
    expect(state().dismissed).toEqual({});
    expect(queueOf(transport, "m1")).toBe("inbox/needs_reply");
  });

  it("restores and reopens from the Done and Dismissed lists without a time", async () => {
    const { commands, state } = harness();
    commands.dismiss(mailRow());
    await commands.restore("email:delivery:d1");
    expect(state().dismissed).toEqual({});
    commands.done(mailRow());
    await commands.reopen("email:delivery:d1");
    expect(state().done).toEqual({});
  });
});

describe("pin", () => {
  it("pins the row, and unpins every alias of its email", () => {
    const { commands, state } = harness();
    commands.togglePin(mailRow());
    expect(state().pinned).toEqual({ "email:delivery:d1": true });
    commands.togglePin({ ...mailRow(), key: "email:m2" });
    expect(state().pinned).toEqual({});
  });
});

describe("dismissing a Proposal", () => {
  const event = (id: string, updatedAt: string): ReviewPacketSummary => ({
    id, title: "Invitation: Design review", summary: "", reason: "", status: "pending", updatedAt,
    mutations: [{ id: `mu-${id}`, kind: "create_calendar_item", calendarItem: { title: "Design review", startsAt: "2026-12-18" } }],
  } as ReviewPacketSummary);
  const other: ReviewPacketSummary = { id: "p-other", title: "Update contact: Ana", summary: "", reason: "", status: "pending", updatedAt: "u", mutations: [{ id: "mu-other", kind: "update_contact" }] } as ReviewPacketSummary;
  const proposalRow = (proposal: ReviewPacketSummary): TodayItemTarget => ({ card: "mail", key: `proposal:${proposal.id}`, title: proposal.title, proposal, pinned: false, chat: false });

  it("rejects it with every Proposal for the same calendar event, drops them and records the outcome", async () => {
    const reviewed: unknown[] = [];
    const stop = onChange("review", () => reviewed.push(true));
    const first = event("p1", "v1"), second = event("p2", "v2");
    const { commands, decide, proposals, toasts, transport } = harness({ proposals: [first, second, other] });
    commands.dismiss(proposalRow(first));
    commands.dismiss(proposalRow(first));
    await settled();
    stop();
    expect(decide.mock.calls).toEqual([
      ["p1", { action: "reject_selected", selectedMutationIds: ["mu-p1"], expectedUpdatedAt: "v1", mutationOnly: true }],
      ["p2", { action: "reject_selected", selectedMutationIds: ["mu-p2"], expectedUpdatedAt: "v2", mutationOnly: true }],
    ]);
    expect(proposals().map(packet => packet.id)).toEqual(["p-other"]);
    expect(transport.proposalStore.list().map(packet => packet.status)).toEqual(["rejected", "rejected", "pending"]);
    expect(JSON.parse(window.localStorage.getItem("albarque:today-state:v1:owner-1")!).dismissed).toEqual({
      "proposal:p1": { key: "proposal:p1", card: "mail", title: "Invitation: Design review", dismissedAt: now.toISOString() },
      "proposal:p2": { key: "proposal:p2", card: "mail", title: "Invitation: Design review", dismissedAt: now.toISOString() },
    });
    expect(reviewed).toHaveLength(1);
    expect(toasts).toEqual([]);
  });

  it("says so when one of the Proposals for the same calendar event could not be rejected", async () => {
    const first = event("p1", "v1"), second = event("p2", "v2");
    const { commands, decide, proposals, toasts } = harness({
      proposals: [first, second, other],
      decide: async id => id === "p2" ? Promise.reject(new Error("This proposal changed.")) : { proposal: { ...first, status: "rejected", updatedAt: "v1b" } },
    });
    await commands.dismissProposal(first);
    expect(decide.mock.calls.map(([id]) => id)).toEqual(["p1", "p2"]);
    expect(proposals().map(packet => packet.id)).toEqual(["p2", "p-other"]);
    expect(toasts.map(toast => toast.body)).toEqual(["Could not dismiss the proposal."]);
  });

  it("keeps a Proposal the server left pending, and says so when it was not rejected", async () => {
    const { commands, proposals, toasts } = harness({
      proposals: [other],
      decide: async () => ({ proposal: { ...other, status: "partially_approved", updatedAt: "u2" } }),
    });
    await commands.dismissProposal(other);
    expect(proposals()).toEqual([{ ...other, status: "partially_approved", updatedAt: "u2" }]);
    expect(toasts).toEqual([]);

    const failing = harness({ proposals: [{ ...other, updatedAt: "changed since" }] });
    await failing.commands.dismissProposal(other);
    await failing.commands.dismissProposal(other);
    expect(failing.decide).toHaveBeenCalledTimes(2);
    expect(failing.toasts.map(toast => toast.body)).toEqual(["Could not dismiss the proposal.", "Could not dismiss the proposal."]);
  });
});
