import { type BookedTravelOccurrence } from "@/lib/manual-booked-travel-occurrence";
import { sameProposedOccurrence } from "@/lib/manual-updates-calendar-revision";
import type { ProposedWorkspaceMutation } from "@/lib/types";

export function matchesExistingCalendarItem(
  mutation: ProposedWorkspaceMutation,
  events: (BookedTravelOccurrence & { icalUid?: string })[],
  _timeZone?: string,
) {
  return mutation.kind === "create_calendar_item" &&
    events.some(item => sameProposedOccurrence(mutation.calendarItem, item));
}
