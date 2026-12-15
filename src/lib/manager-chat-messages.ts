import type { ChatMessage } from "./types";
import type { ManagerChatRun } from "./manager-chat-runs";
/** A user turn keeps its React identity when the server assigns a message ID. */
export function chatMessageKey(message: ChatMessage) {
  return message.role === "user" && message.clientTurnId ? `turn:${message.clientTurnId}` : message.id;
}
const pendingPrefix = "pending-";
/**
 * A user turn the server has not confirmed yet, shown at once. Its ID follows the convention
 * `reconcileManagerChatMessages` relies on to keep it until the server acknowledges the turn.
 */
export function pendingUserMessage(clientTurnId: string, body: string, extra: Partial<ChatMessage> = {}): ChatMessage {
  return { id: pendingPrefix + clientTurnId, clientTurnId, role: "user", body, ...extra };
}
/** Reconcile by owned run identity, never by text (identical questions are valid). */
export function reconcileManagerChatMessages(current: ChatMessage[], saved: ChatMessage[], runs: Pick<ManagerChatRun, "id" | "clientTurnId">[]): ChatMessage[] {
  const turns = new Map(runs.map(run => [run.id, run.clientTurnId]));
  const previous = new Map(current.map(message => [message.id, message]));
  const incoming = saved.map(message => {
    const clientTurnId = message.role === "user"
      ? (message.chatRunId ? turns.get(message.chatRunId) : undefined) ?? previous.get(message.id)?.clientTurnId
      : undefined;
    return clientTurnId ? { ...message, clientTurnId } : message;
  });
  const ids = new Set(incoming.map(message => message.id));
  const acknowledged = new Set(incoming.filter(message => message.role === "user").map(message => message.clientTurnId).filter(Boolean));
  // A lagging history read or transport failure must not erase an unacknowledged turn.
  return [...incoming, ...current.filter(message => message.role === "user" && message.id.startsWith(pendingPrefix) && !ids.has(message.id) && !acknowledged.has(message.clientTurnId))];
}
