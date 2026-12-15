import type { ProjectHandoff, ProjectCorrespondence } from "./project-correspondence";
import type { WorkspaceProjectMilestone } from "./types";
export type ProjectContext = Omit<ProjectHandoff, "sourceIds"> & { sourceId: string; reviewedMailThrough?: string };
export type ProjectOverviewState = { manualStatus?: boolean; suggestedContext?: ProjectContext | null; needsRefresh?: boolean };
export type ProjectActivity = { id: string; objectiveId: string | null; action: string; title: string; createdAt: string };
export function uniqueProjectFiles<T extends { messageId: string; filename: string }>(files: T[]): T[] {
  const seen = new Set<string>();
  return files.filter(file => {
    const key = `${file.messageId}:${file.filename}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
export function sortedObjectives(items: WorkspaceProjectMilestone[], archived = false) {
  return items.filter(item => !item.deletedAt && Boolean(item.archivedAt || item.status === "dismissed") === archived).sort((a, b) => {
    if ((a.status === "done") !== (b.status === "done")) return a.status === "done" ? 1 : -1;
    if (a.status === "done") return (b.completedAt ?? "").localeCompare(a.completedAt ?? "") || a.id.localeCompare(b.id);
    return (a.dueAt ?? "9999").localeCompare(b.dueAt ?? "9999") || a.sortOrder - b.sortOrder || a.id.localeCompare(b.id);
  });
}
export function newestProjectFiles(history: ProjectCorrespondence) {
  const dates = new Map(history.emails.map(email => [email.id, Number.isFinite(Date.parse(email.receivedAt)) ? Date.parse(email.receivedAt) : -Infinity]));
  const files = uniqueProjectFiles(history.files);
  return [...files].sort((a, b) => (dates.get(b.messageId) ?? -Infinity) - (dates.get(a.messageId) ?? -Infinity) || a.messageId.localeCompare(b.messageId) || a.filename.localeCompare(b.filename) || a.id.localeCompare(b.id));
}
