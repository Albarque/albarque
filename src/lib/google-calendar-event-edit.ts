export type GoogleCalendarEventEdit = {
  etag: string;
  title: string;
  startsAt: string;
  endsAt: string;
  allDay: boolean;
  location: string;
  notes: string;
  recurring: boolean;
};
export type GoogleCalendarEventChanges = {
  etag: string;
  title?: string;
  location?: string;
  notes?: string;
  schedule?: { startsAt: string; endsAt: string };
};
