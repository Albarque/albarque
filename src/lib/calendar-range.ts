import { calendarSpanProblem } from "./calendar-time-span";

/** All-day dates are inclusive. Timed ranges compare instants, including across midnight. */
export function validCalendarRange(startsAt: string, endsAt?: string | null, allDay = false) {
  return calendarSpanProblem({ startsAt, endsAt, allDay }, "albarque") === null;
}

export class InvalidCalendarRange extends Error {
  constructor() {
    super("Check the event start and end.");
  }
}
