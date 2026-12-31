import { describe, expect, it, vi } from "vitest";
import { normalizeInboxQuery, type InboxQuery } from "@/lib/inbox-query";
import { createMemoryTransport, memoryInboxMessage, type MemoryTransportRequest } from "@/lib/product-transport/memory";
import type { InboxMessageListItem } from "@/lib/types";
import { inboxCacheKey } from "../inbox-cache";
import { InboxProjectionStore, isCurrentInboxResponse, type InboxCommandHost, type InboxProjectionClock } from "./inbox-projection-store";
/**
 * The projection store's interface, driven through the in-memory transport: what a mounted Inbox
 * shows, which responses it accepts, and how its commands show a change at once and put it back.
 */

const inbox = normalizeInboxQuery({ workflows: ["suggestions", "important", "waiting", "fyi"] })!;
const done = normalizeInboxQuery({ workflows: ["done"] })!;
const ids = (messages: Array<{ id: string }>) => messages.map(message => message.id);
/** Lets the macrotask queue run, so every unheld request and its follow-ups finish. */
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

/** Holds chosen requests until the test releases or fails them; the rest are answered at once. */
function requestGate() {
  const held = new Map<string, Array<Promise<void>>>();
  return {
    beforeRequest: (request: MemoryTransportRequest) => held.get(request.operation)?.shift(),
    hold(operation: string) {
      let release!: () => void;
      let fail!: (error: Error) => void;
      const promise = new Promise<void>((resolve, reject) => { release = resolve; fail = reject; });
      held.set(operation, [...(held.get(operation) ?? []), promise]);
      return { release, fail };
    },
  };
}

let owners = 0;
function setup(options: { query?: InboxQuery } = {}) {
  // The Inbox caches are per owner and live for the module, so each test gets its own owner.
  const userId = `owner-${++owners}`;
  const gate = requestGate();
  const transport = createMemoryTransport({
    beforeRequest: gate.beforeRequest,
    messages: [
      memoryInboxMessage({ id: "a", subject: "Contract", isUnread: true, receivedAt: "2026-01-03T00:00:00.000Z" }),
      memoryInboxMessage({ id: "b", subject: "Newsletter", triage: { queue: "fyi" }, receivedAt: "2026-01-02T00:00:00.000Z" }),
      memoryInboxMessage({ id: "c", subject: "Old thread", triage: { disposition: "archived" }, receivedAt: "2026-01-01T00:00:00.000Z" }),
    ],
  });
  const store = new InboxProjectionStore({
    userId, transport, initialQuery: options.query ?? inbox, fallbackMessages: [], mailSetupReady: true, isHidden: () => false,
  });
  const restoreSelection = vi.fn();
  const host: InboxCommandHost = {
    view: { statuses: ["suggestions", "important", "waiting", "fyi"], snoozed: false, muted: false },
    captureSelection: () => restoreSelection,
    messagesLeftView: vi.fn(),
    messageDroppedInPlace: vi.fn(),
    captureLayout: () => undefined,
    reconcileOutsidePages: () => undefined,
    refreshCategoryCounts: () => undefined,
    adjustCategoryUnread: () => undefined,
    confirmDestructive: () => true,
    clearSelection: () => undefined,
    notify: vi.fn(),
  };
  store.setHost(host);
  store.setGates({ active: true, readerOpen: false, preferencesReady: true });
  const detach = store.attach();
  const page = () => store.getSnapshot().page;
  const message = (id: string) => page().messages.find(item => item.id === id) as InboxMessageListItem;
  return { store, transport, gate, host, restoreSelection, detach, page, message };
}

