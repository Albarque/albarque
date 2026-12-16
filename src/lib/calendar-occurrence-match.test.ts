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
