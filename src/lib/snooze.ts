/**
 * Shared snooze times for mail and approvals. Every preset uses the viewer's
 * local timezone (the browser's, on the client), including DST transitions.
 */
export const snoozePresets = ["later_today", "tomorrow", "next_monday"] as const;
export type SnoozePreset = (typeof snoozePresets)[number];
export type SnoozeChoice = SnoozePreset | "custom";
/** A snooze may end at most this far ahead; the server enforces the same bound. */
export const SNOOZE_MAX_MS = 365 * 24 * 60 * 60 * 1000;
export function snoozePresetTime(preset: SnoozePreset, now = new Date()): string {
  const next = new Date(now);
  if (preset === "later_today") {
    // Three hours ahead, rounded to the nearest whole hour.
    next.setTime(now.getTime() + 3 * 60 * 60 * 1000);
    if (next.getMinutes() >= 30) next.setHours(next.getHours() + 1);
    next.setMinutes(0, 0, 0);
    return next.toISOString();
  }
  if (preset === "tomorrow") {
    next.setDate(next.getDate() + 1);
  } else {
    // The next Monday after today; on a Monday, the following week's.
    const daysAhead = ((8 - next.getDay()) % 7) || 7;
    next.setDate(next.getDate() + daysAhead);
  }
  next.setHours(9, 0, 0, 0);
  return next.toISOString();
}
/** The value of a `datetime-local` input as an ISO time, or null when empty or invalid. */
export function snoozeCustomTime(local: string): string | null {
  if (!local) return null;
  const parsed = new Date(local);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}
/** The chosen time, or null when it is missing, past or more than a year ahead. */
export function snoozeChoiceTime(choice: SnoozeChoice, customLocal: string, now = new Date()): string | null {
  const until = choice === "custom" ? snoozeCustomTime(customLocal) : snoozePresetTime(choice, now);
  return validSnoozeUntil(until, now.getTime());
}
export function validSnoozeUntil(value: unknown, now = Date.now()): string | null {
  if (typeof value !== "string" || !value) return null;
  const time = Date.parse(value);
  if (!Number.isFinite(time) || time <= now || time > now + SNOOZE_MAX_MS) return null;
  return new Date(time).toISOString();
}
/** "Tue 09:00" within the coming week, otherwise a short date with the time. */
export function snoozeReturnLabel(until: string, locale: string, now = new Date()): string {
  const date = new Date(until);
  if (Number.isNaN(date.getTime())) return "";
  const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hour12: false }).format(date);
  const sameDay = date.toDateString() === now.toDateString();
  if (sameDay) return time;
  const withinWeek = date.getTime() - now.getTime() < 6 * 24 * 60 * 60 * 1000;
  const day = new Intl.DateTimeFormat(locale, withinWeek ? { weekday: "short" } : { month: "short", day: "numeric" }).format(date);
  return `${day} ${time}`;
}
export function isSnoozed(snoozedUntil: string | undefined, now = Date.now()): boolean {
  if (!snoozedUntil) return false;
  const time = Date.parse(snoozedUntil);
  return Number.isFinite(time) && time > now;
}
