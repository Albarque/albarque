import { type CalendarTimeMeaning } from "./calendar-time-meaning";
export type ReviewOccurrence = CalendarTimeMeaning & {
  id: string;
  title: string;
  startsAt: string;
  endsAt?: string;
  location?: string;
  seriesId?: string;
  organizer?: string;
  organizerSelf?: boolean;
};
