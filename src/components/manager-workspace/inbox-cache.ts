"use client";
import type { ProductTransport } from "@/lib/product-transport/types";
import type { EmailLabelSummary, EmailLabelWithCounts, InboxMessageListResponse, InboxViewCounts, MailStatus } from "@/lib/types";
import { inboxCountScopeKey as canonicalInboxCountScopeKey, inboxQueryKey, normalizeInboxQuery, serializeInboxQuery, type InboxQuery } from "@/lib/inbox-query";
export type InboxPage = InboxMessageListResponse & {
  counts: InboxViewCounts;
  unreadCounts: InboxViewCounts;
  hasPinned: boolean;
  hasUnpinned: boolean;
  countsExact?: boolean;
};
export type InboxCountSnapshot = {
  counts: InboxViewCounts;
  unreadCounts: InboxViewCounts;
};
export type { InboxQuery } from "@/lib/inbox-query";
const INBOX_CACHE_FRESH_MS = 60_000;
const INBOX_CACHE_RETENTION_MS = 30 * 60_000;
type CachedValue<T> = {
  value: T;
  updatedAt: number;
};
const readGenerations = new Map<string, number>();
/** Fence cache writers started before a read mutation without discarding rows. */
export function fenceInboxReadCaches(userId: string) {
  readGenerations.set(userId, (readGenerations.get(userId) ?? 0) + 1);
  for (const key of pageInflight.keys()) if (key.startsWith(`${userId}|`)) pageInflight.delete(key);
  unreadCountsInflight.delete(userId);
  for (const key of countSnapshotCache.keys()) if (key.startsWith(`${userId}|`)) countSnapshotCache.delete(key);
}
const pageCache = new Map<string, CachedValue<InboxPage>>();
const pageInflight = new Map<string, Promise<InboxPage>>();
const labelsCache = new Map<string, CachedValue<EmailLabelWithCounts[]>>();
const labelsInflight = new Map<string, Promise<EmailLabelWithCounts[]>>();
const labelsGeneration = new Map<string, number>();
const categorySettingsCache = new Map<string, CachedValue<EmailLabelSummary[]>>();
const categorySettingsInflight = new Map<string, Promise<EmailLabelSummary[]>>();
const unreadCountsCache = new Map<string, CachedValue<InboxViewCounts>>();
const unreadCountsInflight = new Map<string, Promise<InboxViewCounts>>();
const countSnapshotCache = new Map<string, CachedValue<InboxCountSnapshot>>();
export function emptyInboxCounts(): InboxViewCounts {
  return {
    suggestions: 0,
    important: 0,
    waiting: 0,
    fyi: 0,
    done: 0,
    spam: 0,
    trash: 0
  };
}
export function defaultInboxQuery(workflows: MailStatus[] = []): InboxQuery {
  return normalizeInboxQuery({
    workflows,
    category: [],
    flag: "all",
    flagged: false,
    unread: false,
    priority: "all",
    q: "",
    sort: "newest"
  })!;
}
export function inboxCacheKey(query: InboxQuery) {
  return inboxQueryKey(normalizeInboxQuery(query)!);
}
export function inboxCountScopeKey(userId: string, query: InboxQuery) {
  return canonicalInboxCountScopeKey(userId, normalizeInboxQuery(query)!);
}
export function getCachedInboxPage(userId: string, query: InboxQuery) {
  return getCached(pageCache, pageCacheKey(userId, query));
}
export function getCachedInboxCountSnapshot(userId: string, query: InboxQuery) {
  return getCached(countSnapshotCache, inboxCountScopeKey(userId, query));
}
export function setCachedInboxCountSnapshot(userId: string, query: InboxQuery, snapshot: InboxCountSnapshot) {
  countSnapshotCache.set(inboxCountScopeKey(userId, query), {
    value: {
      counts: { ...emptyInboxCounts(), ...snapshot.counts },
      unreadCounts: { ...emptyInboxCounts(), ...snapshot.unreadCounts }
    },
    updatedAt: Date.now()
  });
}
export function setCachedInboxPage(userId: string, query: InboxQuery, page: InboxPage) {
  pageCache.set(pageCacheKey(userId, query), {
    value: page,
    updatedAt: Date.now()
  });
}
export function updateCachedInboxPagesForUser(
  userId: string,
  update: (page: InboxPage, queryKey: string) => InboxPage | undefined
) {
  const prefix = `${userId}|`;
  for (const [key, cached] of pageCache) {
    if (!key.startsWith(prefix)) continue;
    const next = update(cached.value, key.slice(prefix.length));
    if (!next) {
      pageCache.delete(key);
      continue;
    }
    if (next !== cached.value) {
      pageCache.set(key, { value: next, updatedAt: Date.now() });
    }
  }
}
export function getCachedInboxLabels(userId: string) {
  return getCached(labelsCache, labelsCacheKey(userId));
}
export function setCachedInboxLabels(userId: string, labels: EmailLabelWithCounts[]) {
  const key = labelsCacheKey(userId);
  labelsGeneration.set(key, (labelsGeneration.get(key) ?? 0) + 1);
  labelsInflight.delete(key);
  categorySettingsCache.delete(key);
  categorySettingsInflight.delete(key);
  labelsCache.set(key, {
    value: labels,
    updatedAt: Date.now()
  });
}
export function clearCachedInboxLabels(userId: string) {
  const key = labelsCacheKey(userId);
  labelsCache.delete(key);
  labelsInflight.delete(key);
  categorySettingsCache.delete(key);
  categorySettingsInflight.delete(key);
  labelsGeneration.set(key, (labelsGeneration.get(key) ?? 0) + 1);
}
export function getCachedInboxUnreadCounts(userId: string) {
  return getCached(unreadCountsCache, userId);
}
export function setCachedInboxUnreadCounts(userId: string, unreadCounts: InboxViewCounts) {
  unreadCountsCache.set(userId, {
    value: { ...emptyInboxCounts(), ...unreadCounts },
    updatedAt: Date.now()
  });
}
export function clearInboxCacheForUser(userId: string) {
  fenceInboxReadCaches(userId);
  const pagePrefix = `${userId}|`;
  for (const key of pageCache.keys()) {
    if (key.startsWith(pagePrefix)) pageCache.delete(key);
  }
  for (const key of pageInflight.keys()) {
    if (key.startsWith(pagePrefix)) pageInflight.delete(key);
  }
  // Invalidate pending responses as well as cached values across user resets.
  clearCachedInboxLabels(userId);
  unreadCountsCache.delete(userId);
  unreadCountsInflight.delete(userId);
  for (const key of countSnapshotCache.keys()) {
    if (key.startsWith(`${userId}|`)) countSnapshotCache.delete(key);
  }
}
/** The product operations the Inbox caches read through. */
export type InboxApis = Pick<ProductTransport, "mailMessages" | "mailLabels" | "mailInbox">;
/** The list and count reads alone, which is all the Inbox projection needs. */
export type InboxReadApis = {
  mailMessages: Pick<ProductTransport["mailMessages"], "queryEmailMessages">;
  mailInbox: Pick<ProductTransport["mailInbox"], "getInboxCountSnapshot" | "getInboxUnreadCounts">;
};
export async function fetchInboxPage(
  apis: Pick<InboxReadApis, "mailMessages">,
  query: InboxQuery,
  options: {
    cursor?: string;
    prefetchUserId?: string;
    fallbackCounts: InboxViewCounts;
    fallbackUnreadCounts: InboxViewCounts;
    fallbackCountsExact?: boolean;
    fallbackMarkerPresence?: Pick<InboxPage, "hasPinned" | "hasUnpinned">;
    includeCounts?: boolean;
    signal?: AbortSignal;
  }
): Promise<InboxPage> {
  const { prefetchUserId, signal } = options;
  if (prefetchUserId && !options.cursor && options.includeCounts === false) {
    const pending = pageInflight.get(pageCacheKey(prefetchUserId, query));
    if (pending) {
      const page = await pending.catch(() => undefined);
      signal?.throwIfAborted();
      if (page) {
        return {
          ...page,
          counts: options.fallbackCounts,
          unreadCounts: options.fallbackUnreadCounts,
          countsExact: options.fallbackCountsExact === true,
        };
      }
      // A failed speculative read should still get a foreground retry.
    }
  }
  const params = serializeInboxQuery(normalizeInboxQuery(query)!, options.includeCounts !== false);
  if (options.cursor) {
    params.set("cursor", options.cursor);
    if (options.includeCounts === false && options.fallbackMarkerPresence) {
      params.set("includeMarkerPresence", "false");
    }
  }
  const init = options.signal ? { signal: options.signal } : undefined;
  const { payload } = await apis.mailMessages.queryEmailMessages(params, init);
  if (!payload.messages || (options.includeCounts !== false && !payload.counts)) {
    throw new Error(payload.error ?? "Could not load Inbox.");
  }
  // A workflow-only switch deliberately requests view data without counts so
  // the stable, exact workflow snapshot does not change merely because that
  // response was generated later. Treat that request contract as authoritative
  // even if a stale or mismatched server still returns count fields.
  const acceptsPayloadCounts = options.includeCounts !== false;
  const payloadHasExactCounts = acceptsPayloadCounts && Boolean(payload.counts && payload.unreadCounts);
  return {
    messages: payload.messages,
    counts: { ...emptyInboxCounts(), ...(acceptsPayloadCounts ? payload.counts : options.fallbackCounts) },
    unreadCounts: { ...emptyInboxCounts(), ...(acceptsPayloadCounts ? payload.unreadCounts : options.fallbackUnreadCounts) },
    hasPinned: payload.hasPinned ?? options.fallbackMarkerPresence?.hasPinned ?? payload.messages.some((message) => message.isPinned === true),
    hasUnpinned: payload.hasUnpinned ?? options.fallbackMarkerPresence?.hasUnpinned ?? payload.messages.some((message) => message.isPinned !== true),
    countsExact: payloadHasExactCounts || (options.includeCounts === false && options.fallbackCountsExact === true),
    nextCursor: payload.nextCursor
  };
}
export async function warmInboxPage(
  apis: Pick<InboxReadApis, "mailMessages">,
  userId: string,
  query: InboxQuery,
  options: {
    fallbackCounts?: InboxViewCounts;
    fallbackUnreadCounts?: InboxViewCounts;
    fallbackCountsExact?: boolean;
    includeCounts?: boolean;
  } = {}
) {
  const key = pageCacheKey(userId, query);
  const cachedEntry = pageCache.get(key);
  const cached = getCached(pageCache, key);
  if (cached && cachedEntry && isFresh(cachedEntry)) return cached;
  const inflight = pageInflight.get(key);
  if (inflight) return inflight;

  const generation = readGenerations.get(userId) ?? 0;
  const promise = fetchInboxPage(apis, query, {
    fallbackCounts: options.fallbackCounts ?? emptyInboxCounts(),
    fallbackUnreadCounts: options.fallbackUnreadCounts ?? emptyInboxCounts(),
    fallbackCountsExact: options.fallbackCountsExact,
    includeCounts: options.includeCounts
  }).then((page) => {
    if ((readGenerations.get(userId) ?? 0) === generation) setCachedInboxPage(userId, query, page);
    return page;
  }).catch((error) => {
    if (cached) return cached;
    throw error;
  }).finally(() => {
    if (pageInflight.get(key) === promise) pageInflight.delete(key);
  });

  pageInflight.set(key, promise);
  return promise;
}
export function loadInboxCategorySettings(apis: InboxApis, userId: string) {
  const cached = labelsCache.get(labelsCacheKey(userId));
  if (cached && isFresh(cached)) return Promise.resolve(cached.value);
  const key = labelsCacheKey(userId);
  const settings = categorySettingsCache.get(key);
  if (settings && isFresh(settings)) return Promise.resolve(settings.value);
  const pending = categorySettingsInflight.get(key);
  if (pending) return pending;
  const request = apis.mailLabels.listInboxCategorySettings().then(labels => {
    if (categorySettingsInflight.get(key) === request) {
      categorySettingsCache.set(key, { value: labels, updatedAt: Date.now() });
    }
    return labels;
  }).finally(() => {
    if (categorySettingsInflight.get(key) === request) categorySettingsInflight.delete(key);
  });
  categorySettingsInflight.set(key, request);
  return request;
}
export async function warmInboxLabels(apis: InboxApis, userId: string) {
  const key = labelsCacheKey(userId);
  const generation = labelsGeneration.get(key) ?? 0;
  const cachedEntry = labelsCache.get(key);
  const cached = getCached(labelsCache, key);
  if (cached && cachedEntry && isFresh(cachedEntry)) return cached;
  const inflight = labelsInflight.get(key);
  if (inflight) return inflight;

  const promise = apis.mailLabels.listEmailLabelCounts()
    .then((labels) => {
      if ((labelsGeneration.get(key) ?? 0) !== generation) {
        return getCached(labelsCache, key) ?? labels;
      }
      labelsCache.set(key, {
        value: labels,
        updatedAt: Date.now()
      });
      return labels;
    })
    .catch((error) => {
      if (cached) return cached;
      throw error;
    })
    .finally(() => {
      if (labelsInflight.get(key) === promise) labelsInflight.delete(key);
    });

  labelsInflight.set(key, promise);
  return promise;
}
export async function refreshInboxUnreadCounts(apis: Pick<InboxReadApis, "mailInbox">, userId: string) {
  const inflight = unreadCountsInflight.get(userId);
  if (inflight) return inflight;

  const generation = readGenerations.get(userId) ?? 0;
  const promise = apis.mailInbox.getInboxUnreadCounts()
    .then((unreadCounts) => {
      if ((readGenerations.get(userId) ?? 0) === generation) setCachedInboxUnreadCounts(userId, unreadCounts);
      return unreadCounts;
    })
    .finally(() => {
      if (unreadCountsInflight.get(userId) === promise) unreadCountsInflight.delete(userId);
    });

  unreadCountsInflight.set(userId, promise);
  return promise;
}
function getCached<T>(cache: Map<string, CachedValue<T>>, key: string) {
  const cached = cache.get(key);
  if (!cached) return undefined;
  if (Date.now() - cached.updatedAt > INBOX_CACHE_RETENTION_MS) {
    cache.delete(key);
    return undefined;
  }
  return cached.value;
}
function isFresh<T>(cached: CachedValue<T>) {
  return Date.now() - cached.updatedAt <= INBOX_CACHE_FRESH_MS;
}
function pageCacheKey(userId: string, query: InboxQuery) {
  return `${userId}|${inboxCacheKey(query)}`;
}
function labelsCacheKey(userId: string) {
  return `${userId}|labels`;
}
