export const chatActivityLabels = {
  calendar: "chatActivityCalendar",
  email: "chatActivityEmail",
  memory: "chatActivityMemory",
  webSearch: "chatActivityWebSearch",
  webRead: "chatActivityWebRead",
  calculate: "chatActivityCalculate",
  draft: "chatActivityDraft",
  extension: "chatActivityExtension",
} as const;
export type ChatActivity = keyof typeof chatActivityLabels;
export function isChatActivity(value: unknown): value is ChatActivity {
  return typeof value === "string" && Object.hasOwn(chatActivityLabels, value);
}
export type ManagerChatRun = {
  id: string; conversationId: string; clientTurnId: string;
  status: "queued" | "running" | "succeeded" | "failed" | "interrupted";
  workspaceChanges?: import("./chat-workspace-changes").ChatWorkspaceChanges;
  updatedAt: string; activity?: ChatActivity; error?: string; retryable: boolean;
};
export function chatRunActive(run: ManagerChatRun) { return run.status === "queued" || run.status === "running"; }
