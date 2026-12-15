type CalendarOccurrence = { title: string; startsAt: string; endsAt?: string; location?: string; allDay?: boolean };
export const calendarTitle = (value: string) => value.normalize("NFKC").toLowerCase().replace(/['’]s\b/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
export function sameProposedOccurrence(
  proposed: CalendarOccurrence & { icalUid?: string },
  saved: CalendarOccurrence & { icalUid?: string },
) { return false; }
