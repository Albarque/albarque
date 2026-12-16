import { calendarTitle, sameProposedOccurrence } from "./updates-calendar-revision";
import { sameBookedTravelOccurrence } from "./booked-travel-occurrence";

/**
 * The occurrence matcher answers one question for every caller: is this occurrence already on
 * the user's calendar? Today, approval admission and supersede all ask it, so a matching rule
 * changes in one place.
 */
export type MatchableOccurrence = Parameters<typeof sameProposedOccurrence>[0] & { eventType?: string };

/** A calendar event as read from a source, with the flags that decide whether it counts. */
export type CalendarSourceEvent = MatchableOccurrence & { declined?: boolean; seriesId?: string };

/**
 * Which events count as "already on the calendar". An event the user declined is not a booking,
 * and one instance of a recurring series is not evidence of a one-off occurrence.
 */
export function matchableCalendarEvents<T extends CalendarSourceEvent>(events: readonly T[]): T[] {
  return events.filter(event => !event.declined && !event.seriesId);
}

function sameRoomAndBuilding(left = "", right = "") {
  const parts = (location: string) => {
    const text = calendarTitle(location);
    const room = text.match(/\broom \d\w*\b/)?.[0];
    const building = text.match(/\bbuilding \d+\b/)?.[0];
    if (!room || !building) return;
    const qualifiers = text.replace(room, "").replace(building, "").split(" ").filter(word => word && word !== "of");
    return { room, building, qualifiers };
  };
  const a = parts(left), b = parts(right);
  if (!a || !b || a.room !== b.room || a.building !== b.building) return false;
  // One description may add a campus or floor. Two different campuses are not a match.
  return a.qualifiers.every(word => b.qualifiers.includes(word)) || b.qualifiers.every(word => a.qualifiers.includes(word));
}

const bareDate = /^\d{4}-\d{2}-\d{2}$/;
const dayMs = 86_400_000;

function utcDay(value: string) {
  if (bareDate.test(value)) return value;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString().slice(0, 10) : undefined;
}

function addDays(day: string, days: number) {
  return new Date(Date.parse(day) + days * dayMs).toISOString().slice(0, 10);
}

/**
 * The dates an all-day occurrence covers, with an inclusive last date. All-day values arrive in
 * different shapes: storage keeps each date at UTC noon with an inclusive end, Google sends bare
 * dates with an exclusive end, and invitations use UTC midnight with an exclusive end. A bare end
 * is exclusive only on the calendar side, where bare dates come from Google; a proposal's bare
 * end is its last day.
 */
function allDayRun(occurrence: MatchableOccurrence, bareEndIsExclusive: boolean) {
  const first = utcDay(occurrence.startsAt);
  if (!first) return undefined;
  if (!occurrence.endsAt) return { first, last: undefined };
  const endDay = utcDay(occurrence.endsAt);
  if (!endDay) return undefined;
  const exclusive = bareDate.test(occurrence.endsAt) ? bareEndIsExclusive : Date.parse(occurrence.endsAt) % dayMs === 0;
  return { first, last: exclusive && endDay > first ? addDays(endDay, -1) : endDay };
}

/** Both all-day and covering the same dates. A calendar event with no end covers its first day. */
function sameAllDayDates(candidate: MatchableOccurrence, existing: MatchableOccurrence) {
  const proposed = allDayRun(candidate, false), saved = allDayRun(existing, true);
  if (!proposed || !saved || proposed.first !== saved.first) return undefined;
  if (proposed.last && proposed.last !== (saved.last ?? saved.first)) return undefined;
  return { first: proposed.first, last: saved.last ?? saved.first };
}

function sameSlot(left: MatchableOccurrence, right: MatchableOccurrence) {
  if (Boolean(left.allDay) !== Boolean(right.allDay)) return false;
  if (left.allDay) return Boolean(sameAllDayDates(left, right));
  return Date.parse(left.startsAt) === Date.parse(right.startsAt) &&
    (!left.endsAt || Date.parse(left.endsAt) === Date.parse(right.endsAt ?? ""));
}

/**
 * For two all-day occurrences on the same dates, the same pair written in one shape, so a rule
 * that compares raw start and end values sees them as the same slot.
 */
function inOneShape(candidate: MatchableOccurrence, existing: MatchableOccurrence): [MatchableOccurrence, MatchableOccurrence] {
  const dates = candidate.allDay && existing.allDay ? sameAllDayDates(candidate, existing) : undefined;
  if (!dates) return [candidate, existing];
  return [
    { ...candidate, startsAt: dates.first, endsAt: candidate.endsAt ? dates.last : undefined },
    { ...existing, startsAt: dates.first, endsAt: dates.last },
  ];
}

/** True when `candidate` is the same occurrence as `existing`. An invitation ID, when both have one, decides. */
export function sameCalendarOccurrence(candidate: MatchableOccurrence, existing: MatchableOccurrence, timeZone?: string) {
  if (sameProposedOccurrence(...inOneShape(candidate, existing))) return true;
  if (candidate.icalUid && existing.icalUid) return false;
  if ((!candidate.location || !existing.location || calendarTitle(candidate.location) === calendarTitle(existing.location)) &&
      sameBookedTravelOccurrence(candidate, existing, timeZone)) return true;
  // Reordered titles still match for an identified room and building.
  if (!sameSlot(candidate, existing)) return false;
  const proposedTitle = calendarTitle(candidate.title).split(" ").filter(token => token.length > 2);
  const savedTitle = new Set(calendarTitle(existing.title).split(" "));
  return proposedTitle.length >= 3 && proposedTitle.every(token => savedTitle.has(token)) &&
    sameRoomAndBuilding(candidate.location, existing.location);
}

/** True when any event in `calendar` is the same occurrence as `candidate`. */
export function calendarContainsOccurrence(calendar: readonly MatchableOccurrence[], candidate: MatchableOccurrence, timeZone?: string) {
  return calendar.some(existing => sameCalendarOccurrence(candidate, existing, timeZone));
}

function occurrenceDateKey(startsAt: string): string | undefined {
  if (/^\d{4}-\d{2}-\d{2}(?:$|T.*[+-]\d{2}:\d{2}$)/.test(startsAt)) return startsAt.slice(0, 10);
  const parsed = new Date(startsAt);
  if (Number.isNaN(parsed.getTime())) return undefined;
  return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, "0")}-${String(parsed.getDate()).padStart(2, "0")}`;
}

/**
 * Groups variants of one proposed occurrence (timed or all-day, with or without an end) by title and
 * local date. Two invitations with different IDs never share a group, even with the same title and day.
 */
export function occurrenceGroupKey(occurrence: { title?: string; startsAt?: string; icalUid?: string }): string | undefined {
  if (!occurrence.title || !occurrence.startsAt) return undefined;
  const title = calendarTitle(occurrence.title);
  const date = occurrenceDateKey(occurrence.startsAt);
  if (!title || !date) return undefined;
  return occurrence.icalUid ? `${title}::${date}::${occurrence.icalUid}` : `${title}::${date}`;
}
