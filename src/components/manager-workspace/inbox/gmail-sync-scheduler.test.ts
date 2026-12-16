import { describe, expect, it, vi } from "vitest";
import { createMemoryTransport, type MemoryGmail } from "@/lib/product-transport/memory";
import { GMAIL_HEALTH_FRESH_MS, GmailSyncScheduler, inboxPollIntervals } from "./gmail-sync-scheduler";

const start = Date.parse("2026-01-01T00:00:00.000Z");
const at = (ms: number) => new Date(start + ms).toISOString();

function setup(options: { gmail?: Partial<MemoryGmail>; connected?: boolean; visible?: boolean } = {}) {
  let time = start;
  let visible = options.visible ?? true;
  const transport = createMemoryTransport({ gmail: { health: { status: "healthy" }, ...options.gmail } });
  const onHealth = vi.fn();
  const scheduler = new GmailSyncScheduler({
    owner: "owner",
    api: transport.mailGmail,
    connected: options.connected ?? true,
    onHealth,
    now: () => time,
    isVisible: () => visible,
  });
  const count = (operation: string) => transport.mailbox.requests.filter(request => request.operation === operation).length;
  return {
    scheduler, transport, onHealth,
    advance: (ms: number) => { time += ms; },
    hide: () => { visible = false; },
    healthReads: () => count("getGmailSyncHealth"),
    syncs: () => count("requestGmailSync"),
  };
}

describe("GmailSyncScheduler health", () => {
  it("reuses a health read for a minute, and reads again when forced", async () => {
    const { scheduler, advance, healthReads } = setup();
    await scheduler.refreshHealth();
    await scheduler.refreshHealth();
    expect(healthReads()).toBe(1);
    await scheduler.refreshHealth(true);
    expect(healthReads()).toBe(2);
    advance(GMAIL_HEALTH_FRESH_MS - 1);
    await scheduler.refreshHealth();
    expect(healthReads()).toBe(2);
    advance(1);
    await scheduler.refreshHealth();
    expect(healthReads()).toBe(3);
  });

  it("shares one read between callers while it runs", async () => {
    const { scheduler, healthReads } = setup();
    const [first, second] = await Promise.all([scheduler.refreshHealth(true), scheduler.refreshHealth(true)]);
    expect(first).toEqual(second);
    expect(healthReads()).toBe(1);
  });

  it("publishes reads while active, and nothing when there was and is nothing to show", async () => {
    const { scheduler, transport, onHealth } = setup({ gmail: { health: null } });
    await scheduler.refreshHealth(true);
    expect(onHealth).not.toHaveBeenCalled();
    transport.mailbox.gmail.health = { status: "delayed" };
    await scheduler.refreshHealth(true);
    expect(onHealth).toHaveBeenLastCalledWith({ status: "delayed" });
    const deactivate = scheduler.activate();
    deactivate();
    transport.mailbox.gmail.health = { status: "healthy" };
    onHealth.mockClear();
    await scheduler.refreshHealth(true);
    expect(onHealth).not.toHaveBeenCalled();
    expect(scheduler.health).toEqual({ status: "healthy" });
  });

  it("treats a failed read as no health", async () => {
    const transport = createMemoryTransport({ beforeRequest: () => { throw new Error("offline"); } });
    const scheduler = new GmailSyncScheduler({ owner: "owner", api: transport.mailGmail, connected: true });
    await expect(scheduler.refreshHealth(true)).resolves.toBeNull();
  });

  it("reads health when activated", async () => {
    const { scheduler, healthReads } = setup();
    scheduler.activate();
    await Promise.resolve();
    expect(healthReads()).toBe(1);
  });
});

