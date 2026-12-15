/** Choices offered when Automatic AI is turned on. 0 = don't sort older mail. */
export const RECENT_TRIAGE_DAYS = [0, 3, 7] as const;
export type RecentTriageDays = (typeof RECENT_TRIAGE_DAYS)[number];
export const DEFAULT_RECENT_TRIAGE_DAYS: RecentTriageDays = 7;
export type RecentTriageStatus = {
  id: string;
  days: 3 | 7;
  from: string;
  through: string;
  createdAt: string;
  expiresAt: string;
  queued: number;
  sorted: number;
  remaining: number;
  limited: boolean;
  status: "importing" | "sorting" | "done" | "paused" | "cancelled";
};
export function isRecentTriageInProgress(status?: RecentTriageStatus["status"]): boolean {
  return status === "importing" || status === "sorting";
}
