type CalendarOccurrence = { title: string; startsAt: string; endsAt?: string; location?: string; allDay?: boolean };
export const calendarTitle = (value: string) => value.normalize("NFKC").toLowerCase().replace(/['’]s\b/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

const genericTitleWords = new Set(["a", "an", "the", "at", "for", "in", "of", "with", "appointment", "booking", "reservation"]);

function words(value = "") {
  return new Set(calendarTitle(value).split(" ").filter(word => word && !genericTitleWords.has(word)));
}

function includesAll(words: Set<string>, other: Set<string>) {
  return [...other].every(word => words.has(word));
}

function sameBooking(proposed: CalendarOccurrence, saved: CalendarOccurrence) {
  if (proposed.allDay || !proposed.endsAt || !saved.endsAt) return false;
  const proposedLocation = words(proposed.location);
  const savedLocation = words(saved.location);
  const proposedTitle = words(proposed.title);
  const savedTitle = words(saved.title);
  if (proposedTitle.size < 2 || !includesAll(savedTitle, proposedTitle)) return false;

  // Require the shared title to identify both a venue and what is booked there.
  const venue = [...proposedTitle].filter(word => word.length >= 3 && (proposedLocation.has(word) || savedLocation.has(word)));
  return venue.length > 0 && [...proposedTitle].some(word => !proposedLocation.has(word) && !savedLocation.has(word));
}

export function sameProposedOccurrence(
  proposed: CalendarOccurrence & { icalUid?: string },
  saved: CalendarOccurrence & { icalUid?: string },
) {
  const sameDayKind = Boolean(proposed.allDay) === Boolean(saved.allDay);
  const start = Date.parse(proposed.startsAt);
  if (!sameDayKind || !Number.isFinite(start) || start !== Date.parse(saved.startsAt)) return false;
  if (proposed.endsAt && Date.parse(proposed.endsAt) !== Date.parse(saved.endsAt ?? "")) return false;
  const venue = (location = "") => calendarTitle(location).replace(/^room /, "");
  const a = venue(proposed.location), b = venue(saved.location);
  if (a && b && a !== b) return false;
  if (proposed.icalUid && saved.icalUid) return proposed.icalUid === saved.icalUid;
  const title = calendarTitle(proposed.title);
  return Boolean(title && title === calendarTitle(saved.title)) || sameBooking(proposed, saved);
}
