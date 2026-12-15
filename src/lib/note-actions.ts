import { cleanTimeZone } from "./extensions/records";
import { zonedDateTimeISO } from "./proactive-actions";
export type NoteAction =
  | { kind: "task"; title: string; date: string }
  | { kind: "event"; title: string; start: string; end: string; timeZone: string; location: string };
function day(value: string) {
  return /^[1-9]\d{3}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value;
}
export function eventTimes(event: Extract<NoteAction, { kind: "event" }>) {
  const startsAt = zonedDateTimeISO(event.start, event.timeZone);
  const endsAt = zonedDateTimeISO(event.end, event.timeZone) || undefined;
  return { startsAt, endsAt };
}
// A model can leave the start open for review. Approval always needs a real local time.
export function parseNoteAction(value: unknown, approving: boolean): NoteAction | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const v = value as Record<string, unknown>;
  if (Object.values(v).some(s => typeof s !== "string" || /[\0\r\n]/.test(s) || s.length > 240)) return;
  const keys = Object.keys(v).sort().join(",");
  const title = (v.title as string | undefined)?.trim();
  if (!title) return;
  if (v.kind === "task" && keys === "date,kind,title") {
    const date = v.date as string;
    if (!date || day(date)) return { kind: "task", title, date };
  }
  if (v.kind !== "event" || keys !== "end,kind,location,start,timeZone,title") return;
  const timeZone = cleanTimeZone(v.timeZone);
  const start = v.start as string, end = v.end as string;
  if (!timeZone || (approving && !start) || [start, end].some(s => s && !/^[1-9]\d{3}-\d{2}-\d{2}T\d\d:\d\d$/.test(s))) return;
  const event = { kind: "event" as const, title, start, end, timeZone, location: (v.location as string).trim() };
  try {
    const { startsAt, endsAt } = eventTimes(event);
    if (endsAt && startsAt && endsAt <= startsAt) return;
  } catch { return; }
  return event;
}
