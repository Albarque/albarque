import { calendarContainsOccurrence, type MatchableOccurrence } from "@/lib/calendar-occurrence-match";
import type { ProposedWorkspaceMutation } from "@/lib/types";

/** Approval and supersede ask the same occurrence matcher as Today. */
export function matchesExistingCalendarItem(
  mutation: ProposedWorkspaceMutation,
  events: MatchableOccurrence[],
  timeZone?: string,
) {
  return mutation.kind === "create_calendar_item" && calendarContainsOccurrence(events, mutation.calendarItem, timeZone);
}
