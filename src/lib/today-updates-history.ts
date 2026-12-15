import type { ChatMessage } from "./types";
type Page = { messages: ChatMessage[]; nextCursor: string | null; conversationId: string; readAt: string };
/** Read through today's local-day boundary rather than silently truncating a busy day. */
export async function loadTodayUpdatesHistory(
  loadPage: (before?: string) => Promise<Page>,
  now: Date,
  includeUnfinished = false,
  onFirstPage?: (page: Page) => void,
) {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  let page = await loadPage();
  const head = page;
  const messages = new Map<string, ChatMessage>();
  const cursors = new Set<string>();
  while (true) {
    for (const message of page.messages) {
      const at = Date.parse(message.createdAt ?? "");
      const pendingCandidate = includeUnfinished && (message.calendarGap || message.updateFinding?.calendarReview || message.updateFinding?.calendarComparison || message.updateFinding?.scheduleRisks?.length || message.updateFinding?.importance?.category === "personal_request" || message.proactive?.highlight?.kind === "attention");
      if (Number.isFinite(at) && at < end && (at >= start || pendingCandidate)) messages.set(message.id, message);
    }
    // History pages are newest-first. Once a page crosses midnight, all later pages are older.
    if (!page.nextCursor || !includeUnfinished && page.messages.some(message => Date.parse(message.createdAt ?? "") < start)) break;
    if (page === head) onFirstPage?.({ ...head, messages: [...messages.values()] });
    if (cursors.has(page.nextCursor)) throw new Error("Update history cursor did not advance.");
    cursors.add(page.nextCursor);
    page = await loadPage(page.nextCursor);
  }
  return { ...head, messages: [...messages.values()], nextCursor: null };
}
