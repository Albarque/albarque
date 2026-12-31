import { describe, expect, it } from "vitest";
import { inboxCountScopeKey, normalizeInboxQuery, serializeInboxQuery, type InboxQuery } from "@/lib/inbox-query";
import { createMemoryTransport, memoryInboxMessage, MemoryTransportUnsupportedError, type MemoryTransportRequest } from "./memory";
import type { ProductTransport } from "./types";

function query(input: Partial<InboxQuery> = {}) {
  return normalizeInboxQuery(input)!;
}
const inbox = query({ workflows: ["suggestions", "important", "waiting", "fyi"] });
function mailbox() {
  return createMemoryTransport({
    messages: [
      memoryInboxMessage({ id: "a", subject: "Contract", isUnread: true, receivedAt: "2026-01-03T00:00:00.000Z" }),
      memoryInboxMessage({ id: "b", subject: "Newsletter", triage: { queue: "fyi", priority: "low" }, receivedAt: "2026-01-02T00:00:00.000Z" }),
      memoryInboxMessage({ id: "c", subject: "Old thread", triage: { disposition: "archived" }, receivedAt: "2026-01-01T00:00:00.000Z" }),
    ],
  });
}
const ids = (messages: Array<{ id: string }> = []) => messages.map(message => message.id);

describe("createMemoryTransport", () => {
  it("is a product transport", () => {
    const transport: ProductTransport = createMemoryTransport();
    expect(transport.mailMessages.queryEmailMessages).toBeTypeOf("function");
  });

  it("answers that a Today item has no history, so its window shows no error", async () => {
    const { todayActions } = createMemoryTransport();
    expect(await todayActions.threadHistory({ kind: "email", id: "m1" })).toBeNull();
    expect(await todayActions.relatedThreads(["m1"])).toEqual({ threads: [] });
  });

  it("lists a query's messages newest first, with counts for the query's scope", async () => {
    const { mailMessages } = mailbox();
    const { ok, payload } = await mailMessages.queryEmailMessages(serializeInboxQuery(inbox));
    expect(ok).toBe(true);
    expect(ids(payload.messages)).toEqual(["a", "b"]);
    expect(payload.counts).toMatchObject({ important: 1, fyi: 1, done: 1 });
    expect(payload.unreadCounts).toMatchObject({ important: 1, fyi: 0 });
  });

  it("filters by read state and leaves counts out when asked to", async () => {
    const { mailMessages } = mailbox();
    const { payload } = await mailMessages.queryEmailMessages(serializeInboxQuery(query({ ...inbox, unread: true }), false));
    expect(ids(payload.messages)).toEqual(["a"]);
    expect(payload.counts).toBeUndefined();
  });

  it("pages with a cursor", async () => {
    const { mailMessages } = mailbox();
    const first = serializeInboxQuery(query({ workflows: ["important", "fyi", "done"] }));
    first.set("limit", "2");
    const { payload } = await mailMessages.queryEmailMessages(first);
    expect(ids(payload.messages)).toEqual(["a", "b"]);
    first.set("cursor", payload.nextCursor!);
    const next = await mailMessages.queryEmailMessages(first);
    expect(ids(next.payload.messages)).toEqual(["c"]);
    expect(next.payload.nextCursor).toBeUndefined();
  });

  it("moves a message with the product's status rule", async () => {
    const transport = mailbox();
    const result = await transport.mailMessages.runEmailMessageCommand<{ id: string; workflowState: string }>("a", "archive", undefined);
    expect(result.message).toMatchObject({ id: "a", workflowState: "done" });
    expect(transport.mailbox.get("a")?.triage.disposition).toBe("archived");
    const { payload } = await transport.mailMessages.queryEmailMessages(serializeInboxQuery(inbox));
    expect(ids(payload.messages)).toEqual(["b"]);
  });

  it("applies markers, snoozes and mutes", async () => {
    const transport = mailbox();
    await transport.mailMessages.runEmailMessageCommand("a", "pin", undefined);
    await transport.mailMessages.runEmailMessageCommand("b", "snooze", undefined, undefined, undefined, "2999-01-01T00:00:00.000Z");
    expect(transport.mailbox.get("a")).toMatchObject({ isPinned: true });
    const { payload } = await transport.mailMessages.queryEmailMessages(serializeInboxQuery(inbox));
    expect(ids(payload.messages)).toEqual(["a"]);
    const snoozed = await transport.mailMessages.queryEmailMessages(serializeInboxQuery(query({ snoozed: true })));
    expect(ids(snoozed.payload.messages)).toEqual(["b"]);
    await transport.mailMessages.runEmailMessageCommand("a", "mute", undefined);
    expect(transport.mailbox.get("a")).toMatchObject({ workflowState: "done" });
    expect(transport.mailbox.get("a")?.mutedAt).toBeTruthy();
    const snoozeQuery = query({ snoozed: true });
    const muteQuery = query({ muted: true });
    expect(new Set([inbox, snoozeQuery, muteQuery].map(q => inboxCountScopeKey("u", q))).size).toBe(3);
    expect((await transport.mailInbox.getInboxCountSnapshot(snoozeQuery)).counts).toMatchObject({ fyi: 1, done: 0 });
    expect((await transport.mailInbox.getInboxCountSnapshot(muteQuery)).counts).toMatchObject({ fyi: 0, done: 1 });
  });

  it("runs bulk actions and reports messages it could not update", async () => {
    const transport = mailbox();
    const result = await transport.mailMessages.runBulkMessageAction({ action: "mark_read", messageIds: ["a", "missing"] });
    expect(result).toMatchObject({ updatedCount: 1, updated: ["a"], errors: [{ messageId: "missing" }] });
    expect(transport.mailbox.get("a")).toMatchObject({ isUnread: false });
    await transport.mailMessages.runBulkMessageAction({ action: "move_done", messageIds: ["b"] });
    expect(transport.mailbox.get("b")).toMatchObject({ workflowState: "done" });
  });

  it("runs a bulk action over every message a query selects", async () => {
    const transport = mailbox();
    const body = { action: "mark_read", selection: { mode: "query", query: inbox, excludedMessageIds: [] } };
    const result = await transport.mailMessages.runBulkMessageAction(body);
    expect(result.updated?.sort()).toEqual(["a", "b"]);
  });

  it("marks a message opened and counts unread mail for the navigation badge", async () => {
    const transport = mailbox();
    expect(await transport.mailInbox.getInboxUnreadCounts()).toMatchObject({ important: 1 });
    const { openedAt } = await transport.mailMessages.markEmailMessageOpened("a");
    expect(transport.mailbox.get("a")).toMatchObject({ isUnread: false, openedAt });
    expect(await transport.mailInbox.getInboxUnreadCounts()).toMatchObject({ important: 0 });
    await expect(transport.mailMessages.markEmailMessageOpened("missing")).rejects.toThrow("Could not mark email opened.");
  });

  it("answers count snapshots for a query", async () => {
    const transport = mailbox();
    const snapshot = await transport.mailInbox.getInboxCountSnapshot(inbox);
    expect(snapshot.counts).toMatchObject({ important: 1, fyi: 1, done: 1 });
  });

  it("answers Gmail sync health and sync requests from its state", async () => {
    const transport = createMemoryTransport({ gmail: { health: { status: "retrying", retryAt: "2026-01-01T00:01:00.000Z" } } });
    expect(await transport.mailGmail.getGmailSyncHealth()).toMatchObject({ status: "retrying" });
    transport.mailbox.gmail.sync = { imported: 3 };
    expect(await transport.mailGmail.requestGmailSync()).toEqual({ ok: true, payload: { imported: 3 } });
  });

  it("lets a test hold, fail and inspect requests", async () => {
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const seen: MemoryTransportRequest[] = [];
    const transport = createMemoryTransport({
      messages: [memoryInboxMessage({ id: "a" })],
      beforeRequest: request => {
        seen.push(request);
        if (request.operation === "runBulkMessageAction") throw new Error("Saving failed.");
        if (request.operation === "queryEmailMessages") return held;
      },
    });
    let answered = false;
    const pending = transport.mailMessages.queryEmailMessages(serializeInboxQuery(inbox)).then(result => { answered = true; return result; });
    await Promise.resolve();
    expect(answered).toBe(false);
    release();
    expect(ids((await pending).payload.messages)).toEqual(["a"]);
    await expect(transport.mailMessages.runBulkMessageAction({ action: "mark_read", messageIds: ["a"] })).rejects.toThrow("Saving failed.");
    expect(seen.map(request => request.operation)).toEqual(["queryEmailMessages", "runBulkMessageAction"]);
    expect(transport.mailbox.requests).toHaveLength(2);
  });

  it("rejects an aborted read with an abort error", async () => {
    const controller = new AbortController();
    controller.abort();
    const transport = createMemoryTransport();
    await expect(transport.mailInbox.getInboxCountSnapshot(inbox, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
  });

  it("rejects operations outside the mailbox, naming them", async () => {
    const transport = createMemoryTransport();
    await expect(transport.mailLabels.listEmailLabelCounts()).rejects.toBeInstanceOf(MemoryTransportUnsupportedError);
    await expect(transport.app.updatesPreferences.read()).rejects.toThrow("app.updatesPreferences.read");
    await expect(transport.email.message("a", { request: "x", missingMessage: "y" })).rejects.toThrow("email.message");
    // Optional capabilities read as absent rather than failing later.
    expect(transport.email.alwaysShowSenderImages).toBeUndefined();
  });

  it("answers an area from overrides", async () => {
    const updates = { unread: async () => ({ unread: 4 }) } as Partial<ProductTransport["updates"]> as ProductTransport["updates"];
    const transport = createMemoryTransport({ overrides: { updates } });
    expect(await transport.updates.unread()).toEqual({ unread: 4 });
  });
});
