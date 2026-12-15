import { apiGet, apiSend } from "./api/client";
import { jsonRequest, requestOutcome, type Outcome } from "./api/outcome";
import type { AccountPlan } from "./account-plan";
import type { AgentTask } from "./agent-execution";
import type { AiCapabilities } from "./ai-capabilities";
import type { CalendarIntakeResult } from "./calendar-intake";
import type { SavedCalendarScheme, SchemeReview } from "./calendar-scheme";
/**
 * The client's side of several small workspace routes: what the account may do (capabilities and plan),
 * background agent tasks, the calendar color scheme and calendar intake, a project's workspace edits,
 * note assistance and the canonical-note backups. Surfaces reach it through `WorkspaceOpsTransport`.
 */

export type NoteRevision = { version: number; title: string; saved_at: string };
export type NoteBackup = { backupPath: string } & Record<string, unknown>;
export type RestoredNote = { id: string; bodyMd: string; updatedAt: string };
export type WorkspaceOpsTransport = {
  /** What AI features and the plan allow; `workflow` asks about one workflow. */
  capabilities(options?: { workflow?: "chat"; signal?: AbortSignal }): Promise<Outcome<{ ai?: AiCapabilities; plan?: AccountPlan }>>;
  /** Notes that the User opened Today, and whether it showed mail rows. Never throws; the outcome is informational. */
  recordTodayVisit(mailRows: boolean): Promise<Outcome<{ ok: boolean }>>;
  /** The whole workspace as saved now. Throws `ApiError`. */
  workspace: {
    /** What AI features the workspace can use. Throws `ApiError`. */
    capabilities(): Promise<{ ai: AiCapabilities }>;
    get<TWorkspace = unknown>(fallbackMessage?: string): Promise<{ workspace?: TWorkspace }>;
    patch(body: Record<string, unknown>, fallbackMessage?: string): Promise<void>;
  };
  agentTasks: {
    list(): Promise<{ tasks?: AgentTask[]; canStart?: boolean }>;
    cancel(taskId: string): Promise<void>;
  };
  calendar: {
    /** The saved color scheme. Throws `ApiError`. */
    readScheme(fallbackMessage?: string, signal?: AbortSignal): Promise<SavedCalendarScheme>;
    reviewScheme(body: Record<string, unknown>): Promise<SchemeReview>;
    confirmScheme(body: Record<string, unknown>): Promise<SavedCalendarScheme>;
    /** Turn a conversation (and attachments) into calendar drafts. */
    intake(body: Record<string, unknown>, signal?: AbortSignal): Promise<CalendarIntakeResult>;
  };
  projectWorkspace: {
    save(projectId: string, body: Record<string, unknown>): Promise<Outcome<Record<string, unknown>>>;
  };
  notes: {
    assist(body: { action: string; text: string; instructions: string; locale: string }, signal?: AbortSignal): Promise<Outcome<{ suggestion?: string }>>;
    versions(noteId: string, before: number | null, signal: AbortSignal): Promise<{ versions: NoteRevision[]; next: number | null }>;
    version(noteId: string, version: number, signal: AbortSignal): Promise<{ version: { body_md: string } }>;
    backups(): Promise<Outcome<{ backups: NoteBackup[] }>>;
    restoreBackup(backupPath: string): Promise<Outcome<{ restoredNote: RestoredNote }>>;
  };
};
const SCHEME = "/api/calendar/color-scheme/v2";
/** The production adapter. */
export function createHttpWorkspaceOps(): WorkspaceOpsTransport {
  return {
    capabilities: options => requestOutcome("/api/workspace/capabilities" + (options?.workflow ? "?workflow=" + options.workflow : ""), { cache: "no-store", signal: options?.signal }),
    recordTodayVisit: mailRows => requestOutcome("/api/activity/today-visit", jsonRequest("POST", { mailRows })),
    workspace: {
      capabilities: () => apiGet("/api/workspace/capabilities", "Could not check workspace capabilities."),
      get: fallbackMessage => apiGet("/api/workspace", fallbackMessage),
      patch: async (body, fallbackMessage) => { await apiSend("/api/workspace", "PATCH", body, fallbackMessage); },
    },
    agentTasks: {
      list: () => apiGet("/api/manager/tasks", undefined, { cache: "no-store" }),
      cancel: async taskId => { await apiSend("/api/manager/tasks/" + encodeURIComponent(taskId) + "/cancel", "POST"); },
    },
    calendar: {
      readScheme: (fallbackMessage, signal) => apiGet<SavedCalendarScheme>(SCHEME, fallbackMessage, { signal }),
      reviewScheme: body => apiSend<SchemeReview>(SCHEME, "POST", body),
      confirmScheme: body => apiSend<SavedCalendarScheme>(SCHEME, "POST", body),
      intake: (body, signal) => apiSend<CalendarIntakeResult>("/api/calendar/intake", "POST", body, undefined, { signal }),
    },
    projectWorkspace: {
      save: (projectId, body) => requestOutcome(`/api/projects/${encodeURIComponent(projectId)}/workspace`, jsonRequest("POST", body)),
    },
    notes: {
      assist: (body, signal) => requestOutcome("/api/notes/assist", jsonRequest("POST", body, { signal })),
      versions: (noteId, before, signal) => apiGet("/api/knowledge/note-history?note=" + encodeURIComponent(noteId) + (before ? "&before=" + before : ""), undefined, { signal, cache: "no-store" }),
      version: (noteId, version, signal) => apiGet("/api/knowledge/note-history?note=" + encodeURIComponent(noteId) + "&version=" + version, undefined, { signal, cache: "no-store" }),
      backups: () => requestOutcome("/api/workspace/canonical-note-backups"),
      restoreBackup: backupPath => requestOutcome("/api/workspace/canonical-note-backups/restore", jsonRequest("POST", { backupPath })),
    },
  };
}
