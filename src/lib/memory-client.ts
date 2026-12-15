import { ApiError, apiSend, readApiJson } from "./api/client";
import { requestOutcome, type Outcome } from "./api/outcome";
/**
 * The client's side of the memory routes: the memory dashboard, the composer, edits to one entry,
 * conflict answers, the notebook and the contact links memory entries carry. Callers throw-and-catch
 * `ApiError` as before (`fallbackMessage` is used when the route gives none). Surfaces reach it
 * through `MemoryTransport`.
 */

export type MemoryPreview = { token: string; title: string; bodyMd: string };
export type MemoryContactLinks = Record<string, Array<{ proposalId?: string; contactId?: string; state?: "pending" | "dismissed" }>>;
export type MemoryTransport = {
  dashboard<TDashboard>(fallbackMessage: string): Promise<TDashboard>;
  compose<TChange>(instruction: string, fallbackMessage: string): Promise<{ message?: string; changes?: TChange[] }>;
  patchEntry(id: string, patch: Record<string, unknown>, fallbackMessage: string): Promise<void>;
  suggestions: {
    /** Draft the entry that would resolve a conflict from the person's answer. */
    preview(entryId: string, body: { answer: string; expectedRevision: number }, fallbackMessage: string): Promise<{ preview: MemoryPreview | null; question?: string }>;
    resolve(entryId: string, body: Record<string, unknown>, fallbackMessage: string): Promise<void>;
  };
  notebook: {
    edit(body: { expectedRevision: number | undefined; edit: Record<string, unknown> }, fallbackMessage: string): Promise<void>;
    retry(fallbackMessage: string): Promise<void>;
    undo(changeId: string, fallbackMessage: string): Promise<void>;
  };
  contactLinks: {
    list(): Promise<Outcome<{ links?: MemoryContactLinks; error?: string }>>;
    prepare(): Promise<Outcome<Record<string, unknown>>>;
  };
};
/** The production adapter. */
export function createHttpMemory(): MemoryTransport {
  return {
    dashboard: async fallbackMessage => {
      const payload = await readApiJson<{ dashboard?: never }>(await fetch("/api/memory"), fallbackMessage);
      if (!payload.dashboard) throw new ApiError(0, fallbackMessage);
      return payload.dashboard;
    },
    compose: (instruction, fallbackMessage) => apiSend("/api/memory/compose", "POST", { instruction }, fallbackMessage),
    patchEntry: async (id, patch, fallbackMessage) => { await apiSend(`/api/memory/entries/${id}`, "PATCH", patch, fallbackMessage); },
    suggestions: {
      preview: (entryId, body, fallbackMessage) => apiSend(`/api/memory/suggestions/${entryId}/preview`, "POST", body, fallbackMessage),
      resolve: async (entryId, body, fallbackMessage) => { await apiSend(`/api/memory/suggestions/${entryId}/resolve`, "POST", body, fallbackMessage); },
    },
    notebook: {
      edit: async (body, fallbackMessage) => { await apiSend("/api/memory/notebook", "PATCH", body, fallbackMessage); },
      retry: async fallbackMessage => { await apiSend("/api/memory/notebook", "POST", {}, fallbackMessage); },
      undo: async (changeId, fallbackMessage) => { await apiSend("/api/memory/notebook/changes/" + changeId + "/undo", "POST", {}, fallbackMessage); },
    },
    contactLinks: {
      list: () => requestOutcome("/api/memory/contacts"),
      prepare: () => requestOutcome("/api/memory/contacts", { method: "POST" }),
    },
  };
}
