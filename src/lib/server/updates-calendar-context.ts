import { getGoogleCalendarAccessToken } from "./calendar-connector";
import { readGoogleCalendarPages } from "./google-calendar-read";
import { GOOGLE_CALENDAR_EVENTS_URL } from "./google-calendar-sync";
type GoogleOccurrence = {
  id: string;
  iCalUID?: string;
  summary?: string;
  start?: { date?: string; dateTime?: string };
  end?: { date?: string; dateTime?: string };
  location?: string;
  status?: string;
  visibility?: string;
  eventType?: string;
  recurringEventId?: string;
  organizer?: { email?: string; displayName?: string; self?: boolean };
  attendees?: Array<{ self?: boolean; responseStatus?: string; displayName?: string }>;
  transparency?: string;
  extendedProperties?: { private?: { albarqueCalendarItemId?: string } };
};
export async function listPrimaryCalendarOccurrences(userId: string, from: number, to: number, signal?: AbortSignal, options: { includePeople?: boolean } = {}) {
  const token = await getGoogleCalendarAccessToken(userId);
  if (!token) return undefined;
  return readPrimaryCalendarOccurrences(token, from, to, signal, options);
}
async function readPrimaryCalendarOccurrences(token: string, from: number, to: number, signal?: AbortSignal, options: { includePeople?: boolean } = {}) {
  const url = new URL(GOOGLE_CALENDAR_EVENTS_URL);
  url.search = new URLSearchParams({
    timeMin: new Date(from).toISOString(),
    timeMax: new Date(to).toISOString(),
    singleEvents: "true",
    maxResults: "250",
    fields: options.includePeople
      ? "nextPageToken,items(id,iCalUID,summary,start,end,location,status,eventType,recurringEventId,organizer(email,displayName,self),attendees(displayName,self,responseStatus),transparency,visibility,extendedProperties/private)"
      : "nextPageToken,items(id,iCalUID,summary,start,end,location,status,eventType,recurringEventId,organizer(email,self),attendees(self,responseStatus),transparency,visibility,extendedProperties/private)",
  }).toString();
  const events = await readGoogleCalendarPages<GoogleOccurrence>(url, { authorization: "Bearer " + token }, signal);
  return events.flatMap(event => {
    const startsAt = event.start?.dateTime ?? event.start?.date;
    if (!event.summary || !startsAt || event.status === "cancelled" || event.extendedProperties?.private?.albarqueCalendarItemId) return [];
    return [{ id: "google:" + event.id, title: event.summary, startsAt, endsAt: event.end?.dateTime ?? event.end?.date,
      ...(event.iCalUID ? { icalUid: event.iCalUID } : {}),
      location: event.location, eventType: event.eventType, seriesId: event.recurringEventId, organizer: event.organizer?.email, ...(event.organizer?.self ? {organizerSelf:true} : {}),
      declined: event.attendees?.some(attendee => attendee.self && attendee.responseStatus === "declined"),
      transparent: event.transparency === "transparent", allDay:  Boolean(event.start?.date), readOnly: true,
      ...(event.visibility === "private" || event.visibility === "confidential" ? { private: true as const } : {}),
      ...(options.includePeople ? { participants: [...new Set([
        ...(!event.organizer?.self && event.organizer?.displayName ? [event.organizer.displayName] : []),
        ...(event.attendees ?? []).flatMap(attendee => !attendee.self && attendee.responseStatus !== "declined" && attendee.displayName ? [attendee.displayName] : []),
      ])].sort().slice(0, 8) } : {}) }];
  });
}
