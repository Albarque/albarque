import type { ManagerChatRun } from "./manager-chat-runs";
import type { ProjectHandoff } from "./project-correspondence";
import type { ProjectContext } from "./project-workspace";
import type { WorkspaceProjectMilestone } from "./types";
export type ProjectChatEvent = { title: string; summary: string; occurredAt: string };
export type ProjectChatUpdate = {
  id: string; runId: string; message: string; createdAt: string; undoneAt: string | null;
  event: ProjectChatEvent | null; handoff: Omit<ProjectHandoff, "sourceIds"> | null;
  milestoneChanges: number;
  proposal?: {
    event: ProjectChatEvent;
    handoff: ProjectContext | null;
    overview?: string;
    milestones: Array<{
      id: string; operation: "create" | "update"; action?: "archive" | "restore" | "delete"; previousTitle: string | null;
      title: string; status: WorkspaceProjectMilestone["status"]; dueAt: string | null; expectedUpdatedAt: string | null;
    }>;
  };
};
export type ProjectChatState = {
  messages: Array<{ id: string; role: "user" | "assistant"; body: string }>;
  run: ManagerChatRun | null; updates: ProjectChatUpdate[];
  context: ProjectContext | null;
};
export function nextProjectMilestone(milestones: WorkspaceProjectMilestone[] = []) {
  const active = milestones.filter(item => !item.archivedAt && !item.deletedAt);
  return active.find(item => item.status === "in_progress") ?? active.find(item => item.status === "open");
}
