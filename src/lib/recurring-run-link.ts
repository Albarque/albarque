import type { ChatMessage } from "./types";
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export type RecurringPublication = { taskId: string; runId: string };
export function recurringPublication(taskId: unknown, runId: unknown): RecurringPublication | undefined {
  if (typeof taskId === "string" && uuid.test(taskId) && typeof runId === "string" && uuid.test(runId)) {
    return { taskId, runId };
  }
}
export function recurringFindingHref(message: Pick<ChatMessage, "recurringPublication">, focus?: "reply" | "drafts") {
  const target = message.recurringPublication;
  if (!target) return undefined;
  const query = new URLSearchParams({ tab: "tasks", kind: "recurring", task: target.taskId, run: target.runId });
  if (focus) query.set("focus", focus);
  return `/manager?${query}` as const;
}
