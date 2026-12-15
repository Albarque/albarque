export type CalendarSyncItem = {
  id: string; title: string; kind: string; starts_at: string; ends_at: string | null;
  all_day: boolean; location: string | null; notes: string; color_id: string | null;
  reminder_minutes: number | null; external_event_id: string | null;
};
export function allDayGoogleEndDate(value: string) {
  const date = new Date(value);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}
/** A complete replacement of the fields Albarque owns, even over PATCH.
 * Empty values explicitly undo a previously synchronized value. */
export function googleCalendarPayload(item: CalendarSyncItem, colorId: string) {
  return {
    summary: item.title,
    transparency: item.kind === "deadline" ? "transparent" : "opaque",
    description: item.notes ?? "",
    location: item.location ?? "",
    colorId,
    reminders: item.reminder_minutes == null ? { useDefault: false, overrides: [] } : {
      useDefault: false, overrides: [{ method: "popup", minutes: item.reminder_minutes }],
    },
    start: item.all_day ? { date: item.starts_at.slice(0, 10) } : { dateTime: item.starts_at },
    end: item.all_day ? { date: allDayGoogleEndDate(item.ends_at ?? item.starts_at) } : { dateTime: item.ends_at ?? item.starts_at },
    extendedProperties: { private: { albarqueCalendarItemId: item.id } },
  };
}
