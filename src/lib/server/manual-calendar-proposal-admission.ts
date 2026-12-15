import { type BookedTravelOccurrence } from "@/lib/manual-booked-travel-occurrence";
import type { ProposedWorkspaceMutation } from "@/lib/types";
export function matchesExistingCalendarItem(mutation: ProposedWorkspaceMutation, events: (BookedTravelOccurrence & { icalUid?: string })[], timeZone?: string) { return mutation.kind === "create_calendar_item" && events.some(item => item.title === mutation.calendarItem.title && item.startsAt === mutation.calendarItem.startsAt); }
