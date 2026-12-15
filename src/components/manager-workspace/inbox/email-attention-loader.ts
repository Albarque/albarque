import type { InboxMessageListItem } from "@/lib/types";
import { emptyInboxCounts, fetchInboxPage, type InboxApis, type InboxQuery } from "../inbox-cache";
export function loadEmailAttentionPage(apis: InboxApis, query: InboxQuery, signal: AbortSignal, cursor?: string) {
  return fetchInboxPage(apis, query, {
    cursor, signal, includeCounts: false,
    fallbackCounts: emptyInboxCounts(), fallbackUnreadCounts: emptyInboxCounts(),
    fallbackMarkerPresence: { hasPinned: false, hasUnpinned: false },
  });
}
/** Follow every page so an older obligation or another delivery is not truncated. */
export async function loadEmailAttention(
  apis: InboxApis,
  query: InboxQuery,
  signal: AbortSignal,
  onProgress?: (messages: InboxMessageListItem[]) => void,
) {
  const messages = new Map<string, InboxMessageListItem>();
  const cursors = new Set<string>();
  let cursor: string | undefined;
  do {
    signal.throwIfAborted();
    const page = await loadEmailAttentionPage(apis, query, signal, cursor);
    for (const message of page.messages) messages.set(message.id, message);
    signal.throwIfAborted();
    onProgress?.([...messages.values()]);
    cursor = page.nextCursor;
    if (cursor && cursors.has(cursor)) throw new Error("Repeated Inbox cursor");
    if (cursor) cursors.add(cursor);
  } while (cursor);
  return [...messages.values()];
}