describe("isCurrentInboxResponse", () => {
  const clock: InboxProjectionClock = { alive: true, generation: 2, activeQueryKey: "inbox", readRevision: 3, cacheEpoch: 1 };

  it("accepts a response that matches every field it names, and checks no other", () => {
    expect(isCurrentInboxResponse({ readRevision: 3 }, clock)).toBe(true);
    expect(isCurrentInboxResponse({ readRevision: 3, generation: 2, queryKey: "inbox", cacheEpoch: 1 }, clock)).toBe(true);
  });

  it("rejects a response once anything it knew has moved on", () => {
    const aborted = new AbortController();
    aborted.abort();
    expect(isCurrentInboxResponse({ readRevision: 3 }, { ...clock, alive: false })).toBe(false);
    expect(isCurrentInboxResponse({ readRevision: 3, signal: aborted.signal }, clock)).toBe(false);
    expect(isCurrentInboxResponse({ readRevision: 3, superseded: true }, clock)).toBe(false);
    expect(isCurrentInboxResponse({ readRevision: 2 }, clock)).toBe(false);
    expect(isCurrentInboxResponse({ readRevision: 3, generation: 1 }, clock)).toBe(false);
    expect(isCurrentInboxResponse({ readRevision: 3, queryKey: "done" }, clock)).toBe(false);
    expect(isCurrentInboxResponse({ readRevision: 3, cacheEpoch: 0 }, clock)).toBe(false);
  });
});

