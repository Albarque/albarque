import type { AgentSessionItem, Workspace } from "./types";
import { hasBaselineBootstrapNotes } from "./bootstrap-status";
export const deferredWorkspaceKeys = ["noteFolders", "notes", "memoryCandidates", "memoryFacts", "chatMessages"] as const;
export type WorkspaceContent = Pick<Workspace, typeof deferredWorkspaceKeys[number]> & { sessionItems: Record<string, AgentSessionItem[]> };
/** Retain cached content until its independent refresh; core data stays authoritative. */
export function mergeStartupWorkspace(cached: Workspace | null, startup: Workspace): Workspace {
  if (!cached) return startup;
  const next = { ...startup };
  for (const key of deferredWorkspaceKeys) Object.assign(next, { [key]: cached[key] });
  const notes = new Map(cached.notes.filter(note => !hasBaselineBootstrapNotes([note])).map(note => [note.id, note]));
  for (const note of startup.notes) notes.set(note.id, note);
  next.notes = [...notes.values()];
  const cachedSessions = new Map(cached.sessions.map(session => [session.id, session]));
  next.sessions = startup.sessions.map(session => ({ ...session, items: cachedSessions.get(session.id)?.items ?? session.items }));
  return next;
}
/** Enrichment cannot overwrite a newer edit or replace current session metadata. */
export function applyWorkspaceContent(current: Workspace, content: WorkspaceContent, base: Workspace): Workspace {
  const next = { ...current };
  for (const key of deferredWorkspaceKeys) {
    if (current[key] === base[key]) Object.assign(next, { [key]: content[key] });
  }
  const baseSessions = new Map(base.sessions.map(session => [session.id, session]));
  next.sessions = current.sessions.map(session => {
    const previous = baseSessions.get(session.id);
    return session.items === previous?.items
      ? { ...session, items: content.sessionItems[session.id] ?? session.items }
      : session;
  });
  return next;
}
export function isWorkspaceContent(value: unknown): value is WorkspaceContent {
  if (!value || typeof value !== "object") return false;
  const content = value as Record<string, unknown>;
  return deferredWorkspaceKeys.every(key => Array.isArray(content[key])) &&
    Boolean(content.sessionItems && typeof content.sessionItems === "object" && !Array.isArray(content.sessionItems) && Object.values(content.sessionItems).every(Array.isArray));
}
