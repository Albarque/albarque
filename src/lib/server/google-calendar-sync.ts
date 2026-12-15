import { createHash } from "node:crypto";
import type { googleCalendarPayload } from "./google-calendar-payload";
export const GOOGLE_CALENDAR_EVENTS_URL = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
// Keep the ID stable across retries and a lost local persistence result.
const eventId = (userId: string, itemId: string) => "om" + createHash("sha256").update(JSON.stringify([userId, itemId])).digest("hex");
type RemoteEvent = { id?: string; status?: string; etag?: string; extendedProperties?: { private?: { albarqueCalendarItemId?: string } } };
type CalendarPayload = ReturnType<typeof googleCalendarPayload>;
function replacementBoundary(boundary: CalendarPayload["start"]) {
  // Google merges nested PATCH fields, so clear the previous schedule format.
  return boundary.date === undefined
    ? { ...boundary, date: null }
    : { ...boundary, dateTime: null, timeZone: null };
}
function request(token: string, url: string, method: string, body?: Record<string, unknown>, etag?: string) {
  return fetch(url, {
    method,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(etag ? { "if-match": etag } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(15000), redirect: "error", cache: "no-store",
  });
}
async function linkedEventVersion(token: string, url: string, id: string, itemId: string, allowMissing = false) {
  const lookup = await request(token, url, "GET");
  if (allowMissing && (lookup.status === 404 || lookup.status === 410)) return null;
  if (!lookup.ok) throw new Error(`Could not verify the Google Calendar event (HTTP ${lookup.status}).`);
  const existing = await lookup.json() as RemoteEvent | null;
  if (existing?.id !== id) throw new Error("The Google Calendar event does not match this item.");
  if (allowMissing && existing.status === "cancelled") return null;
  if (existing.status === "cancelled" || existing.extendedProperties?.private?.albarqueCalendarItemId !== itemId || typeof existing.etag !== "string" || !/^"[^"]+"$/.test(existing.etag)) {
    throw new Error("The Google Calendar event does not match this item.");
  }
  return existing.etag;
}
export async function syncGoogleCalendarEvent(token: string, userId: string, itemId: string, externalId: string | null, payload: CalendarPayload): Promise<string> {
  const id = externalId ?? eventId(userId, itemId);
  const url = `${GOOGLE_CALENDAR_EVENTS_URL}/${encodeURIComponent(id)}`;
  let response = externalId === null
    ? await request(token, GOOGLE_CALENDAR_EVENTS_URL, "POST", { ...payload, id })
    : undefined;
  if (!response || response.status === 409) {
    const etag = await linkedEventVersion(token, url, id, itemId);
    if (!etag) throw new Error("Could not verify the Google Calendar event.");
    const { extendedProperties: _binding, ...fields } = payload;
    const patch = { ...fields, start: replacementBoundary(payload.start), end: replacementBoundary(payload.end) };
    response = await request(token, url, "PATCH", patch, etag);
  }
  if (!response.ok) throw new Error(`Could not sync the event to Google Calendar (HTTP ${response.status}).`);
  const result = await response.json() as RemoteEvent;
  if (result.id !== id) throw new Error("Google Calendar did not confirm the expected event id.");
  return id;
}
export async function deleteLinkedGoogleCalendarEvent(token: string, id: string, itemId: string) {
  const url = `${GOOGLE_CALENDAR_EVENTS_URL}/${encodeURIComponent(id)}`;
  const etag = await linkedEventVersion(token, url, id, itemId, true);
  if (!etag) return;
  const response = await request(token, url, "DELETE", undefined, etag);
  if (!response.ok && response.status !== 404 && response.status !== 410) {
    throw new Error(`Could not remove the event from Google Calendar (HTTP ${response.status}).`);
  }
}
