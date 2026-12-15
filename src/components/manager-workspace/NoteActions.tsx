"use client";
import { useId, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { CalendarDays } from "lucide-react";
import { parseNoteAction, type NoteAction } from "@/lib/note-actions";
import { isLibraryNote } from "@/lib/knowledge-library";
import type { Note, WorkspaceCalendarItem, WorkspaceTask } from "@/lib/types";
export function NoteActionReview({ action, disabled, onDismiss, onApprove }: {
  action: NoteAction; disabled: boolean; onDismiss: () => void; onApprove: (draft: NoteAction) => void;
}) {
  const t = useTranslations("livingNotes");
  const [draft, setDraft] = useState(action);
  const zones = useId();
  const valid = parseNoteAction(draft, true);
  return <div className="om-note-change om-note-action">
    <strong>{t(draft.kind === "task" ? "reviewTask" : "reviewEvent")}</strong>
    <label>{t("title")}<input className="om-input" maxLength={240} disabled={disabled}
      value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })} /></label>
    {draft.kind === "task" ? <label>{t("dueDate")}<input className="om-input" type="date" disabled={disabled}
      value={draft.date} onChange={e => setDraft({ ...draft, date: e.target.value })} /></label> : <>
      <label>{t("zone")}<input className="om-input" list={zones} maxLength={64} disabled={disabled}
        value={draft.timeZone} onChange={e => setDraft({ ...draft, timeZone: e.target.value })} /></label>
      <datalist id={zones}>{Intl.supportedValuesOf?.("timeZone").map(zone => <option key={zone} value={zone} />)}</datalist>
      {(["start","end"] as const).map(key => <label key={key}>{t(key)}
        <input className="om-input" type="datetime-local" disabled={disabled} value={draft[key]}
          onChange={e => setDraft({ ...draft, [key]: e.target.value })} />
      </label>)}
      <label>{t("location")}<input className="om-input" maxLength={240} disabled={disabled}
        value={draft.location} onChange={e => setDraft({ ...draft, location: e.target.value })} /></label>
    </>}
    {!valid && <small role="alert">{t(draft.kind === "task" ? "invalidTask" : "invalidEvent")}</small>}
    <small className="quiet">{t("workspaceOnly")}</small>
    <div className="om-note-ai-actions">
      <button type="button" className="om-button om-button-secondary" disabled={disabled} onClick={onDismiss}>{t("dismiss")}</button>
      <button type="button" className="om-button om-button-primary" disabled={disabled || !valid}
        onClick={() => valid && onApprove(valid)}>{t(draft.kind === "task" ? "createTask" : "createEvent")}</button>
    </div>
  </div>;
}
export function NoteLinkedItems({ noteId, dirty, tasks, events, onToggle }: {
  noteId: string; dirty?: boolean; tasks: WorkspaceTask[]; events: WorkspaceCalendarItem[];
  onToggle: (task: WorkspaceTask) => Promise<unknown>;
}) {
  const t = useTranslations("livingNotes");
  const locale = useLocale();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const fromNote = (item: WorkspaceTask | WorkspaceCalendarItem) => item.sourceType === "note" && item.sourceId === noteId;
  const todos = tasks.filter(task => fromNote(task) && task.status !== "dismissed");
  const calendar = events.filter(fromNote);
  if (!todos.length && !calendar.length) return null;
  async function toggle(task: WorkspaceTask) {
    setBusy(true); setFailed(false);
    try { await onToggle(task); }
    catch { setFailed(true); }
    finally { setBusy(false); }
  }
  return <section className="om-note-linked" aria-label={t("items")}>
    <strong>{t("items")}</strong>
    {todos.map(task => <label key={task.id}>
      <input type="checkbox" disabled={busy} checked={task.status === "done"} onChange={() => void toggle(task)} />
      <span dir="auto">{task.status === "done" ? <s>{task.title}</s> : task.title}</span>
      {task.deadlineDate && <time className="quiet" dateTime={task.deadlineDate}>{task.deadlineDate}</time>}
    </label>)}
    {failed && <small role="alert">{t("toggleFailed")}</small>}
    {dirty && calendar.length > 0 && <small className="quiet">{t("saveFirst")}</small>}
    {calendar.map(event => <a key={event.id} aria-disabled={dirty || undefined}
      href={dirty ? undefined : `/${locale}/calendar?itemId=${encodeURIComponent(event.id)}`}>
      <CalendarDays size={16} aria-hidden />
      <span dir="auto">{event.title}</span>
      <time className="quiet" dateTime={event.startsAt}>{event.allDay ? event.startsAt.slice(0, 10)
        : new Date(event.startsAt).toLocaleString(locale, {
          year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short",
        })}</time>
    </a>)}
  </section>;
}
export function SourceNoteLink({ item, notes }: {
  item?: Pick<WorkspaceTask | WorkspaceCalendarItem, "sourceId" | "sourceType">; notes?: Note[];
}) {
  const locale = useLocale();
  const t = useTranslations("livingNotes");
  if (item?.sourceType !== "note" || !item.sourceId) return null;
  // Today and Calendar can open before the deferred note library loads.
  const available = !notes || notes.some(row => row.id === item.sourceId && row.trustState !== "archived" && isLibraryNote(row));
  return available ? <a className="om-button om-button-secondary" href={`/${locale}/knowledge?view=notes&note=${encodeURIComponent(item.sourceId)}`}>
    {t("openSource")}
  </a> : <p className="quiet">{t("sourceUnavailable")}</p>;
}
