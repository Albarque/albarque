import { getCalendarConnectorStatus } from "./calendar-connector";
import { deleteAlbarqueCalendarItemFromGoogle, syncAlbarqueCalendarItemToGoogle } from "./google-calendar";
import { syncWorkspaceTaskIntegrations } from "./task-integrations";
/**
 * The external mirror seam: where a settled workspace change is copied to the
 * services a person connected (Google Calendar and Google Tasks today).
 * Workspace settlement decides when to mirror and what a failure means; an
 * adapter only talks to the service.
 */
export type WorkspaceExternalMirror = {
  /** Whether a calendar is connected, and whether approved suggestions may add events to it. */
  calendarConnector(userId: string): Promise<{ connected: boolean; proposalEventSyncEnabled: boolean }>;
  syncCalendarItem(userId: string, calendarItemId: string): Promise<{ status: "synced" | "missing" | "not_connected" }>;
  /** Called before the Albarque event is deleted, while its link to the mirrored event still exists. */
  deleteCalendarItem(userId: string, calendarItemId: string): Promise<{ status: "deleted" | "missing" | "not_synced" | "not_connected" }>;
  syncTask(userId: string, taskId: string): Promise<{ googleTask: unknown; calendar: unknown }>;
};
/** The production adapter: Google Calendar and Google Tasks. */
export const googleWorkspaceMirror: WorkspaceExternalMirror = {
  calendarConnector: getCalendarConnectorStatus,
  syncCalendarItem: syncAlbarqueCalendarItemToGoogle,
  deleteCalendarItem: deleteAlbarqueCalendarItemFromGoogle,
  syncTask: syncWorkspaceTaskIntegrations,
};
type MirrorCall = { method: Exclude<keyof WorkspaceExternalMirror, "calendarConnector">; id: string };
/**
 * An in-memory adapter that records each call in order. Every call succeeds
 * unless `fail` names its id; a connector can be disconnected or have
 * suggestion sync turned off.
 */
export function createFakeWorkspaceMirror(options: {
  connected?: boolean;
  proposalEventSyncEnabled?: boolean;
  fail?: Iterable<string>;
} = {}) {
  const calls: MirrorCall[] = [];
  const failing = new Set(options.fail ?? []);
  const record = (method: MirrorCall["method"], id: string) => {
    calls.push({ method, id });
    if (failing.has(id)) return Promise.reject(new Error(`Mirror failed for ${id}`));
    return Promise.resolve();
  };
  const mirror: WorkspaceExternalMirror = {
    calendarConnector: async () => ({ connected: options.connected ?? true, proposalEventSyncEnabled: options.proposalEventSyncEnabled ?? true }),
    syncCalendarItem: async (_userId, id) => {
      await record("syncCalendarItem", id);
      return { status: options.connected === false ? "not_connected" : "synced" };
    },
    deleteCalendarItem: async (_userId, id) => {
      await record("deleteCalendarItem", id);
      return { status: options.connected === false ? "not_connected" : "deleted" };
    },
    syncTask: async (_userId, id) => {
      await record("syncTask", id);
      return { googleTask: { status: options.connected === false ? "not_connected" : "synced" }, calendar: { status: "cleared" } };
    },
  };
  return { mirror, calls };
}
