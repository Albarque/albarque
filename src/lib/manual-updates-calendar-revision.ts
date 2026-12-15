type CalendarOccurrence = { title: string; startsAt: string; endsAt?: string; location?: string; allDay?: boolean };
export const calendarTitle = (value: string) => value.normalize("NFKC").toLowerCase().replace(/['’]s\b/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

const genericTitleWords = new Set(["a", "an", "the", "at", "for", "in", "of", "with", "appointment", "booking", "reservation"]);

function words(value = "") {
  return new Set(calendarTitle(value).split(" ").filter(word => word && !genericTitleWords.has(word)));
}

function includesAll(words: Set<string>, other: Set<string>) {
  return [...other].every(word => words.has(word));
}

export function sameProposedOccurrence(
  proposed: CalendarOccurrence & { icalUid?: string },
  saved: CalendarOccurrence & { icalUid?: string },
) {
  const sameDayKind = Boolean(proposed.allDay) === Boolean(saved.allDay);
  const start = Date.parse(proposed.startsAt);
  if (!sameDayKind || !Number.isFinite(start) || start !== Date.parse(saved.startsAt)) return false;
  if (proposed.icalUid && saved.icalUid) return proposed.icalUid === saved.icalUid;

  const proposedLocation = words(proposed.location);
  const savedLocation = words(saved.location);
  if (proposedLocation.size && savedLocation.size &&
      !includesAll(proposedLocation, savedLocation) && !includesAll(savedLocation, proposedLocation)) return false;

  if (proposed.endsAt && saved.endsAt && Date.parse(proposed.endsAt) !== Date.parse(saved.endsAt)) return false;
  const title = calendarTitle(proposed.title);
  if (title && title === calendarTitle(saved.title)) return true;
  if (proposed.allDay) return false;

  const proposedTitle = words(proposed.title);
  const savedTitle = words(saved.title);
  if (proposedTitle.size < 2 || !includesAll(savedTitle, proposedTitle)) return false;

  // Require the shared title to identify both a venue and what is booked there.
  const venue = [...proposedTitle].filter(word => word.length >= 3 && (proposedLocation.has(word) || savedLocation.has(word)));
  return venue.length > 0 && [...proposedTitle].some(word => !proposedLocation.has(word) && !savedLocation.has(word));
}
