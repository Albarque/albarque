export type AgentTaskStatus = "queued" | "running" | "cancel_requested" | "canceled" | "succeeded" | "failed" | "interrupted";
export type AgentTask = {
  id: string; conversationId: string; parentId: string | null; title: string;
  status: AgentTaskStatus; progress: string;
  result: string | null; error: string | null; createdAt: string; updatedAt: string;
};
export function activeAgentTask(status: AgentTaskStatus) {
  return ["queued", "running", "cancel_requested"].includes(status);
}