describe("GmailSyncScheduler background sync", () => {
  it("syncs and reports how many messages it imported", async () => {
    const { scheduler, syncs } = setup({ gmail: { sync: { imported: 2 } } });
    await expect(scheduler.syncInBackground()).resolves.toBe(2);
    expect(syncs()).toBe(1);
  });

  it("does nothing for an account not connected with OAuth", async () => {
    const { scheduler, healthReads, syncs } = setup({ connected: false });
    await expect(scheduler.syncInBackground()).resolves.toBe(0);
    expect(healthReads() + syncs()).toBe(0);
  });

  it("runs one sync at a time", async () => {
    const { scheduler, syncs } = setup({ gmail: { sync: { imported: 1 } } });
    const [first, second] = await Promise.all([scheduler.syncInBackground(), scheduler.syncInBackground()]);
    expect([first, second]).toEqual([1, 0]);
    expect(syncs()).toBe(1);
  });

  it("skips while hidden or inactive", async () => {
    const hidden = setup();
    hidden.hide();
    await expect(hidden.scheduler.syncInBackground()).resolves.toBe(0);
    expect(hidden.syncs()).toBe(0);
    const inactive = setup();
    inactive.scheduler.activate()();
    await expect(inactive.scheduler.syncInBackground()).resolves.toBe(0);
    expect(inactive.syncs()).toBe(0);
  });

  it.each(["not_connected", "reauth_required"] as const)("skips when Gmail health is %s", async (status) => {
    const { scheduler, syncs } = setup({ gmail: { health: { status } } });
    await expect(scheduler.syncInBackground()).resolves.toBe(0);
    expect(syncs()).toBe(0);
  });

  it("skips when Gmail prefers push", async () => {
    const { scheduler, syncs } = setup({ gmail: { health: { status: "healthy", preferPush: true } } });
    await scheduler.syncInBackground();
    expect(syncs()).toBe(0);
  });

  it("waits for the retry time health reports", async () => {
    const { scheduler, transport, advance, syncs } = setup({ gmail: { health: { status: "retrying", retryAt: at(90_000) } } });
    await scheduler.syncInBackground();
    expect(syncs()).toBe(0);
    // Health no longer reports a retry, but the earlier one still holds.
    transport.mailbox.gmail.health = { status: "healthy" };
    advance(GMAIL_HEALTH_FRESH_MS);
    await scheduler.syncInBackground();
    expect(syncs()).toBe(0);
    advance(30_000);
    await scheduler.syncInBackground();
    expect(syncs()).toBe(1);
  });

  it("backs off for the delay a sync asks for", async () => {
    const { scheduler, transport, advance, syncs } = setup({ gmail: { sync: { busy: true, retryAfterMs: 20_000 } } });
    await scheduler.syncInBackground();
    transport.mailbox.gmail.sync = { imported: 0 };
    advance(19_999);
    await scheduler.syncInBackground();
    expect(syncs()).toBe(1);
    advance(1);
    await scheduler.syncInBackground();
    expect(syncs()).toBe(2);
  });

  it("waits until the retry time a sync gives, and reads health again at once", async () => {
    const { scheduler, transport, advance, healthReads, syncs } = setup({ gmail: { sync: { retryAt: at(45_000) } } });
    await scheduler.syncInBackground();
    expect(healthReads()).toBe(2);
    transport.mailbox.gmail.sync = { imported: 0 };
    advance(44_999);
    await scheduler.syncInBackground();
    expect(syncs()).toBe(1);
    advance(1);
    await scheduler.syncInBackground();
    expect(syncs()).toBe(2);
  });

  it("reads health again after a failed sync or one with errors", async () => {
    const failed = setup({ gmail: { syncOk: false, sync: { error: "Gmail sync failed." } } });
    await expect(failed.scheduler.syncInBackground()).resolves.toBe(0);
    expect(failed.healthReads()).toBe(2);
    const partial = setup({ gmail: { sync: { imported: 1, errors: 2 } } });
    await expect(partial.scheduler.syncInBackground()).resolves.toBe(1);
    expect(partial.healthReads()).toBe(2);
  });

  it("resolves to nothing imported when the sync request fails", async () => {
    const transport = createMemoryTransport({
      beforeRequest: request => { if (request.operation === "requestGmailSync") throw new Error("offline"); },
    });
    const scheduler = new GmailSyncScheduler({ owner: "owner", api: transport.mailGmail, connected: true, isVisible: () => true });
    await expect(scheduler.syncInBackground()).resolves.toBe(0);
  });
});

describe("inboxPollIntervals", () => {
  it("polls often while Realtime is down or Gmail needs browser-assisted sync", () => {
    expect(inboxPollIntervals({ gmailConnected: true, gmailPrefersPush: undefined, realtimeConnected: true })).toEqual({ pollMs: 15_000, idlePollMs: 15_000 });
    expect(inboxPollIntervals({ gmailConnected: false, gmailPrefersPush: undefined, realtimeConnected: false })).toEqual({ pollMs: 15_000, idlePollMs: 15_000 });
  });

  it("polls rarely when Realtime carries updates", () => {
    expect(inboxPollIntervals({ gmailConnected: true, gmailPrefersPush: true, realtimeConnected: true })).toEqual({ pollMs: 60_000, idlePollMs: 120_000 });
    expect(inboxPollIntervals({ gmailConnected: false, gmailPrefersPush: undefined, realtimeConnected: true })).toEqual({ pollMs: 60_000, idlePollMs: 120_000 });
  });
});