describe("InboxProjectionStore", () => {
  it("limits query-wide read changes to the unread filter", async () => {
    const query = { ...inbox, unread: true };
    const { store, page, detach } = setup({ query });
    await store.load();
    await settle();
    const options = { selection: { mode: "query" as const, excludedIds: new Set<string>() }, selectedCount: 1 };
    await store.runBulkAction("mark_unread", options);
    expect(page().unreadCounts).toMatchObject({ important: 1, fyi: 0 });
    await store.runBulkAction("mark_read", options);
    expect(page().unreadCounts).toMatchObject({ important: 0, fyi: 0 });
    detach();
  });

  it("does not mark the rest of a cached Inbox when selecting all in a search", async () => {
    const { store, transport, detach } = setup();
    await store.load();
    await settle();
    const search = { ...inbox, q: "Newsletter" };
    store.setActiveQuery(search);
    await store.load();
    await settle();
    await store.runBulkAction("mark_unread", {
      selection: { mode: "query", excludedIds: new Set() }, selectedCount: 1,
    });
    expect(transport.mailbox.get("b")?.isUnread).toBe(true);
    expect(store.pages.getPage(inboxCacheKey(inbox))).toBeUndefined();
    detach();
  });

  it("loads the active query's rows, then its exact counts", async () => {
    const { store, page, detach } = setup();
    await store.load();
    expect(ids(page().messages)).toEqual(["a", "b"]);
    expect(store.getSnapshot()).toMatchObject({ firstLoadComplete: true, hasRemoteData: true, loading: false, error: null });
    await settle();
    expect(page()).toMatchObject({ countsExact: true, counts: { important: 1, fyi: 1, done: 1 }, unreadCounts: { important: 1 } });
    detach();
  });

  it("shows only matching rows before a filter request returns and restores the full page immediately on clear", async () => {
    const { store, gate, detach } = setup();
    await store.load();
    await settle();
    const query: InboxQuery = { ...inbox, workflows: ["important"], unread: true };
    const rows = gate.hold("queryEmailMessages");
    store.setActiveQuery(query);
    expect(store.view(query).page?.messages.map(message => message.id)).toEqual(["a"]);
    const loading = store.load();
    expect(store.view(query).page).toMatchObject({ countsExact: false });
    store.pages.applyMarkerCommand(store.view(query).page!.messages[0], "flag");
    expect(store.view(query).page?.messages[0].isFlagged).toBe(true);
    expect(store.pages.getPage(inboxCacheKey(query))).toBeUndefined();
    store.setActiveQuery(inbox);
    expect(ids(store.view(inbox).page!.messages)).toEqual(["a", "b"]);
    const clearing = store.load();
    rows.release();
    await Promise.all([loading, clearing]);
    expect(ids(store.getSnapshot().page.messages)).toEqual(["a", "b"]);
    detach();
  });

  it("previews applied categories without carrying over the previous cursor, counts or other scopes", async () => {
    const base = { ...inbox, conversations: true, category: ["!hidden"] };
    const { store, gate, transport, detach } = setup({ query: base });
    const label = {
      kind: "custom", slug: "work", id: "work-id", name: "Work", assignmentState: "applied", status: "active",
      applicationMode: "manual", createdBy: "user", description: "", routingInstructions: "", counterexamples: "",
      isHidden: false, isPinned: false, showInUnfilteredInbox: true,
    } as const;
    const work = memoryInboxMessage({ id: "work", triage: { labels: [label] } });
    const suggestion = memoryInboxMessage({ id: "other", triage: { labels: [{ ...label, assignmentState: "suggested" }] } });
    store.acceptStartupPage(base, { key: inboxCacheKey(base), payload: { messages: [work, suggestion], nextCursor: "previous" } });
    await store.load();
    await settle();
    const older = memoryInboxMessage({ id: "older", triage: { labels: [label] } });
    const read = transport.mailMessages.queryEmailMessages;
    vi.spyOn(transport.mailMessages, "queryEmailMessages").mockImplementationOnce(async (params, init) => {
      await read(params, init);
      return { ok: true, payload: { messages: [work, older] } };
    });
    const query = { ...base, category: ["work", "!hidden"] };
    const rows = gate.hold("queryEmailMessages");
    store.setActiveQuery(query);
    const loading = store.load();
    const preview = store.view(query);
    expect(preview.page?.messages.map(item => item.id)).toEqual(["work"]);
    expect(preview.page?.nextCursor).toBeUndefined();
    expect(preview.ready).toBe(false);
    expect(store.getSnapshot().pageKey).toBe(inboxCacheKey(base));
    expect(preview.counts).toBeNull();
    expect(preview.page?.countsExact).toBe(false);
    expect(store.view({ ...query, category: ["!different"] }).page).toBeNull();
    expect(store.view({ ...query, accountId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa" }).page).toBeNull();
    expect(store.view({ ...query, q: "missing" }).page).toBeNull();
    expect(store.view({ ...query, snoozed: true }).page).toBeNull();
    expect(store.view({ ...query, muted: true }).page).toBeNull();
    rows.release();
    await loading;
    expect(store.view(query).ready).toBe(true);
    expect(store.getSnapshot().pageKey).toBe(inboxCacheKey(query));
    expect(ids(store.view(query).page!.messages)).toEqual(["work", "older"]);
    store.setActiveQuery(base);
    expect(ids(store.view(base).page!.messages)).toEqual(["work", "other"]);
    expect(store.view(base).page?.nextCursor).toBe("previous");
    detach();
  });

  it("rolls a failed change back without restoring a selection from a different filter", async () => {
    const { store, gate, message, restoreSelection, detach } = setup();
    await store.load();
    const command = gate.hold("runEmailMessageCommand");
    const saving = store.runMessageCommand(message("a"), "flag");
    const query: InboxQuery = { ...inbox, workflows: ["important"] };
    store.setActiveQuery(query);
    command.fail(new Error("save failed"));
    await expect(saving).rejects.toThrow("save failed");
    expect(store.view(query).page?.messages[0].isFlagged).toBeFalsy();
    expect(restoreSelection).not.toHaveBeenCalled();
    detach();
  });

  it("warms a focused filter during an idle read and shares it with the next click", async () => {
    const { store, transport, gate, detach } = setup();
    await store.load();
    const idle = gate.hold("queryEmailMessages");
    const warming = store.prefetch(done);
    const query = { ...inbox, unread: true };
    const focus = gate.hold("queryEmailMessages");
    const focused = store.prefetch(query, "intent");
    const loadingCount = () => transport.mailbox.requests.filter(request => request.operation === "queryEmailMessages").length;
    expect(loadingCount()).toBe(3);
    store.setActiveQuery(query);
    const loading = store.load();
    expect(loadingCount()).toBe(3);
    focus.release();
    await Promise.all([focused, loading]);
    expect(ids(store.view(query).page!.messages)).toEqual(["a"]);
    idle.release();
    await warming;
    detach();
  });

  it("notifies subscribers of each change and stops after unsubscribing", async () => {
    const { store, detach } = setup();
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    await store.load();
    expect(listener).toHaveBeenCalled();
    unsubscribe();
    listener.mockClear();
    store.setLiveUpdateNotice(true);
    expect(listener).not.toHaveBeenCalled();
    detach();
  });

  it("ignores the rows of a query the User has left", async () => {
    const { store, gate, page, detach } = setup();
    const rows = gate.hold("queryEmailMessages");
    const loading = store.load();
    store.setActiveQuery(done);
    rows.release();
    await loading;
    expect(ids(page().messages)).toEqual([]);
    expect(store.getSnapshot()).toMatchObject({ hasRemoteData: false, loading: false });
    detach();
  });

  it("ignores a load cancelled while it ran", async () => {
    const { store, gate, page, detach } = setup();
    const rows = gate.hold("queryEmailMessages");
    const loading = store.load();
    expect(store.getSnapshot().loading).toBe(true);
    store.cancelRequests();
    rows.release();
    await loading;
    expect(ids(page().messages)).toEqual([]);
    expect(store.getSnapshot().loading).toBe(false);
    detach();
  });

  it("drops a prefetched page that comes back after the cache was cleared", async () => {
    const { store, gate, detach } = setup();
    const rows = gate.hold("queryEmailMessages");
    const prefetching = store.prefetch(done);
    store.clearCache();
    rows.release();
    await prefetching;
    expect(store.pages.getPage(inboxCacheKey(done))).toBeUndefined();
    await store.prefetch(done);
    expect(ids(store.pages.getPage(inboxCacheKey(done))!.messages)).toEqual(["c"]);
    detach();
  });

  it("reads again when a refresh is asked for while an older read runs", async () => {
    const { store, gate, transport, page, detach } = setup();
    const rows = gate.hold("queryEmailMessages");
    const first = store.load({ background: true });
    // New mail arrives while the first read is out; that read may not answer for it.
    transport.mailbox.put(memoryInboxMessage({ id: "d", subject: "New", receivedAt: "2026-01-04T00:00:00.000Z" }));
    await store.load({ background: true });
    rows.release();
    await first;
    await settle();
    expect(ids(page().messages)).toEqual(["d", "a", "b"]);
    expect(transport.mailbox.requests.filter(request => request.operation === "queryEmailMessages")).toHaveLength(2);
    detach();
  });

  it("removes an archived message at once and keeps it out once saved", async () => {
    const { store, transport, host, page, message, detach } = setup();
    await store.load();
    const saved = await store.runMessageCommand(message("a"), "archive");
    expect(saved).toMatchObject({ id: "a", workflowState: "done" });
    expect(host.messagesLeftView).toHaveBeenCalledWith(["a"], expect.any(Array));
    await settle();
    expect(ids(page().messages)).toEqual(["b"]);
    expect(transport.mailbox.get("a")?.workflowState).toBe("done");
    detach();
  });

  it("puts an archived message and the selection back when saving fails", async () => {
    const { store, gate, page, message, restoreSelection, detach } = setup();
    await store.load();
    const save = gate.hold("runEmailMessageCommand");
    const archiving = store.runMessageCommand(message("a"), "archive");
    expect(ids(page().messages)).toEqual(["b"]);
    save.fail(new Error("Saving failed."));
    await expect(archiving).rejects.toThrow("Saving failed.");
    expect(ids(page().messages)).toEqual(["a", "b"]);
    expect(restoreSelection).toHaveBeenCalledOnce();
    detach();
  });

  it("shows a flag at once and takes it off when saving fails", async () => {
    const { store, gate, message, detach } = setup();
    await store.load();
    const save = gate.hold("runEmailMessageCommand");
    const flagging = store.runMessageCommand(message("b"), "flag");
    expect(message("b").isFlagged).toBe(true);
    save.fail(new Error("Saving failed."));
    await expect(flagging).rejects.toThrow("Saving failed.");
    expect(message("b").isFlagged).not.toBe(true);
    detach();
  });

  it("saves one pin for a message at a time", async () => {
    const { store, gate, message, detach } = setup();
    await store.load();
    const save = gate.hold("runEmailMessageCommand");
    const pinning = store.runMessageCommand(message("b"), "pin");
    expect(store.getSnapshot().pendingPins.has("b")).toBe(true);
    expect(message("b").isPinned).toBe(true);
    await expect(store.runMessageCommand(message("b"), "pin")).resolves.toBeUndefined();
    save.release();
    await expect(pinning).resolves.toMatchObject({ id: "b", isPinned: true });
    expect(store.getSnapshot().pendingPins.has("b")).toBe(false);
    detach();
  });

  it("puts a pin back when saving fails", async () => {
    const { store, gate, message, detach } = setup();
    await store.load();
    const save = gate.hold("runEmailMessageCommand");
    const pinning = store.runMessageCommand(message("b"), "pin");
    save.fail(new Error("Saving failed."));
    await expect(pinning).rejects.toThrow("Saving failed.");
    expect(message("b").isPinned).not.toBe(true);
    expect(store.getSnapshot().pendingPins.size).toBe(0);
    detach();
  });

  it("marks a message read at once and unread again when saving fails", async () => {
    const { store, gate, message, detach } = setup();
    await store.load();
    const save = gate.hold("runBulkMessageAction");
    const reading = store.changeReadState(message("a"), false);
    await settle();
    expect(message("a").isUnread).toBe(false);
    save.fail(new Error("Saving failed."));
    await expect(reading).rejects.toThrow("Saving failed.");
    expect(message("a").isUnread).toBe(true);
    detach();
  });

  it("marks an opened message read, and unread again when saving fails", async () => {
    const { store, gate, host, transport, message, detach } = setup();
    await store.load();
    store.openMessage(message("a"));
    expect(message("a").isUnread).toBe(false);
    await settle();
    expect(transport.mailbox.get("a")?.isUnread).toBe(false);

    transport.mailbox.put({ ...transport.mailbox.get("a")!, isUnread: true });
    await store.load();
    const save = gate.hold("markEmailMessageOpened");
    store.openMessage(message("a"));
    expect(message("a").isUnread).toBe(false);
    save.fail(new Error("Saving failed."));
    await settle();
    expect(message("a").isUnread).toBe(true);
    expect(host.notify).toHaveBeenCalledWith(expect.objectContaining({ tone: "error" }));
    detach();
  });

  it("puts a bulk move back when saving fails", async () => {
    const { store, gate, page, detach } = setup();
    await store.load();
    const save = gate.hold("runBulkMessageAction");
    const moving = store.runBulkAction("move_done", { selection: { mode: "ids", ids: new Set(["a", "b"]) }, selectedCount: 2 });
    expect(ids(page().messages)).toEqual([]);
    save.fail(new Error("Saving failed."));
    await expect(moving).rejects.toThrow("Saving failed.");
    expect(ids(page().messages)).toEqual(["a", "b"]);
    expect(store.getSnapshot().bulkActionBusy).toBeNull();
    detach();
  });

  it("reloads from the transport, dropping every cached page", async () => {
    const { store, transport, page, detach } = setup();
    await store.load();
    await store.prefetch(done);
    expect(store.pages.getPage(inboxCacheKey(done))).toBeDefined();
    transport.mailbox.put(memoryInboxMessage({ id: "d", subject: "New", receivedAt: "2026-01-04T00:00:00.000Z" }));
    await store.reload();
    expect(ids(page().messages)).toEqual(["d", "a", "b"]);
    expect(store.pages.getPage(inboxCacheKey(done))).toBeUndefined();
    detach();
  });

  it("stops accepting responses once detached", async () => {
    const { store, gate, page, detach } = setup();
    const rows = gate.hold("queryEmailMessages");
    const loading = store.load();
    detach();
    rows.release();
    await loading;
    expect(ids(page().messages)).toEqual([]);
  });
});
