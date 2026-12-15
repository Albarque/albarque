import { NextRequest, NextResponse } from "next/server";
import type { GoogleCalendarEventChanges } from "@/lib/google-calendar-event-edit";
import { getImportedGoogleCalendarEvent, GoogleCalendarEditError, listGoogleCalendarEvents, updateImportedGoogleCalendarEvent } from "@/lib/server/google-calendar";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
const options = {
  mappers: [(error: unknown) => error instanceof GoogleCalendarEditError ? { status: error.status, body: { error: error.message } } : undefined],
  fallback: { status: 502, message: "Google Calendar is temporarily unavailable." }
};
export const GET = withRouteAuth(async (user, request: NextRequest) => {
  const url = new URL(request.url); const timeMin = url.searchParams.get("timeMin"); const timeMax = url.searchParams.get("timeMax");
  const id = url.searchParams.get("eventId");
  if (id !== null) return NextResponse.json(await getImportedGoogleCalendarEvent(user.id, id), { headers: { "Cache-Control": "no-store" } });
  if (!timeMin || !timeMax || Number.isNaN(Date.parse(timeMin)) || Number.isNaN(Date.parse(timeMax))) return NextResponse.json({ error: "A valid calendar range is required." }, { status: 400 });
  return NextResponse.json(await listGoogleCalendarEvents(user.id, timeMin, timeMax, url.searchParams.get("details") === "1"));
}, options);
export const PATCH = withRouteAuth(async (user, request) => {
  const id = new URL(request.url).searchParams.get("eventId");
  const changes = parseChanges(await request.json().catch(() => null));
  if (!id || !changes) return NextResponse.json({ error: "Invalid Google Calendar changes." }, { status: 400 });
  await updateImportedGoogleCalendarEvent(user.id, id, changes);
  return NextResponse.json({ saved: true });
}, options);
function parseChanges(input: unknown): GoogleCalendarEventChanges | null {
  if (!input || typeof input !== "object") return null;
  const { etag, title, location, notes, schedule } = input as Record<string, unknown>;
  if (typeof etag !== "string" || !/^"[\x21\x23-\x7e]{1,256}"$/.test(etag)) return null;
  const changes: GoogleCalendarEventChanges = { etag };
  if (title !== undefined) {
    if (typeof title !== "string" || !title.trim() || title.length > 1024) return null;
    changes.title = title.trim();
  }
  if (location !== undefined) {
    if (typeof location !== "string" || location.length > 1024) return null;
    changes.location = location;
  }
  if (notes !== undefined) {
    if (typeof notes !== "string" || notes.length > 8192) return null;
    changes.notes = notes;
  }
  if (schedule !== undefined) {
    if (!schedule || typeof schedule !== "object") return null;
    const { startsAt, endsAt } = schedule as Record<string, unknown>;
    if (typeof startsAt !== "string" || typeof endsAt !== "string" || startsAt.length > 40 || endsAt.length > 40) return null;
    changes.schedule = { startsAt, endsAt };
  }
  return changes;
}
