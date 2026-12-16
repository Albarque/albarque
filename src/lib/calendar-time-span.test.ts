import { describe, expect, it } from "vitest";
import {
  addCalendarDays, calendarDate, calendarSpanProblem, calendarStorageTimestamp, convertCalendarSpan, readCalendarSpan,
  writeCalendarSpan, type CalendarSpanDestination, type CalendarSpanEncoding, type CalendarSpanProblem, type CalendarTimeSpan,
} from "./calendar-time-span";

// The two-day span of 20 and 21 December 2026, as each encoding writes it.
const twoDays = { allDay: true, startDate: "2026-12-20", lastDate: "2026-12-21" } as const;
const twoDayValues: Array<[CalendarSpanEncoding, string, string]> = [
  ["storage", "2026-12-20T12:00:00.000Z", "2026-12-21T12:00:00.000Z"],
  ["google", "2026-12-20", "2026-12-22"],
  ["invite", "2026-12-20T00:00:00.000Z", "2026-12-22T00:00:00.000Z"],
  ["form", "2026-12-20", "2026-12-21"],
];
const encodings: CalendarSpanEncoding[] = ["storage", "google", "invite", "form"];
type Written = { startsAt: string; endsAt: string | null };

describe("all-day encodings", () => {
  it.each(twoDayValues)("reads and writes %s", (encoding, startsAt, endsAt) => {
    expect(readCalendarSpan({ startsAt, endsAt, allDay: true }, encoding)).toEqual(twoDays);
    expect(writeCalendarSpan(twoDays, encoding)).toEqual({ startsAt, endsAt });
  });

  it("reads a form's storage-shaped dates as the same span", () => {
    expect(readCalendarSpan({ startsAt: "2026-12-20T12:00:00.000Z", endsAt: "2026-12-21T12:00:00.000Z", allDay: true }, "form"))
      .toEqual(twoDays);
  });

  const conversions = twoDayValues.flatMap(([from, startsAt, endsAt]) => twoDayValues.map(([to, toStart, toEnd]):
    [CalendarSpanEncoding, CalendarSpanEncoding, Written, Written] => [from, to, { startsAt, endsAt }, { startsAt: toStart, endsAt: toEnd }]));
  it.each(conversions)("converts %s to %s", (from, to, value, expected) => {
    expect(convertCalendarSpan({ ...value, allDay: true }, from, to)).toEqual(expected);
  });

  // A one-day event is the case where inclusive and exclusive ends disagree most visibly.
  const oneDayValues: Array<[CalendarSpanEncoding, string, string]> = [
    ["storage", "2026-12-20T12:00:00.000Z", "2026-12-20T12:00:00.000Z"],
    ["google", "2026-12-20", "2026-12-21"],
    ["invite", "2026-12-20T00:00:00.000Z", "2026-12-21T00:00:00.000Z"],
    ["form", "2026-12-20", "2026-12-20"],
  ];
  it.each(oneDayValues)("reads one day from %s", (encoding, startsAt, endsAt) => {
    expect(readCalendarSpan({ startsAt, endsAt, allDay: true }, encoding))
      .toEqual({ allDay: true, startDate: "2026-12-20", lastDate: "2026-12-20" });
  });

  it("gives one event the same span from storage and Google, though the raw values differ", () => {
    const stored = { startsAt: "2026-12-20T12:00:00+00:00", endsAt: "2026-12-20T12:00:00+00:00", allDay: true };
    const google = { startsAt: "2026-12-20", endsAt: "2026-12-21", allDay: true };
    expect(Date.parse(stored.startsAt)).not.toBe(Date.parse(google.startsAt));
    expect(Date.parse(stored.endsAt)).not.toBe(Date.parse(google.endsAt));
    expect(readCalendarSpan(stored, "storage")).toEqual(readCalendarSpan(google, "google"));
  });
});

