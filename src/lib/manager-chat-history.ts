import type { ManagerConversation } from "./manager-routines";
export const CHAT_ARCHIVE_AFTER_DAYS = 30;
export const VISIBLE_RECENT_CHATS = 10;
// A presentation archive keeps history and memory available without a cron or data mutation.
export function groupManagerChats(chats: ManagerConversation[], protectedIds: Set<string>, now = Date.now()) {
  const cutoff = now - CHAT_ARCHIVE_AFTER_DAYS * 86400000;
  const archived: ManagerConversation[] = [];
  const active: ManagerConversation[] = [];
  for (const chat of chats) {
    if (chat.archivedAt || (!chat.pinnedAt && !protectedIds.has(chat.id) && Date.parse(chat.updatedAt) < cutoff)) archived.push(chat);
    else active.push(chat);
  }
  active.sort((a, b) => Number(Boolean(b.pinnedAt)) - Number(Boolean(a.pinnedAt)) || b.updatedAt.localeCompare(a.updatedAt));
  let recentCount = 0;
  const visible = active.filter(chat => {
    if (chat.pinnedAt || protectedIds.has(chat.id)) return true;
    return recentCount++ < VISIBLE_RECENT_CHATS;
  });
  const visibleIds = new Set(visible.map(chat => chat.id));
  return { visible, older: active.filter(chat => !visibleIds.has(chat.id)), archived };
}
