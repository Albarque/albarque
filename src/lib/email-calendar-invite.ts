/**
 * The calendar invite card's model (email client gaps, step 7b).
 *
 * Client-safe: no server-only imports. The server builds `EmailCalendarInviteView` from stored
 * `email_calendar_invites` rows; the card formats it in the reader's locale and time zone.
 */

export type EmailCalendarInviteResponse = "accepted" | "tentative" | "declined" | "needs_action" | "delegated";
export type EmailCalendarInviteView = {
  id: string;
  messageId: string;
  /** iCalendar UID; the seam for the calendar copy check (7c) and RSVP (7d). */
  icalUid: string;
  /** Set when this row changes one occurrence of a recurring series. */
  recurrenceId: string | null;
  sequence: number;
  /** The invitation revision displayed on the card, required when responding. */
  revision?: string;
  /** A CANCEL message, or an event whose STATUS is CANCELLED. */
  cancelled: boolean;
  title: string | null;
  /** UTC ISO instant. For all-day events this is 00:00 UTC of the start date. */
  startsAt: string;
  /** UTC ISO instant; for all-day events the exclusive end date at 00:00 UTC. */
  endsAt: string | null;
  allDay: boolean;
  /** The organizer's IANA zone when the file named one this runtime knows. */
  organizerTimeZone: string | null;
  rrule: string | null;
  location: string | null;
  /** Always an https URL. */
  conferenceUrl: string | null;
  organizer: { email: string | null; name: string | null } | null;
  /** The receiving mailbox's own attendee entry; null when the mailbox is not on the guest list. */
  attendee: { email: string; name: string | null } | null;
  /** The stored response of `attendee`; null when there is no attendee entry. */
  response: EmailCalendarInviteResponse | null;
  /**
   * Null when Accept, Maybe and Decline are offered; otherwise why not (step 7d). Optional so
   * older servers and the sample transport, which do not report it, show no buttons.
   */
  responseUnavailable?: InviteResponseUnavailableReason | null;
  /** Whether the event is on the user's calendar already (Albarque or Google). */
  calendar?: InviteCalendarPresence;
  /** Other timed events on the user's calendars that overlap this one. */
  clashes?: InviteClash[];
};
/** The three answers the card offers; iTIP ACCEPTED, TENTATIVE and DECLINED. */
export type CalendarInviteRsvp = "accepted" | "tentative" | "declined";
export type InviteResponseUnavailableReason =
  | "cancelled"
  | "not_invited"
  | "no_organizer"
  | "organizer"
  | "ended"
  | "no_account"
  | "account_unavailable"
  | "read_only";
export type InviteCalendarPresence =
  /** `calendarItemId` is the Albarque item when there is one; Google copies are read-only here. */
  | { state: "present"; source: "albarque" | "google"; calendarItemId?: string }
  | { state: "absent" }
  /** Google Calendar could not be read; the card says nothing about the calendar. */
  | { state: "unknown" };
export type InviteClash = { title: string; startsAt: string; endsAt: string | null; allDay: boolean };
const CALENDAR_TYPES = new Set(["text/calendar", "application/ics", "text/x-vcalendar"]);
/** True for an iCalendar part (by MIME type or a `.ics` file name). */
export function isCalendarAttachment(attachment: { contentType?: string | null; filename?: string | null }) {
  const type = attachment.contentType?.split(";", 1)[0]?.trim().toLowerCase();
  return Boolean(type && CALENDAR_TYPES.has(type)) || /\.ics$/i.test(attachment.filename ?? "");
}
const RESPONSES: Record<string, EmailCalendarInviteResponse> = {
  ACCEPTED: "accepted",
  TENTATIVE: "tentative",
  DECLINED: "declined",
  "NEEDS-ACTION": "needs_action",
  DELEGATED: "delegated",
};
/** Maps an iCalendar PARTSTAT to the card's response. Unknown or missing values count as unanswered. */
export function inviteResponse(partstat: string | null | undefined): EmailCalendarInviteResponse {
  return RESPONSES[partstat?.trim().toUpperCase() ?? ""] ?? "needs_action";
}
/** The IANA zone name, when this runtime recognises it; otherwise null. */
export function knownTimeZone(value: string | null | undefined): string | null {
  const zone = value?.trim();
  if (!zone || zone.length > 200) return null;
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: zone }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}
export function safeConferenceUrl(value: string | null | undefined): string | null {
  const text = value?.trim();
  if (!text || text.length > 2000) return null;
  try {
    const url = new URL(text);
    return url.protocol === "https:" && url.hostname ? url.toString() : null;
  } catch {
    return null;
  }
}
export type InviteRecurrence = {
  frequency: "daily" | "weekly" | "monthly" | "yearly";
  interval: number;
  /** Weekday numbers, 0 = Sunday, in week order. Only for weekly rules. */
  weekdays: number[];
  count: number | null;
  /** YYYY-MM-DD of the last possible occurrence. */
  until: string | null;
};
const FREQUENCIES: Record<string, InviteRecurrence["frequency"]> = {
  DAILY: "daily", WEEKLY: "weekly", MONTHLY: "monthly", YEARLY: "yearly",
};
const WEEKDAYS: Record<string, number> = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
/**
 * Reads the parts of an RRULE the card can say in words. Returns null for a rule it cannot
 * describe faithfully (sub-daily frequency, positional BYDAY such as "2TU", BYSETPOS and so on);
 * the card then says only that the event repeats.
 */
