import { convertCalendarSpan } from "@/lib/calendar-time-span";
export type CalendarSyncItem = {
  id: string; title: string; kind: string; starts_at: string; ends_at: string | null;
  all_day: boolean; location: string | null; notes: string; color_id: string | null;
  reminder_minutes: number | null; external_event_id: string | null;
};
/** A complete replacement of the fields Albarque owns, even over PATCH.
 * Empty values explicitly undo a previously synchronized value. */
export function googleCalendarPayload(item: CalendarSyncItem, colorId: string) {
  // A stored item without an end lasts one day, or no time, in Google.
  const time = convertCalendarSpan({ startsAt: item.starts_at, endsAt: item.ends_at, allDay: item.all_day }, "storage", "google");
  return {
    summary: item.title,
    transparency: item.kind === "deadline" ? "transparent" : "opaque",
    description: item.notes ?? "",
    location: item.location ?? "",
    colorId,
    reminders: item.reminder_minutes == null ? { useDefault: false, overrides: [] } : {
      useDefault: false, overrides: [{ method: "popup", minutes: item.reminder_minutes }],
    },
    start: item.all_day ? { date: time.startsAt } : { dateTime: time.startsAt },
    end: item.all_day ? { date: time.endsAt } : { dateTime: time.endsAt },
    extendedProperties: { private: { albarqueCalendarItemId: item.id } },
  };
}
