import type { WorkspaceCalendarItemDraft } from "./types";
export const CALENDAR_INTAKE_MAX_IMAGES = 3;
export const CALENDAR_INTAKE_IMAGE_BYTES = 900_000;
export type CalendarIntakeMessage = { role: "user" | "assistant"; content: string };
export type CalendarIntakeImage = { name: string; dataUrl: string };
export type CalendarIntakeDraft = {
  title: string; startsAt: string | null; endsAt: string | null; allDay: boolean;
  location: string; notes: string; categoryId: string | null; reminderMinutes?: number;
};
export type CalendarIntakeResult = { reply: string; drafts: CalendarIntakeDraft[]; awaitingConfirmation?: boolean };
export function calendarDraftReady(draft: CalendarIntakeDraft) {
  return Boolean(draft.title.trim() && draft.startsAt && draft.endsAt);
}
/** A type-derived color is saved with the event; explicit user color choices win. */
export function calendarDraftItem(draft: CalendarIntakeDraft, colorId: string): WorkspaceCalendarItemDraft {
  if (!calendarDraftReady(draft)) throw new Error("Complete the event title, date and time first.");
  return { title: draft.title, kind: "other", startsAt: draft.allDay ? draft.startsAt + "T12:00:00.000Z" : draft.startsAt!, endsAt: draft.allDay ? draft.endsAt + "T12:00:00.000Z" : draft.endsAt!, allDay: draft.allDay, location: draft.location || undefined, notes: draft.notes || undefined, colorId, ...(draft.reminderMinutes !== undefined ? { reminderMinutes: draft.reminderMinutes } : {}) };
}
