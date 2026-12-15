import { serializeInboxQuery, type InboxQuery } from "@/lib/inbox-query";
import type { InboxViewCounts } from "@/lib/types";
import { ApiError, apiGetOrNull, conditionalFetch, readApiJson } from "./client";
export async function getInboxUnreadCounts(): Promise<InboxViewCounts> {
  const payload = await readApiJson<{ unreadCounts?: InboxViewCounts }>(
    await conditionalFetch("/api/email/inbox/counts"),
    "Could not load Inbox unread counts.",
  );
  if (!payload.unreadCounts) throw new ApiError(0, "Could not load Inbox unread counts.");
  return payload.unreadCounts;
}
/**
 * Best-effort read of persisted inbox filters. Returns `null` when the
 * request fails or the payload has no usable filter list.
 */
export async function getInboxPreferenceFilters(signal?: AbortSignal): Promise<string[] | null> {
  const payload = await apiGetOrNull<{ filters?: unknown }>(
    "/api/email/inbox-preferences",
    { lenientSuccess: true, init: signal ? { signal } : undefined },
  );
  if (payload === null) return null;
  return Array.isArray(payload.filters)
    ? payload.filters.filter((entry): entry is string => typeof entry === "string")
    : null;
}
/**
 * The combined startup answer (preferences plus the first page), or null when it is unavailable.
 * The caller checks it belongs to the signed-in owner.
 */
export async function getInboxStartupPreferences(signal?: AbortSignal): Promise<Record<string, unknown> | null> {
  const response = await fetch("/api/email/inbox-preferences?firstPage=true", { credentials: "include", signal });
  if (!response.ok) return null;
  return await response.json() as Record<string, unknown>;
}
/** Exact badges for the same scope as a message page, fetched independently. */
export async function getInboxCountSnapshot(query: InboxQuery, signal?: AbortSignal): Promise<{
  counts: InboxViewCounts; unreadCounts: InboxViewCounts;
}> {
  const params = serializeInboxQuery(query);
  params.set("bundle", "true");
  params.delete("inbox");
  params.delete("limit");
  params.delete("sort");
  const payload = await readApiJson<{ counts?: InboxViewCounts; unreadCounts?: InboxViewCounts }>(
    await conditionalFetch(`/api/email/inbox/counts?${params}`, { signal }),
    "Could not update Inbox counts.",
  );
  if (!payload.counts || !payload.unreadCounts) throw new ApiError(0, "Could not update Inbox counts.");
  return { counts: payload.counts, unreadCounts: payload.unreadCounts };
}
