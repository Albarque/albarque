"use client";
type ResourceEntry = {
  value: unknown;
  updatedAt: number;
};
type LoadOptions = {
  signal?: AbortSignal;
  force?: boolean;
  freshMs?: number;
};
const DEFAULT_FRESH_MS = 60_000;
const RETENTION_MS = 30 * 60_000;
const entries = new Map<string, ResourceEntry>();
const inflight = new Map<string, Promise<unknown>>();
const listeners = new Map<string, Set<() => void>>();
function scopedKey(userId: string, resourceKey: string) {
  return `${userId}|${resourceKey}`;
}
function notify(key: string) {
  listeners.get(key)?.forEach((listener) => listener());
}
export function readClientResource<T>(userId: string, resourceKey: string): T | undefined {
  const key = scopedKey(userId, resourceKey);
  const entry = entries.get(key);
  if (!entry) return undefined;
  if (Date.now() - entry.updatedAt > RETENTION_MS) {
    entries.delete(key);
    return undefined;
  }
  return entry.value as T;
}
/** A confirmed mutation invalidates both the value and older in-flight reads. */
export function invalidateClientResource(userId: string, resourceKey: string) {
  const key = scopedKey(userId, resourceKey);
  entries.delete(key);
  inflight.delete(key);
  notify(key);
}
/** Drop one kind of cached resource when an authenticated API mutation has no UI user ID. */
export function invalidateClientResourcesByPrefix(resourcePrefix: string) {
  const keys = new Set([...entries.keys(), ...inflight.keys()]);
  for (const key of keys) {
    if (!key.slice(key.indexOf("|") + 1).startsWith(resourcePrefix)) continue;
    entries.delete(key);
    inflight.delete(key);
    notify(key);
  }
}
export function writeClientResource<T>(userId: string, resourceKey: string, value: T) {
  const key = scopedKey(userId, resourceKey);
  entries.set(key, { value, updatedAt: Date.now() });
  notify(key);
  return value;
}
/** Reconcile a local mutation and fence reads started before it. */
export function updateClientResource<T>(userId: string, resourceKey: string, update: (value: T) => T) {
  const current = readClientResource<T>(userId, resourceKey);
  if (current === undefined) return;
  inflight.delete(scopedKey(userId, resourceKey));
  return writeClientResource(userId, resourceKey, update(current));
}
export function loadClientResource<T>(
  userId: string,
  resourceKey: string,
  loader: (signal: AbortSignal) => Promise<T>,
  options: LoadOptions = {}
): Promise<T> {
  if (options.signal?.aborted) return Promise.reject(options.signal.reason ?? new DOMException("Aborted", "AbortError"));
  const key = scopedKey(userId, resourceKey);
  const entry = entries.get(key);
  const stale = readClientResource<T>(userId, resourceKey);
  const freshMs = options.freshMs ?? DEFAULT_FRESH_MS;
  if (!options.force && entry && stale !== undefined && Date.now() - entry.updatedAt <= freshMs) {
    return Promise.resolve(stale);
  }
  const pending = inflight.get(key) as Promise<T> | undefined;
  if (pending) return observeResource(pending, options.signal);

  const request = loader(AbortSignal.timeout(30_000))
    .then((value) => {
      if (inflight.get(key) === request) writeClientResource(userId, resourceKey, value);
      return readClientResource<T>(userId, resourceKey) ?? value;
    })
    .catch((error) => {
      const current = readClientResource<T>(userId, resourceKey);
      if (current !== undefined) return current;
      if (stale !== undefined) return stale;
      throw error;
    })
    .finally(() => {
      if (inflight.get(key) === request) inflight.delete(key);
    });
  inflight.set(key, request);
  return observeResource(request, options.signal);
}
export function clearClientResourceCacheForUser(userId: string) {
  const prefix = `${userId}|`;
  for (const key of entries.keys()) {
    if (key.startsWith(prefix)) entries.delete(key);
  }
  for (const key of inflight.keys()) {
    if (key.startsWith(prefix)) inflight.delete(key);
  }
  for (const [key, scopedListeners] of listeners) {
    if (!key.startsWith(prefix)) continue;
    scopedListeners.forEach((listener) => listener());
  }
}
/** A subscriber can leave without cancelling another subscriber's transport. */
function observeResource<T>(request: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return request;
  return new Promise<T>((resolve, reject) => {
    const cancel = () => reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    signal.addEventListener("abort", cancel, { once: true });
    request.then(resolve, reject).finally(() => signal.removeEventListener("abort", cancel));
    if (signal.aborted) cancel();
  });
}
