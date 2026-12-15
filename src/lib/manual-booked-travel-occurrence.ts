export type BookedTravelOccurrence = {
  title: string;
  startsAt: string;
  endsAt?: string;
  location?: string;
  allDay?: boolean;
  eventType?: string;
};
export function sameBookedTravelOccurrence(a: BookedTravelOccurrence, b: BookedTravelOccurrence, timeZone?: string) { return false; }
