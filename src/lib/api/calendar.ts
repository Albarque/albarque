import type { GoogleCalendarEventChanges, GoogleCalendarEventEdit } from "@/lib/google-calendar-event-edit";
import { apiGet, apiGetOrNull, apiSend } from "./client";
export type GoogleCalendarPayload = {
  connected?: boolean;
  reauthRequired?: boolean;
  eventColors?: unknown;
  events?: unknown;
};
export function getImportedGoogleCalendarEvent(id: string, signal: AbortSignal) {
  return apiGet<GoogleCalendarEventEdit>(`/api/calendar/google?eventId=${encodeURIComponent(id)}`, undefined, { signal });
}
export function updateImportedGoogleCalendarEvent(id: string, changes: GoogleCalendarEventChanges) {
  return apiSend<{ saved: boolean }>(`/api/calendar/google?eventId=${encodeURIComponent(id)}`, "PATCH", changes);
}
/** Best-effort read: `null` when the Google calendar is unavailable. */
export async function listGoogleCalendarEvents(
  timeMin: string,
  timeMax: string,
  signal: AbortSignal,
  includeDescription = false,
): Promise<GoogleCalendarPayload | null> {
  return apiGetOrNull<GoogleCalendarPayload>(
    "/api/calendar/google?timeMin=" + encodeURIComponent(timeMin) + "&timeMax=" + encodeURIComponent(timeMax) + (includeDescription ? "&details=1" : ""),
    { init: { signal } },
  );
}