export function parseInviteRecurrence(rrule: string | null | undefined): InviteRecurrence | null {
  if (!rrule) return null;
  const parts = new Map<string, string>();
  for (const part of rrule.replace(/^RRULE:/i, "").split(";")) {
    const [key, value] = part.split("=");
    if (key && value !== undefined) parts.set(key.trim().toUpperCase(), value.trim().toUpperCase());
  }
  const frequency = FREQUENCIES[parts.get("FREQ") ?? ""];
  if (!frequency) return null;
  for (const key of parts.keys()) {
    if (!["FREQ", "INTERVAL", "BYDAY", "COUNT", "UNTIL", "WKST"].includes(key)) {
      // BYMONTHDAY on a monthly rule repeats the start date, which the plain wording already says.
      if (!(key === "BYMONTHDAY" && frequency === "monthly")) return null;
    }
  }
  const interval = parts.has("INTERVAL") ? Number(parts.get("INTERVAL")) : 1;
  if (!Number.isSafeInteger(interval) || interval < 1 || interval > 999) return null;
  let weekdays: number[] = [];
  if (parts.has("BYDAY")) {
    if (frequency !== "weekly") return null;
    const days = parts.get("BYDAY")!.split(",").map(day => WEEKDAYS[day]);
    if (days.some(day => day === undefined)) return null;
    weekdays = [...new Set(days)].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
  }
  const count = parts.has("COUNT") ? Number(parts.get("COUNT")) : null;
  if (count !== null && (!Number.isSafeInteger(count) || count < 1)) return null;
  const untilMatch = parts.get("UNTIL")?.match(/^(\d{4})(\d{2})(\d{2})/);
  const until = untilMatch ? `${untilMatch[1]}-${untilMatch[2]}-${untilMatch[3]}` : null;
  if (parts.has("UNTIL") && !until) return null;
  return { frequency, interval, weekdays, count, until };
}
/** The UTC date part of an all-day instant. */
function allDayDate(iso: string) {
  return iso.slice(0, 10);
}
/**
 * The inclusive last date of an all-day event. DTEND is exclusive; a missing or non-advancing end
 * means a one-day event.
 */
export function allDayLastDate(startsAt: string, endsAt: string | null) {
  const start = allDayDate(startsAt);
  if (!endsAt) return start;
  const last = new Date(Date.parse(`${allDayDate(endsAt)}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  return last > start ? last : start;
}
function dateAtNoonUtc(date: string) {
  return new Date(`${date}T12:00:00Z`);
}
/** The event's date and time range in `timeZone`, for the card's main line. */
export function formatInviteWhen(
  invite: Pick<EmailCalendarInviteView, "startsAt" | "endsAt" | "allDay">,
  locale: string,
  timeZone?: string,
): string {
  if (invite.allDay) {
    // All-day dates are calendar dates, not instants: format them in UTC so no zone shifts them.
    const format = new Intl.DateTimeFormat(locale, { dateStyle: "full", timeZone: "UTC" });
    const start = allDayDate(invite.startsAt);
    const last = allDayLastDate(invite.startsAt, invite.endsAt);
    return last === start ? format.format(dateAtNoonUtc(start)) : format.formatRange(dateAtNoonUtc(start), dateAtNoonUtc(last));
  }
  const start = new Date(invite.startsAt);
  const end = invite.endsAt ? new Date(invite.endsAt) : null;
  const format = new Intl.DateTimeFormat(locale, {
    dateStyle: "full", timeStyle: "short", ...(timeZone ? { timeZone } : {}),
  });
  if (!end || !(end.getTime() > start.getTime())) return format.format(start);
  return format.formatRange(start, end);
}
/** The short zone name (for example "GMT+9" or "PST") at the event's start. */
export function timeZoneLabel(instant: string, locale: string, timeZone?: string) {
  const parts = new Intl.DateTimeFormat(locale, {
    timeZoneName: "short", ...(timeZone ? { timeZone } : {}),
  }).formatToParts(new Date(instant));
  return parts.find(part => part.type === "timeZoneName")?.value ?? timeZone ?? "";
}
/**
 * True when the organizer's zone shows a different wall clock from the reader's at the start
 * instant. Two names for the same offset (Asia/Tokyo and Asia/Seoul) count as the same zone.
 */
export function organizerZoneDiffers(instant: string, organizerTimeZone: string | null, readerTimeZone: string) {
  if (!organizerTimeZone || organizerTimeZone === readerTimeZone) return false;
  const wall = (zone: string) => new Intl.DateTimeFormat("en-US", {
    timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(new Date(instant));
  try {
    return wall(organizerTimeZone) !== wall(readerTimeZone);
  } catch {
    return false;
  }
}
/** Localised weekday names in rule order, e.g. ["Tuesday", "Thursday"]. */
export function weekdayNames(weekdays: number[], locale: string) {
  const format = new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: "UTC" });
  // 2026-11-01 is a Sunday.
  return weekdays.map(day => format.format(new Date(Date.UTC(2026, 10, 1 + day, 12))));
}
export function formatInviteDate(date: string, locale: string) {
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(dateAtNoonUtc(date));
}
