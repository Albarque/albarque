"use client";
import type { PendingEmailDraft } from "./types";
export type Mailbox = "drafts" | "sent";
type Loader = (mailbox: Mailbox) => Promise<PendingEmailDraft[]>;
type Snapshot = { items?: PendingEmailDraft[]; loading: boolean; error: string | null };
const empty: Snapshot = { loading: false, error: null };
type Entry = {
  snapshot: Snapshot;
  freshAt: number;
  version: number;
  request?: Promise<void>;
  loader?: Loader;
  listeners: Set<() => void>;
  removed: Map<string, object>;
};
const stores = new Map<string, Record<Mailbox, Entry>>();
const FRESH_MS = 30_000;
function entry(userId: string, mailbox: Mailbox): Entry {
  let store = stores.get(userId);
  if (!store) {
    const create = (): Entry => ({ snapshot: empty, freshAt: 0, version: 0, listeners: new Set(), removed: new Map() });
    store = { drafts: create(), sent: create() };
    stores.set(userId, store);
  }
  return store[mailbox];
}
function publish(target: Entry, patch: Partial<Snapshot>) {
  target.snapshot = { ...target.snapshot, ...patch };
  target.listeners.forEach(listener => listener());
}
function fence(target: Entry) {
  target.version++;
  target.request = undefined;
  target.freshAt = 0;
}
export function readMailbox(userId: string, mailbox: Mailbox) { return entry(userId, mailbox).snapshot; }
export function subscribeMailbox(userId: string, mailbox: Mailbox, listener: () => void) {
  const target = entry(userId, mailbox);
  target.listeners.add(listener);
  return () => { target.listeners.delete(listener); };
}
export function loadMailbox(userId: string, mailbox: Mailbox, loader: Loader, force = false): Promise<void> {
  const target = entry(userId, mailbox);
  target.loader = loader;
  if (!force && target.snapshot.items !== undefined && target.freshAt > 0 && Date.now() - target.freshAt < FRESH_MS) return Promise.resolve();
  if (target.request) return target.request;
  const version = target.version;
  publish(target, { loading: true, error: null });
  const request = Promise.resolve().then(() => loader(mailbox)).then(items => {
    if (target.version !== version || target.request !== request) return;
    // Tombstones survive panel closure and refreshes until sign-out. A delayed
    // replica response must never resurrect a successfully rejected draft.
    target.freshAt = Date.now();
    publish(target, { items: items.filter(item => !target.removed.has(item.id)), error: null });
  }).catch(error => {
    if (target.version === version && target.request === request) publish(target, { error: error instanceof Error ? error.message : "Could not load mail." });
  }).finally(() => {
    if (target.version === version && target.request === request) {
      target.request = undefined;
      publish(target, { loading: false });
    }
  });
  target.request = request;
  return request;
}
/** API mutations do not know the UI user ID. Only invalidate existing scopes;
 * data is always reloaded with the authenticated API and kept in its own scope. */
export function invalidateMailboxCaches() {
  for (const [userId, store] of stores) for (const mailbox of ["drafts", "sent"] as const) {
    const target = store[mailbox];
    fence(target);
    publish(target, { loading: false });
    if (target.listeners.size && target.loader) void loadMailbox(userId, mailbox, target.loader, true);
  }
}
export function clearMailboxCacheForUser(userId: string) {
  const store = stores.get(userId);
  if (!store) return;
  for (const target of Object.values(store)) {
    fence(target);
    target.removed.clear();
    target.loader = undefined;
    target.snapshot = empty;
    target.listeners.forEach(listener => listener());
  }
  // Keep subscribed entry identities stable; no mailbox content survives clear.
  if (Object.values(store).every(target => !target.listeners.size)) stores.delete(userId);
}
export function cacheMailboxDraft(userId: string, item: PendingEmailDraft) {
  for (const mailbox of ["drafts", "sent"] as const) {
    const target = entry(userId, mailbox);
    fence(target);
    const terminal = ["sent", "delivered", "delivery_unknown"].includes(item.state);
    const belongs = mailbox === "sent" ? terminal : !["sent", "delivered", "rejected"].includes(item.state);
    const others = target.snapshot.items?.filter(row => row.id !== item.id);
    // A single saved item is not a complete mailbox. Leave freshness expired.
    if (belongs && !target.removed.has(item.id)) publish(target, { items: [item, ...(others ?? [])], loading: false });
    else if (others) publish(target, { items: others, loading: false });
  }
}
export function removeMailboxDraft(userId: string, item: PendingEmailDraft) {
  const target = entry(userId, "drafts");
  if (target.removed.has(item.id)) return null;
  const token = {};
  const original = target.snapshot.items ?? [];
  const index = original.findIndex(row => row.id === item.id);
  target.removed.set(item.id, token);
  fence(target);
  publish(target, { items: original.filter(row => row.id !== item.id), loading: false, error: null });
  return (error: unknown) => {
    // A sign-out/clear or newer deletion owns the ID now.
    if (target.removed.get(item.id) !== token) return;
    target.removed.delete(item.id);
    fence(target);
    const current = (target.snapshot.items ?? []).filter(row => row.id !== item.id);
    const successor = original.slice(index + 1).find(row => current.some(candidate => candidate.id === row.id));
    const position = successor ? current.findIndex(row => row.id === successor.id) : current.length;
    current.splice(position, 0, item);
    publish(target, { items: current, loading: false, error: error instanceof Error ? error.message : "Could not delete draft." });
  };
}
