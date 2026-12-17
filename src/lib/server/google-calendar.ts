import { googleCalendarPayload, type CalendarSyncItem as Item } from "./google-calendar-payload";
import { calendarSpanProblem, convertCalendarSpan } from "@/lib/calendar-time-span";
import { readGoogleCalendarPages } from "./google-calendar-read";
import { deleteLinkedGoogleCalendarEvent, GOOGLE_CALENDAR_EVENTS_URL, syncGoogleCalendarEvent } from "./google-calendar-sync";
import { loadCalendarScheme } from "./calendar-scheme-store";
import { resolveAlbarqueCalendarColor } from "@/lib/calendar-scheme";
import { getCalendarConnectorStatus, getGoogleCalendarAccessToken } from "./calendar-connector";
import { createSupabaseAdmin } from "./supabase-admin";
import { DEFAULT_GOOGLE_EVENT_COLORS, googleEventColorOptions, type GoogleCalendarColorOption, validGoogleColor } from "@/lib/google-calendar-colors";
import type { GoogleCalendarEventChanges, GoogleCalendarEventEdit } from "@/lib/google-calendar-event-edit";
const EVENTS_URL = GOOGLE_CALENDAR_EVENTS_URL;
const CALENDAR_URL = "https://www.googleapis.com/calendar/v3/calendars/primary";
const CALENDAR_LIST_URL = "https://www.googleapis.com/calendar/v3/users/me/calendarList/primary";
const COLORS_URL = "https://www.googleapis.com/calendar/v3/colors";
const NEUTRAL_EVENT_COLOR = "#5f6368";
export type GoogleCalendarResult = { connected: boolean; reauthRequired: boolean; eventColors: GoogleCalendarColorOption[]; eventLabels?: Array<{ id: string; backgroundColor: string; name?: string }>; labelAssignmentsVerified?: boolean; events: Array<{ id: string; title: string; startsAt: string; endsAt?: string; allDay: boolean; location?: string; description?: string; icalUid?: string; displayColor: string; htmlLink?: string; albarqueEvent: boolean; canEdit?: boolean; privateLabelId?: string; declined?: boolean; seriesId?: string }> };
type GoogleEventTime = { dateTime?: string; date?: string; timeZone?: string };
type GoogleEvent = { id?: string; iCalUID?: string; summary?: string; description?: string; start?: GoogleEventTime; end?: GoogleEventTime; location?: string; colorId?: string; htmlLink?: string; extendedProperties?: { private?: Record<string, unknown> };
  etag?: string; status?: string; eventType?: string; locked?: boolean; organizer?: { self?: boolean }; guestsCanModify?: boolean; privateCopy?: boolean; recurringEventId?: string; recurrence?: string[];
  attendees?: Array<{ self?: boolean; responseStatus?: string }>;
};
const EDIT_FIELDS = "etag,status,eventType,locked,organizer/self,guestsCanModify,privateCopy,recurringEventId,recurrence";
function canEditImportedEvent(event: GoogleEvent) {
  return Boolean(event.etag && (event.start?.date ?? event.start?.dateTime) && (event.end?.date ?? event.end?.dateTime)
    && event.status !== "cancelled" && !event.locked && (!event.eventType || event.eventType === "default")
    && !event.recurrence?.length && !event.extendedProperties?.private?.albarqueCalendarItemId
    && (event.organizer?.self || event.guestsCanModify || event.privateCopy));
}
type GoogleLabelEvent = { id?: string; eventLabelId?: string };
type GoogleCalendarMetadata = { labelProperties?: { eventLabels?: Array<{ id?: string; backgroundColor?: string; name?: string }> } };
type GoogleCalendarListMetadata = { backgroundColor?: string };
type GoogleColors = { event?: Record<string, { background?: string; foreground?: string }> };
export async function listGoogleCalendarEvents(userId: string, timeMin: string, timeMax: string, includeDetails = false): Promise<GoogleCalendarResult> {
  const token = await getGoogleCalendarAccessToken(userId);
  if (!token) {
    const status = await getCalendarConnectorStatus(userId);
    return { connected: false, reauthRequired: status.reauthRequired, eventColors: DEFAULT_GOOGLE_EVENT_COLORS, events: [] };
  }
  const headers = { authorization: `Bearer ${token}` };
  const url = googleEventsUrl(timeMin, timeMax, { fields: `nextPageToken,items(id,summary,start,end,location,colorId,htmlLink,extendedProperties/private,${EDIT_FIELDS},attendees(self,responseStatus)${includeDetails ? ",description,iCalUID" : ""})` });
  const labelUrl = googleEventsUrl(timeMin, timeMax, { eventLabelVersion: "1", fields: "nextPageToken,items(id,eventLabelId)" });
  const [events, labelEvents, calendarMetadata, calendarListMetadata, colors] = await Promise.all([
    readGoogleCalendarPages<GoogleEvent>(url, headers),
    readGoogleCalendarPages<GoogleLabelEvent>(labelUrl, headers).catch(() => null),
    fetchOptionalJson<GoogleCalendarMetadata>(CALENDAR_URL + "?fields=labelProperties/eventLabels(id,backgroundColor,name)", headers),
    fetchOptionalJson<GoogleCalendarListMetadata>(CALENDAR_LIST_URL + "?fields=backgroundColor", headers),
    fetchOptionalJson<GoogleColors>(COLORS_URL + "?fields=event", headers)
  ]);
  const labelIds = new Map((labelEvents ?? []).flatMap((event) => event.id && event.eventLabelId ? [[event.id, event.eventLabelId] as const] : []));
  const eventLabels = (calendarMetadata?.labelProperties?.eventLabels ?? []).flatMap(label => label.id && validGoogleColor(label.backgroundColor)
    ? [{ id: label.id, backgroundColor: label.backgroundColor, name: label.name }] : []);
  const labelColors = new Map(eventLabels.map(label => [label.id, label.backgroundColor]));
  const defaultCalendarColor = validGoogleColor(calendarListMetadata?.backgroundColor) ? calendarListMetadata.backgroundColor : undefined;
  return { connected: true, reauthRequired: false, eventColors: googleEventColorOptions(colors?.event), eventLabels, labelAssignmentsVerified: labelEvents !== null, events: events.flatMap((event) => {
    const startsAt = event.start?.date ?? event.start?.dateTime; if (!event.id || !event.summary || !startsAt) return [];
    const legacyColor = colors?.event?.[event.colorId ?? ""]?.background;
    return [{ id: event.id, title: event.summary, startsAt, endsAt: event.end?.date ?? event.end?.dateTime, allDay: Boolean(event.start?.date), location: event.location, ...(includeDetails && event.description ? { description: event.description } : {}), ...(includeDetails && event.iCalUID ? { icalUid: event.iCalUID } : {}), displayColor: resolveGoogleEventColor(labelColors.get(labelIds.get(event.id) ?? ""), legacyColor, defaultCalendarColor), ...(labelIds.has(event.id)?{privateLabelId:labelIds.get(event.id)}:{}), htmlLink: event.htmlLink, albarqueEvent: Boolean(event.extendedProperties?.private?.albarqueCalendarItemId), canEdit: canEditImportedEvent(event),
      ...(event.attendees?.some(attendee => attendee.self && attendee.responseStatus === "declined") ? { declined: true } : {}),
      ...(event.recurringEventId ? { seriesId: event.recurringEventId } : {}) }];
  }) };
}
function googleEventsUrl(timeMin: string, timeMax: string, extra: Record<string, string> = {}) {
  const url = new URL(EVENTS_URL);
  for (const [key, value] of Object.entries({ timeMin, timeMax, singleEvents: "true", orderBy: "startTime", maxResults: "2500", ...extra })) url.searchParams.set(key, value);
  return url;
}
async function fetchOptionalJson<T>(url: string | URL, headers: HeadersInit, collectionKey?: string): Promise<T | null> {
  try {
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(15000), redirect: "error" });
    if (!response.ok) return null;
    const data = await response.json() as T | { items?: T };
    return collectionKey ? (data as Record<string, T | undefined>)[collectionKey] ?? null : data as T;
  } catch {
    return null;
  }
}
function resolveGoogleEventColor(labelColor?: string, legacyColor?: string, defaultCalendarColor?: string) {
  return validGoogleColor(labelColor) ? labelColor : validGoogleColor(legacyColor) ? legacyColor : validGoogleColor(defaultCalendarColor) ? defaultCalendarColor : NEUTRAL_EVENT_COLOR;
}
export class GoogleCalendarEditError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}
function checkGoogleEditResponse(response: Response) {
  if (response.ok) return;
  if (response.status === 401) throw new GoogleCalendarEditError(422, "Reconnect Google Calendar.");
  if (response.status === 403) throw new GoogleCalendarEditError(403, "Google Calendar denied the edit.");
  if (response.status === 404 || response.status === 410) throw new GoogleCalendarEditError(404, "The Google Calendar event no longer exists.");
  if (response.status === 412) throw new GoogleCalendarEditError(409, "The event changed in Google Calendar.");
  if (response.status === 400) throw new GoogleCalendarEditError(400, "Google Calendar rejected these event details.");
  throw new GoogleCalendarEditError(502, "Google Calendar is temporarily unavailable.");
}
async function loadImportedEventForEdit(userId: string, id: string) {
  if (!/^[a-z0-9][a-z0-9_.@-]{0,1023}$/i.test(id)) throw new GoogleCalendarEditError(400, "Invalid Google Calendar event ID.");
  const token = await getGoogleCalendarAccessToken(userId);
  if (!token) throw new GoogleCalendarEditError(422, "Reconnect Google Calendar.");
  const url = new URL(`${EVENTS_URL}/${encodeURIComponent(id)}`);
  const headers = { authorization: `Bearer ${token}` };
  const request = { signal: AbortSignal.timeout(15000), redirect: "error" as const };
  const response = await fetch(url, { ...request, headers, cache: "no-store" });
  checkGoogleEditResponse(response);
  const event = await response.json() as GoogleEvent;
  if (event.id !== id || !canEditImportedEvent(event)) throw new GoogleCalendarEditError(403, "This Google Calendar event is read-only in Albarque.");
  return { event, url, headers };
}
export async function getImportedGoogleCalendarEvent(userId: string, id: string): Promise<GoogleCalendarEventEdit> {
  const { event } = await loadImportedEventForEdit(userId, id);
  return {
    etag: event.etag!, title: event.summary ?? "", startsAt: (event.start?.date ?? event.start?.dateTime)!,
    endsAt: (event.end?.date ?? event.end?.dateTime)!, allDay: Boolean(event.start?.date),
    location: event.location ?? "", notes: event.description ?? "", recurring: Boolean(event.recurringEventId)
  };
}
export async function updateImportedGoogleCalendarEvent(userId: string, id: string, changes: GoogleCalendarEventChanges) {
  const { event, url, headers } = await loadImportedEventForEdit(userId, id);
  if (event.etag !== changes.etag) throw new GoogleCalendarEditError(409, "The event changed in Google Calendar.");
  const patch: Record<string, unknown> = {};
  if (changes.title !== undefined) patch.summary = changes.title;
  if (changes.location !== undefined) patch.location = changes.location;
  if (changes.notes !== undefined) patch.description = changes.notes;
  if (changes.schedule) {
    // The editor sends an all-day event's last day, as a form shows it.
    const schedule = { ...changes.schedule, allDay: Boolean(event.start?.date) };
    if (!validScheduleDate(schedule.startsAt, schedule.allDay) || !validScheduleDate(schedule.endsAt, schedule.allDay)
      || calendarSpanProblem(schedule, "google", "form")) {
      throw new GoogleCalendarEditError(400, "Enter a valid event date range.");
    }
    const { startsAt, endsAt } = convertCalendarSpan(schedule, "form", "google");
    patch.start = schedule.allDay ? { date: startsAt } : { dateTime: startsAt, timeZone: event.start?.timeZone };
    patch.end = schedule.allDay ? { date: endsAt } : { dateTime: endsAt, timeZone: event.end?.timeZone };
  }
  if (!Object.keys(patch).length) return;
  url.searchParams.set("sendUpdates", "none");
  const response = await fetch(url, {
    method: "PATCH", signal: AbortSignal.timeout(15000), redirect: "error",
    headers: { ...headers, "content-type": "application/json", "if-match": changes.etag },
    body: JSON.stringify(patch)
  });
  checkGoogleEditResponse(response);
}
function validScheduleDate(value: string, allDay: boolean) {
  const datePattern = /^\d{4}-\d{2}-\d{2}$/;
  const timedPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
  return (allDay ? datePattern : timedPattern).test(value) && Number.isFinite(Date.parse(value))
    && new Date(value.slice(0, 10)).toISOString().slice(0, 10) === value.slice(0, 10);
}
export async function syncAlbarqueCalendarItemToGoogle(userId: string, calendarItemId: string) {
  const token = await getGoogleCalendarAccessToken(userId); if (!token) return { status: "not_connected" as const };
  const db = createSupabaseAdmin({ typed: true });
  const { data, error } = await db.from("workspace_calendar_items").select("id,title,kind,starts_at,ends_at,all_day,location,notes,color_id,reminder_minutes,external_event_id").eq("user_id", userId).eq("id", calendarItemId).maybeSingle();
  if (error) throw new Error(error.message); if (!data) return { status: "missing" as const };
  const item = data as Item;
  const { scheme } = await loadCalendarScheme(userId);
  const { colorId } = resolveAlbarqueCalendarColor({ id: item.id, title: item.title, explicitColorId: item.color_id ?? undefined }, scheme);
  const payload = googleCalendarPayload(item, colorId);
  const externalId = await syncGoogleCalendarEvent(token, userId, item.id, item.external_event_id, payload);
  if (externalId !== item.external_event_id) {
    const { error: updateError } = await db.from("workspace_calendar_items").update({ external_event_id: externalId, updated_at: new Date().toISOString() }).eq("user_id", userId).eq("id", item.id);
    if (updateError) throw new Error(updateError.message);
  }
  return { status: "synced" as const };
}
export async function deleteAlbarqueCalendarItemFromGoogle(userId: string, calendarItemId: string) {
  const token = await getGoogleCalendarAccessToken(userId);
  if (!token) return { status: "not_connected" as const };
  const db = createSupabaseAdmin({ typed: true });
  const { data, error } = await db.from("workspace_calendar_items").select("external_event_id").eq("user_id", userId).eq("id", calendarItemId).maybeSingle();
  if (error) throw new Error(error.message);
  const item = data as { external_event_id?: string | null } | null;
  if (!item) return { status: "missing" as const };
  if (!item.external_event_id) return { status: "not_synced" as const };
  await deleteLinkedGoogleCalendarEvent(token, item.external_event_id, calendarItemId);
  return { status: "deleted" as const };
}
export async function deleteGoogleCalendarEvent(userId: string, googleEventId: string, calendarItemId: string) {
  const token = await getGoogleCalendarAccessToken(userId);
  if (!token) return { status: "not_connected" as const };
  await deleteLinkedGoogleCalendarEvent(token, googleEventId, calendarItemId);
  return { status: "deleted" as const };
}
