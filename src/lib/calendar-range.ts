/** All-day dates are inclusive. Timed ranges compare instants, including across midnight. */
export function validCalendarRange(startsAt: string, endsAt?: string | null, allDay = false) {
  const instant = (date: string) => Date.parse(allDay ? date.slice(0, 10) : date);
  const start = instant(startsAt);
  if (!Number.isFinite(start)) return false;
  if (!endsAt) return true;
  return allDay ? instant(endsAt) >= start : instant(endsAt) > start;
}

export class InvalidCalendarRange extends Error {
  constructor() {
    super("Check the event start and end.");
  }
}