describe("round trips", () => {
  const roundTrip = (span: CalendarTimeSpan, encoding: CalendarSpanEncoding) =>
    readCalendarSpan({ ...writeCalendarSpan(span, encoding), allDay: span.allDay }, encoding);
  const spans: CalendarTimeSpan[] = [
    twoDays,
    { allDay: true, startDate: "2026-12-31", lastDate: "2027-01-01" },
    { allDay: true, startDate: "2028-02-28", lastDate: "2028-02-29" },
    { allDay: true, startDate: "2026-03-08", lastDate: "2026-03-08" },
    { allDay: false, start: "2026-12-20T09:00:00.000Z", end: "2026-12-20T10:30:00.000Z" },
    { allDay: false, start: "2026-12-20T09:00:00+09:00", end: "2026-12-21T01:00:00+09:00" },
  ];
  const roundTrips = encodings.flatMap(encoding => spans.map((span): [CalendarSpanEncoding, CalendarTimeSpan] => [encoding, span]));
  it.each(roundTrips)("%s keeps %j", (encoding, span) => {
    expect(roundTrip(span, encoding)).toEqual(span);
  });

  it.each<CalendarSpanEncoding>(["storage", "form"])("%s keeps a missing all-day end missing", (encoding) => {
    const span: CalendarTimeSpan = { allDay: true, startDate: "2026-12-20", lastDate: null };
    expect(writeCalendarSpan(span, encoding).endsAt).toBeNull();
    expect(roundTrip(span, encoding)).toEqual(span);
  });

  it.each<CalendarSpanEncoding>(["google", "invite"])("%s writes a missing all-day end as one day", (encoding) => {
    expect(roundTrip({ allDay: true, startDate: "2026-12-20", lastDate: null }, encoding))
      .toEqual({ allDay: true, startDate: "2026-12-20", lastDate: "2026-12-20" });
  });

  const missingTimedEnds: Array<[CalendarSpanEncoding, string | null]> = [
    ["storage", null], ["form", null], ["invite", null], ["google", "2026-12-20T09:00:00.000Z"],
  ];
  it.each(missingTimedEnds)("%s writes a missing timed end as %s", (encoding, endsAt) => {
    expect(writeCalendarSpan({ allDay: false, start: "2026-12-20T09:00:00.000Z", end: null }, encoding))
      .toEqual({ startsAt: "2026-12-20T09:00:00.000Z", endsAt });
  });

  it("passes timed values through unchanged, offsets included", () => {
    const value = { startsAt: "2026-12-20T09:00:00+09:00", endsAt: "2026-12-20T10:00:00+09:00" };
    for (const from of encodings) for (const to of encodings) expect(convertCalendarSpan(value, from, to)).toEqual(value);
  });

  it("reads an empty end, the form's clear marker, as no end", () => {
    expect(readCalendarSpan({ startsAt: "2026-12-20T12:00:00.000Z", endsAt: "", allDay: true }, "storage").lastDate).toBeNull();
    expect(readCalendarSpan({ startsAt: "2026-12-20T09:00:00.000Z", endsAt: "" }, "form")).toEqual(
      { allDay: false, start: "2026-12-20T09:00:00.000Z", end: null });
  });
});

describe("calendar days", () => {
  // UTC arithmetic: daylight-saving changes and month or year ends never skip or repeat a day.
  const shifts: Array<[string, number, string]> = [
    ["2026-03-07", 1, "2026-03-08"], ["2026-03-08", 1, "2026-03-09"], ["2026-03-29", 1, "2026-03-30"],
    ["2026-10-25", 1, "2026-10-26"], ["2026-11-01", -1, "2026-10-31"], ["2026-01-31", 1, "2026-02-01"],
    ["2026-02-28", 1, "2026-03-01"], ["2028-02-28", 1, "2028-02-29"], ["2028-03-01", -1, "2028-02-29"],
    ["2026-12-31", 1, "2027-01-01"], ["2027-01-01", -1, "2026-12-31"], ["2026-04-30T12:00:00.000Z", 1, "2026-05-01"],
    ["2026-05-01T00:00:00.000Z", -1, "2026-04-30"],
  ];
  it.each(shifts)("%s plus %s days is %s", (date, days, expected) => {
    expect(addCalendarDays(date, days)).toBe(expected);
  });

  it("takes the date from the text, never the instant", () => {
    expect(calendarDate("2026-12-20T23:30:00-05:00")).toBe("2026-12-20");
    expect(calendarStorageTimestamp("2026-12-20T00:00:00+09:00", true)).toBe("2026-12-20T12:00:00.000Z");
  });

  it("throws for an exclusive end that is not a date", () => {
    expect(() => addCalendarDays("not a date", 1)).toThrow(RangeError);
    expect(() => readCalendarSpan({ startsAt: "2026-12-20", endsAt: "soon", allDay: true }, "google")).toThrow(RangeError);
  });
});

