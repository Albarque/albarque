import { describe, expect, it } from "vitest";
import { calendarContainsOccurrence, matchableCalendarEvents, occurrenceGroupKey } from "./calendar-occurrence-match";
import { calendarProposalEventKey } from "./today-activity";
import type { ReviewPacketSummary } from "./types";

const lecture = { title: "Lecture Room 3 Building 14", startsAt: "2026-12-17T01:00:00Z", endsAt: "2026-12-17T02:30:00Z", location: "Room 3, Building 14" };

describe("occurrence matcher", () => {
  it("recognizes a reordered title in the same room and building", () => {
    const saved = { ...lecture, title: "Building 14 Room 3 lecture", location: "Waseda Building 14 Room 3" };
    expect(calendarContainsOccurrence([saved], lecture)).toBe(true);
  });

  it("keeps a different campus separate", () => {
    const candidate = { ...lecture, location: "Toyama Room 3, Building 14" };
    const saved = { ...lecture, title: "Building 14 Room 3 lecture", location: "Nishiwaseda Room 3, Building 14" };
    expect(calendarContainsOccurrence([saved], candidate)).toBe(false);
  });

  it("lets two different invitation IDs decide, even with the same slot and title", () => {
    expect(calendarContainsOccurrence([{ ...lecture, icalUid: "a" }], { ...lecture, icalUid: "b" })).toBe(false);
  });
});

describe("which calendar events count", () => {
  it("drops declined events and instances of a recurring series", () => {
    const events = [
      { ...lecture, title: "kept" },
      { ...lecture, title: "declined", declined: true },
      { ...lecture, title: "weekly", seriesId: "series" },
    ];
    expect(matchableCalendarEvents(events).map(event => event.title)).toEqual(["kept"]);
  });
});

describe("grouping proposals for one occurrence", () => {
  it("groups variants by title and local date", () => {
    expect(occurrenceGroupKey({ title: "Dentist", startsAt: "2026-12-18" }))
      .toBe(occurrenceGroupKey({ title: "dentist", startsAt: "2026-12-18T10:00:00+09:00" }));
  });

  it("keeps two invitations with the same title and day apart", () => {
    const packet = (id: string, icalUid: string) => ({
      id, identityConflicts: [], conflicts: [],
      mutations: [{ id: `${id}-m`, kind: "create_calendar_item", calendarItem: { title: "Team sync", startsAt: "2026-12-18T10:00:00+09:00", icalUid } }],
    }) as unknown as ReviewPacketSummary;
    expect(calendarProposalEventKey(packet("one", "invite-1"))).not.toBe(calendarProposalEventKey(packet("two", "invite-2")));
  });
});

describe("all-day occurrences across calendars", () => {
  const holiday = { title: "Office closed", allDay: true };
  const stored = { ...holiday, startsAt: "2026-12-20T12:00:00+00:00", endsAt: "2026-12-20T12:00:00+00:00" };
  const google = { ...holiday, startsAt: "2026-12-20", endsAt: "2026-12-21" };

  it.each([
    ["a stored item (UTC noon, inclusive end)", stored],
    ["a Google event (bare dates, exclusive end)", google],
    ["a stored item with no end", { ...holiday, startsAt: "2026-12-20T12:00:00+00:00" }],
  ])("matches a one-day proposal against %s", (_label, saved) => {
    expect(calendarContainsOccurrence([saved], { ...holiday, startsAt: "2026-12-20", endsAt: "2026-12-20" })).toBe(true);
    expect(calendarContainsOccurrence([saved], { ...holiday, startsAt: "2026-12-20T12:00:00.000Z", endsAt: "2026-12-20T12:00:00.000Z" })).toBe(true);
    expect(calendarContainsOccurrence([saved], { ...holiday, startsAt: "2026-12-20" })).toBe(true);
  });

  it("matches an invitation's midnight, exclusive-end shape", () => {
    expect(calendarContainsOccurrence([stored], { ...holiday, startsAt: "2026-12-20T00:00:00Z", endsAt: "2026-12-21T00:00:00Z" })).toBe(true);
  });

  it("matches a two-day span in each shape", () => {
    const twoDays = { ...holiday, startsAt: "2026-12-20T12:00:00+00:00", endsAt: "2026-12-21T12:00:00+00:00" };
    expect(calendarContainsOccurrence([{ ...holiday, startsAt: "2026-12-20", endsAt: "2026-12-22" }], twoDays)).toBe(true);
    expect(calendarContainsOccurrence([twoDays], { ...holiday, startsAt: "2026-12-20", endsAt: "2026-12-21" })).toBe(true);
  });

  it("keeps different dates and lengths apart", () => {
    expect(calendarContainsOccurrence([google], { ...holiday, startsAt: "2026-12-21", endsAt: "2026-12-21" })).toBe(false);
    expect(calendarContainsOccurrence([stored], { ...holiday, startsAt: "2026-12-20T12:00:00Z", endsAt: "2026-12-21T12:00:00Z" })).toBe(false);
  });

  it("never matches an all-day proposal with a timed event on that day", () => {
    expect(calendarContainsOccurrence([{ title: "Office closed", startsAt: "2026-12-20T00:00:00Z", endsAt: "2026-12-21T00:00:00Z" }],
      { ...holiday, startsAt: "2026-12-20", endsAt: "2026-12-20" })).toBe(false);
  });
});
