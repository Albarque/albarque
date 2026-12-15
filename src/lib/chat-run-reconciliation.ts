import { chatRunActive, type ManagerChatRun } from "./manager-chat-runs";
/** Timestamps fence older transport snapshots. At equal revisions, a terminal
 * run must not regress to queued/running because another read arrived late. */
export function newerChatRun(current: ManagerChatRun | undefined, incoming: ManagerChatRun | undefined) {
  if (!current) return incoming;
  if (!incoming || incoming.updatedAt < current.updatedAt) return current;
  if (incoming.id === current.id && incoming.updatedAt === current.updatedAt && !chatRunActive(current) && chatRunActive(incoming)) return current;
  return incoming;
}
