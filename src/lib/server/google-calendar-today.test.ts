import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/calendar/google/route";
import { createHttpTodayReads } from "@/components/today/today-source-loader";
import { matchableCalendarEvents } from "@/lib/calendar-occurrence-match";
import { calendarAlreadyContains } from "@/lib/today-activity";
import { getGoogleCalendarAccessToken } from "./calendar-connector";

vi.mock("./supabase-server", () => ({ requireAuthenticatedUser: async () => ({ id: "owner" }) }));
vi.mock("./calendar-connector", () => ({
  getGoogleCalendarAccessToken: vi.fn(async () => "calendar-token"),
  getCalendarConnectorStatus: vi.fn(),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("passes Google invite UIDs through the authenticated calendar route into Today", async () => {
  const startsAt = "2026-12-17T09:00:00Z";
  const endsAt = "2026-12-17T10:00:00Z";
  const title = "Design review";
  const providerFields: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL) => {
    const url = new URL(input, "http://localhost");
    if (url.origin === "http://localhost") return GET(new NextRequest(url));
    if (!url.pathname.endsWith("/events") || url.searchParams.has("eventLabelVersion")) return Response.json({});

    const fields = url.searchParams.get("fields") ?? "";
    providerFields.push(fields);
    return Response.json({ items: [{
      id: "event-1", summary: title, start: { dateTime: startsAt }, end: { dateTime: endsAt },
      ...(fields.includes("iCalUID") && { iCalUID: "saved-invite" }),
    }] });
  }));

  const events = await createHttpTodayReads("owner").calendar(startsAt, endsAt, new AbortController().signal);
  expect(getGoogleCalendarAccessToken).toHaveBeenCalledWith("owner");
  expect(events).toMatchObject([{ id: "event-1", icalUid: "saved-invite" }]);
  const proposal = { title, startsAt, endsAt };
  expect(calendarAlreadyContains(events ?? [], { ...proposal, icalUid: "saved-invite" })).toBe(true);
  expect(calendarAlreadyContains(events ?? [], { ...proposal, icalUid: "different-invite" })).toBe(false);

  const workCalendar = await GET(new NextRequest(`http://localhost/api/calendar/google?timeMin=${startsAt}&timeMax=${endsAt}`));
  expect((await workCalendar.json()).events[0]).not.toHaveProperty("icalUid");
  expect(providerFields[1]).not.toContain("iCalUID");
});

it("marks declined events and series instances so Today does not treat them as booked", async () => {
  const startsAt = "2026-12-17T09:00:00Z";
  const endsAt = "2026-12-17T10:00:00Z";
  const slot = { start: { dateTime: startsAt }, end: { dateTime: endsAt } };
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL) => {
    const url = new URL(input, "http://localhost");
    if (url.origin === "http://localhost") return GET(new NextRequest(url));
    if (!url.pathname.endsWith("/events") || url.searchParams.has("eventLabelVersion")) return Response.json({});
    expect(url.searchParams.get("fields")).toContain("attendees(self,responseStatus)");
    return Response.json({ items: [
      { id: "declined", summary: "Dentist", ...slot, attendees: [{ self: true, responseStatus: "declined" }] },
      { id: "weekly", summary: "Lecture", ...slot, recurringEventId: "lecture-series" },
      { id: "accepted", summary: "Lunch", ...slot, attendees: [{ self: true, responseStatus: "accepted" }, { responseStatus: "declined" }] },
    ] });
  }));

  const events = await createHttpTodayReads("owner").calendar(startsAt, endsAt, new AbortController().signal) ?? [];
  expect(events).toMatchObject([
    { id: "declined", declined: true },
    { id: "weekly", seriesId: "lecture-series" },
    { id: "accepted" },
  ]);
  expect(events[2]).not.toHaveProperty("declined");
  const counted = matchableCalendarEvents(events);
  expect(counted.map(event => event.id)).toEqual(["accepted"]);
  expect(calendarAlreadyContains(counted, { title: "Dentist", startsAt, endsAt })).toBe(false);
  expect(calendarAlreadyContains(counted, { title: "Lunch", startsAt, endsAt })).toBe(true);
});
