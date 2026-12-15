import type { AppLocale } from "../preferences";
import type { UpdatesState } from "@/lib/server/manager-updates";
import type { ManagerConversation, ManagerRoutine } from "@/lib/manager-routines";
import type { ChatMessage } from "@/lib/types";
import { apiGet, apiSend } from "./client";
const NO_STORE: RequestInit = { cache: "no-store" };
export type UpdateHistoryPage = { conversationId: string; messages: ChatMessage[]; nextCursor: string | null; readAt: string };
export function getUpdatesHistory(before?: string, signal?: AbortSignal) {
  return Promise.resolve<UpdateHistoryPage>({conversationId:"",messages:[],nextCursor:null,readAt:""});
}
export async function listManagerConversations(
  fallbackMessage?: string,
  archived = false,
): Promise<ManagerConversation[]> {
  const payload = await apiGet<{ conversations?: ManagerConversation[] }>(
    archived ? "/api/manager/conversations?archived=1" : "/api/manager/conversations",
    fallbackMessage,
    NO_STORE,
  );
  return Array.isArray(payload.conversations) ? payload.conversations : [];
}
export async function listManagerRoutines(fallbackMessage?: string, includeDeleted = false): Promise<ManagerRoutine[]> {
  const payload = await apiGet<{ routines?: ManagerRoutine[] }>(
    includeDeleted ? "/api/manager/routines?includeDeleted=1" : "/api/manager/routines",
    fallbackMessage,
    NO_STORE,
  );
  return Array.isArray(payload.routines) ? payload.routines : [];
}
export async function getManagerConversation(
  id: string,
  fallbackMessage?: string,
  signal?: AbortSignal,
): Promise<{ conversation?: ManagerConversation; messages?: ChatMessage[] }> {
  return apiGet<{ conversation?: ManagerConversation; messages?: ChatMessage[] }>(
    `/api/manager/conversations/${encodeURIComponent(id)}`,
    fallbackMessage,
    signal ? { ...NO_STORE, signal } : NO_STORE,
  );
}
export async function createManagerConversation(
  fallbackMessage?: string,
): Promise<{ conversation?: ManagerConversation }> {
  return apiSend("/api/manager/conversations", "POST", {}, fallbackMessage);
}
export async function patchManagerConversation(
  id: string,
  patch: Record<string, unknown>,
  fallbackMessage?: string,
): Promise<{ conversation?: ManagerConversation }> {
  return apiSend(`/api/manager/conversations/${id}`, "PATCH", patch, fallbackMessage);
}
export async function deleteManagerConversation(id: string, fallbackMessage?: string): Promise<void> {
  await apiSend(`/api/manager/conversations/${id}`, "DELETE", undefined, fallbackMessage);
}
export type AgentChatRequest = {
  contextualChat?: import("../contextual-chat").ContextualChat;
  reviewOnly?: boolean;
  reviewProposalId?: string;
  chatAttachments?: import("../calendar-intake-attachments").CalendarReviewAttachment[];
  todayChat?: import("../today-context").TodayScope;
  locale?: AppLocale;
  replyToMessageId?: string;
  updatesAction?: "draft";
  mode: "chat";
  conversationId: string;
  clientTurnId: string;
  userMessage: string;
  clientTimeZone: string;
  workspaceSnapshot?: unknown;
};
function updatesUrl() {
  return `/api/manager/updates?timeZone=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)}&locale=${typeof document === "undefined" ? "en" : document.documentElement.lang}`;
}
export function getUpdatesUnread(): Promise<{ unread: number }> {
  return Promise.resolve({unread:0});
}
export function getUpdates(): Promise<UpdatesState> {
  return Promise.resolve({conversationId:"", paused:true, readAt:"", unread:0, dismissedEventIds:[], available:false});
}
export function patchUpdates(body: { action: "pause" | "resume" | "read" | "dismiss" | "mute"; eventId?: string; messageId?: string }): Promise<UpdatesState> {
  return apiSend("/api/manager/updates", "PATCH", body, "Could not update Updates.");
}
