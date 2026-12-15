import type { TodayCalendarEvent } from "./today-model";
export type ScheduleDay = "today" | "tomorrow";
/** All-day commitments remain on Today through local midnight. */
export function defaultScheduleDay(events: TodayCalendarEvent[], now: Date, ready = true): ScheduleDay {
  if (!ready || now.getHours() < 19) return "today";
  const remaining = events.some(event => {
    if (event.allDay) return true;
    const start = Date.parse(event.startsAt);
    const end = event.endsAt ? Date.parse(event.endsAt) : Number.NaN;
    // Without a valid duration, retain an event until its start time.
    return (Number.isFinite(end) && end > start ? end : start) > now.getTime();
  });
  return remaining ? "today" : "tomorrow";
}
