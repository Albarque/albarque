import { describe, expect, it } from "vitest";
import { calendarAlreadyContains } from "@/lib/today-activity";
import type { ProposedWorkspaceMutation } from "@/lib/types";
import { matchesExistingCalendarItem } from "./manual-calendar-proposal-admission";

const proposal = {
  id: "calendar-proposal",
  kind: "create_calendar_item",
  calendarItem: {
    kind: "other",
    title: "Haircut appointment at Maple",
    startsAt: "2026-12-17T09:00:00.000Z",
    endsAt: "2026-12-17T10:00:00.000Z",
  },
} satisfies ProposedWorkspaceMutation;

const saved = {
  title: "Haircut - Maple (Sam) - BOOKING NOT CONFIRMED",
  startsAt: "2026-12-17T18:00:00+09:00",
  endsAt: "2026-12-17T19:00:00+09:00",
  location: "Maple hair salon",
  colorId: "8",
};

describe("already saved calendar proposals", () => {
  it("recognizes a differently titled booking in Today and at approval", () => {
    expect(calendarAlreadyContains([saved], proposal.calendarItem)).toBe(true);
    expect(matchesExistingCalendarItem(proposal, [saved])).toBe(true);
  });

  it.each([
    ["another occurrence", { ...saved, startsAt: "2026-12-24T18:00:00+09:00" }],
    ["a different service at the same venue", { ...saved, title: "Hair color appointment at Maple" }],
    ["the same service at a different venue", { ...saved, title: "Haircut at Pine", location: "Pine hair salon" }],
    ["an all-day entry", { ...saved, allDay: true }],
    ["a substantially different time slot", { ...saved, endsAt: "2026-12-17T21:00:00+09:00" }],
    ["an exact title with a different end", { ...saved, title: proposal.calendarItem.title, endsAt: "2026-12-17T21:00:00+09:00" }],
  ] as const)("keeps %s separate", (_label, other) => {
    expect(calendarAlreadyContains([other], proposal.calendarItem)).toBe(false);
    expect(matchesExistingCalendarItem(proposal, [other])).toBe(false);
  });

  it("keeps overlapping invites with different UIDs separate", () => {
    const invite = { ...proposal, calendarItem: { ...proposal.calendarItem, icalUid: "invitation-1" } };
    const other = { ...saved, title: invite.calendarItem.title, icalUid: "invitation-2" };
    expect(calendarAlreadyContains([other], invite.calendarItem)).toBe(false);
    expect(matchesExistingCalendarItem(invite, [other])).toBe(false);
  });
});