describe("calendarStorageTimestamp", () => {
  const stored: Array<[string | undefined, boolean | undefined, string | undefined]> = [
    ["2026-12-20", true, "2026-12-20T12:00:00.000Z"],
    ["2026-12-20T12:00:00.000Z", true, "2026-12-20T12:00:00.000Z"],
    ["2026-12-20T09:00:00.000Z", false, "2026-12-20T09:00:00.000Z"],
    ["2026-12-20T09:00:00.000Z", undefined, "2026-12-20T09:00:00.000Z"],
    ["", true, ""],
    [undefined, true, undefined],
  ];
  it.each(stored)("stores %j (all day %j) as %j", (value, allDay, expected) => {
    expect(calendarStorageTimestamp(value, allDay)).toBe(expected);
  });
});

describe("calendarSpanProblem", () => {
  const timed = (startsAt: string, endsAt?: string) => ({ startsAt, endsAt, allDay: false });
  const allDay = (startsAt: string, endsAt?: string) => ({ startsAt, endsAt, allDay: true });
  const cases: Array<[string, ReturnType<typeof timed>, CalendarSpanDestination, CalendarSpanEncoding, CalendarSpanProblem | null]> = [
    ["a timed hour", timed("2026-12-20T09:00:00Z", "2026-12-20T10:00:00Z"), "albarque", "storage", null],
    ["an overnight event", timed("2026-12-20T22:00:00Z", "2026-12-21T02:00:00Z"), "google", "form", null],
    ["a timed end equal to its start", timed("2026-12-20T09:00:00Z", "2026-12-20T09:00:00Z"), "albarque", "storage", "out_of_order"],
    ["a timed end before its start", timed("2026-12-20T09:00:00Z", "2026-12-20T08:00:00Z"), "google", "form", "out_of_order"],
    ["an end with an earlier clock in another offset", timed("2026-12-20T09:00:00+09:00", "2026-12-20T08:30:00+08:00"), "albarque", "storage", null],
    ["an all-day event ending on its start date", allDay("2026-12-20", "2026-12-20"), "albarque", "form", null],
    ["a storage all-day event ending on its start date", allDay("2026-12-20T12:00:00.000Z", "2026-12-20T12:00:00.000Z"), "albarque", "storage", null],
    ["an all-day end before its start", allDay("2026-12-20", "2026-12-19"), "google", "form", "out_of_order"],
    ["an all-day end before its start across a year", allDay("2027-01-01", "2026-12-31"), "draft", "form", "out_of_order"],
    ["an exclusive all-day end on its start date", allDay("2026-12-20", "2026-12-20"), "google", "google", "out_of_order"],
    ["an exclusive all-day end the next day", allDay("2026-12-20", "2026-12-21"), "google", "google", null],
    ["an invitation's one day", allDay("2026-12-20T00:00:00.000Z", "2026-12-21T00:00:00.000Z"), "albarque", "invite", null],
    ["no end for Albarque", timed("2026-12-20T09:00:00Z"), "albarque", "storage", null],
    ["no all-day end for Albarque", allDay("2026-12-20"), "albarque", "storage", null],
    ["no end for Google", timed("2026-12-20T09:00:00Z"), "google", "form", "missing_end"],
    ["an empty end for an intake draft", timed("2026-12-20T09:00:00Z", ""), "draft", "form", "missing_end"],
    ["no end and no start for Google", timed(""), "google", "form", "missing_end"],
    ["an empty start", timed("", "2026-12-20T10:00:00Z"), "albarque", "storage", "invalid_start"],
    ["an unreadable start", allDay("someday", "2026-12-20"), "albarque", "form", "invalid_start"],
    ["an unreadable end", timed("2026-12-20T09:00:00Z", "later"), "albarque", "storage", "invalid_end"],
    ["an unreadable all-day end", allDay("2026-12-20", "2026-13-01"), "draft", "form", "invalid_end"],
  ];
  it.each(cases)("judges %s", (_name, value, destination, encoding, problem) => {
    expect(calendarSpanProblem(value, destination, encoding)).toBe(problem);
  });

  it("reads storage values by default", () => {
    expect(calendarSpanProblem(allDay("2026-12-20T12:00:00.000Z", "2026-12-20T12:00:00.000Z"), "albarque")).toBeNull();
  });
});
