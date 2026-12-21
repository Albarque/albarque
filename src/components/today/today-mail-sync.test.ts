import { afterEach, describe, expect, it, vi } from "vitest";
import { createHttpTransport } from "@/lib/product-transport/http";
import { createMemoryTransport, memoryInboxMessage } from "@/lib/product-transport/memory";
import { reopenEmailsInInbox, runTodayInboxChange, settleEmailsInInbox } from "./today-mail-sync";

const messages = [
  memoryInboxMessage({ id: "m1", triage: { queue: "to_do" } }),
  memoryInboxMessage({ id: "m2", triage: { queue: "needs_reply" } }),
];
afterEach(() => vi.unstubAllGlobals());

describe("the Today Inbox change", () => {
  it("settles emails in Done and returns them to their queue", async () => {
    const transport = createMemoryTransport({ messages });
    expect(await runTodayInboxChange(transport.mailMessages, { kind: "settle", emailIds: ["m1", "m2"] })).toBe(true);
    expect(transport.mailbox.list().map(message => message.triage.disposition)).toEqual(["archived", "archived"]);
    expect(await runTodayInboxChange(transport.mailMessages, { kind: "reopen", emailIds: ["m1", "m2"], queue: "needs_reply" })).toBe(true);
    expect(transport.mailbox.list().map(message => `${message.triage.disposition}/${message.triage.queue}`)).toEqual(["inbox/needs_reply", "inbox/needs_reply"]);
    expect(await runTodayInboxChange(transport.mailMessages, null)).toBe(true);
  });

  it("reopens to To-do when the queue was not saved", async () => {
    const transport = createMemoryTransport({ messages });
    await reopenEmailsInInbox(transport.mailMessages, ["m2"]);
    expect(transport.mailbox.get("m2")?.triage.queue).toBe("to_do");
  });

  it("never throws: a failed or partial change answers false, and the rest of a reopen still runs", async () => {
    const failing = createMemoryTransport({ messages, beforeRequest: () => { throw new Error("offline"); } });
    expect(await settleEmailsInInbox(failing.mailMessages, ["m1"])).toBe(false);
    const transport = createMemoryTransport({ messages });
    expect(await settleEmailsInInbox(transport.mailMessages, ["m1", "missing"])).toBe(false);
    expect(await reopenEmailsInInbox(transport.mailMessages, ["missing", "m2"], "needs_reply")).toBe(false);
    expect(transport.mailbox.get("m2")?.triage.queue).toBe("needs_reply");
    expect(await settleEmailsInInbox(transport.mailMessages, [])).toBe(true);
    expect(transport.mailbox.requests.filter(request => request.operation === "runBulkMessageAction")).toHaveLength(1);
  });

  it("makes the product's requests through the HTTP transport", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ updatedCount: 0, messages: [] }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetch);
    const { mailMessages } = createHttpTransport("owner-1");
    await runTodayInboxChange(mailMessages, { kind: "settle", emailIds: ["m1", "m2"] });
    await runTodayInboxChange(mailMessages, { kind: "reopen", emailIds: ["m1"], queue: "needs_reply" });
    const controller = new AbortController();
    await mailMessages.listDoneEmailConversations(100, "Could not load closed mail.", { signal: controller.signal });
    const calls = fetch.mock.calls as unknown as Array<[string, RequestInit | undefined]>;
    expect(calls.map(([url, init]) => [url, init?.method, init?.body])).toEqual([
      ["/api/email/messages/bulk", "POST", JSON.stringify({ action: "move_done", messageIds: ["m1", "m2"] })],
      ["/api/email/messages/m1/triage", "PATCH", JSON.stringify({ disposition: "inbox", queue: "needs_reply" })],
      ["/api/email/messages?workflow=done&conversations=true&limit=100", undefined, undefined],
    ]);
    expect(calls[2][1]?.signal).toBe(controller.signal);
  });
});
