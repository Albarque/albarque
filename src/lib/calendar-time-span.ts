/**
 * Calendar time spans: one reading of every way Albarque writes an event's start and end.
 *
 * A timed span is two instants with an exclusive end, the same in every encoding, and its values
 * pass through unchanged. An all-day span is a run of calendar dates, and each place writes it
 * differently. The two-day span of 20 and 21 December 2026:
 *
 * | encoding  | start                      | end                                                  |
 * |-----------|----------------------------|------------------------------------------------------|
 * | `storage` | `2026-12-20T12:00:00.000Z` | `2026-12-21T12:00:00.000Z`: the last day; may be missing |
 * | `google`  | `2026-12-20`               | `2026-12-22`: the day after the last day             |
 * | `invite`  | `2026-12-20T00:00:00.000Z` | `2026-12-22T00:00:00.000Z`: the day after the last day |
 * | `form`    | `2026-12-20`, or the storage value | the last day, in either shape                |
 *
 * Storage keeps the date at UTC noon so that no time zone moves it to another day. The date of an
 * all-day value is always its first ten characters, never its instant. An empty end reads as no
 * end, which is also how a form asks to clear a stored end.
 *
 * Client-safe and pure: no I/O, no clock, no local time zone.
 */

export type CalendarSpanEncoding = "storage" | "google" | "invite" | "form";

/** Where a span is going. Albarque's own items may omit the end; Google events and intake drafts need one. */
export type CalendarSpanDestination = "albarque" | "google" | "draft";

/** An event's start and end as some encoding writes them. */
export type CalendarSpanValue = { startsAt: string; endsAt?: string | null; allDay?: boolean };

/** All-day dates are `YYYY-MM-DD`. `lastDate` is inclusive and null when the value had no end. */
export type AllDayCalendarSpan = { allDay: true; startDate: string; lastDate: string | null };
/** Instants as given. `end` is exclusive and null when the value had no end. */
export type TimedCalendarSpan = { allDay: false; start: string; end: string | null };
export type CalendarTimeSpan = AllDayCalendarSpan | TimedCalendarSpan;

/**
 * Why a span cannot go to a destination. A missing required end is reported before anything else;
 * `out_of_order` means a timed end is not after its start, or an all-day end falls before its start.
 */
export type CalendarSpanProblem = "missing_end" | "invalid_start" | "invalid_end" | "out_of_order";

const EXCLUSIVE_END: Record<CalendarSpanEncoding, boolean> = { storage: false, google: true, invite: true, form: false };
const END_REQUIRED: Record<CalendarSpanDestination, boolean> = { albarque: false, google: true, draft: true };
const DATE_CARRIER: Record<CalendarSpanEncoding, string> = { storage: "T12:00:00.000Z", google: "", invite: "T00:00:00.000Z", form: "" };

/** The calendar date of an all-day value in any encoding. */
export function calendarDate(value: string) {
  return value.slice(0, 10);
}

/** Moves an all-day value's date by whole days. Throws a RangeError for an unreadable date. */
export function addCalendarDays(value: string, days: number) {
  const date = new Date(calendarDate(value));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/**
 * The storage value for an event boundary. An all-day date moves to the UTC-noon carrier, so the
 * supplied date survives timestamptz's offset conversion; instants pass through.
 */
export function calendarStorageTimestamp(value: string, allDay?: boolean): string;
export function calendarStorageTimestamp(value: string | undefined, allDay?: boolean): string | undefined;
export function calendarStorageTimestamp(value: string | undefined, allDay?: boolean) {
  return value && allDay ? calendarDate(value) + DATE_CARRIER.storage : value;
}

/**
 * Reads a value written in `encoding`. Exclusive all-day ends become the inclusive last date, which
 * throws a RangeError when that end is not a date.
 */
export function readCalendarSpan(value: CalendarSpanValue & { allDay: true }, encoding: CalendarSpanEncoding): AllDayCalendarSpan;
export function readCalendarSpan(value: CalendarSpanValue, encoding: CalendarSpanEncoding): CalendarTimeSpan;
export function readCalendarSpan(value: CalendarSpanValue, encoding: CalendarSpanEncoding): CalendarTimeSpan {
  const end = value.endsAt || null;
  if (!value.allDay) return { allDay: false, start: value.startsAt, end };
  const lastDate = end === null ? null : EXCLUSIVE_END[encoding] ? addCalendarDays(end, -1) : calendarDate(end);
  return { allDay: true, startDate: calendarDate(value.startsAt), lastDate };
}

/** A span as one encoding writes it. Google's end is never missing. */
export type WrittenCalendarSpan = { startsAt: string; endsAt: string | null };
export type WrittenGoogleCalendarSpan = { startsAt: string; endsAt: string };

/**
 * Writes a span in `encoding`. Google always receives an end: a span without one lasts one day, or
 * no time. An invitation's all-day span without an end lasts one day, as RFC 5545 reads a DATE
 * start alone. Storage and forms keep a missing end missing. Forms receive bare dates.
 */
export function writeCalendarSpan(span: CalendarTimeSpan, encoding: "google"): WrittenGoogleCalendarSpan;
export function writeCalendarSpan(span: CalendarTimeSpan, encoding: CalendarSpanEncoding): WrittenCalendarSpan;
export function writeCalendarSpan(span: CalendarTimeSpan, encoding: CalendarSpanEncoding): WrittenCalendarSpan {
  if (!span.allDay) return { startsAt: span.start, endsAt: encoding === "google" ? span.end ?? span.start : span.end };
  const carry = (date: string) => date + DATE_CARRIER[encoding];
  const lastDate = span.lastDate ?? (EXCLUSIVE_END[encoding] ? span.startDate : null);
  const endDate = lastDate === null ? null : EXCLUSIVE_END[encoding] ? addCalendarDays(lastDate, 1) : lastDate;
  return { startsAt: carry(span.startDate), endsAt: endDate === null ? null : carry(endDate) };
}

/** Reads a value in one encoding and writes it in another. */
export function convertCalendarSpan(value: CalendarSpanValue, from: CalendarSpanEncoding, to: "google"): WrittenGoogleCalendarSpan;
export function convertCalendarSpan(value: CalendarSpanValue, from: CalendarSpanEncoding, to: CalendarSpanEncoding): WrittenCalendarSpan;
export function convertCalendarSpan(value: CalendarSpanValue, from: CalendarSpanEncoding, to: CalendarSpanEncoding): WrittenCalendarSpan {
  return writeCalendarSpan(readCalendarSpan(value, from), to);
}

/**
 * Why `value`, written in `encoding`, cannot go to `destination`, or null when it can. An all-day
 * span may end on its start date. Dates and instants are read with Date.parse, so this judges order
 * and readability, not a strict format.
 */
export function calendarSpanProblem(
  value: CalendarSpanValue,
  destination: CalendarSpanDestination,
  encoding: CalendarSpanEncoding = "storage",
): CalendarSpanProblem | null {
  if (!value.endsAt && END_REQUIRED[destination]) return "missing_end";
  const allDay = Boolean(value.allDay);
  const instant = (boundary: string) => Date.parse(allDay ? calendarDate(boundary) : boundary);
  const start = instant(value.startsAt);
  if (!Number.isFinite(start)) return "invalid_start";
  if (!value.endsAt) return null;
  const end = instant(value.endsAt);
  if (!Number.isFinite(end)) return "invalid_end";
  const ordered = allDay && !EXCLUSIVE_END[encoding] ? end >= start : end > start;
  return ordered ? null : "out_of_order";
}
