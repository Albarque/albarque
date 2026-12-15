"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import { notifyContextualReviewChanged } from "@/lib/contextual-review-events";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { proactiveMutationData, type ProactiveAction } from "@/lib/proactive-actions";
import type { Prepared } from "@/lib/update-actions-client";
type Suggestion = { action: ProactiveAction; prepared?: Prepared; error?: string };
const mutationOf = (p: Prepared) => p.packet?.mutations.find(m => m.id === p.action.mutationId);
function selectable(p: Prepared, kind: "task" | "calendar") {
  const mutation = mutationOf(p);
  if (p.action.state !== "review" || p.sourceChanged || p.packet?.conflicts?.length ||
      p.dependencies?.length || p.internalDependencies?.length) return false;
  if (kind === "task") return mutation?.kind === "create_task";
  if (mutation?.kind !== "create_calendar_item" && mutation?.kind !== "update_calendar_item") return false;
  const data = proactiveMutationData(mutation);
  return Boolean(data.allDay || Date.parse(String(data.endsAt)) > Date.parse(String(data.startsAt)));
}
function calendarTime(startsAt: unknown, endsAt: unknown, timeZone: string, locale: string, allDay?: unknown) {
  const start = new Date(String(startsAt));
  const end = new Date(String(endsAt));
  if (!Number.isFinite(start.getTime())) return "";
  const format = new Intl.DateTimeFormat(locale, {
    timeZone: allDay ? "UTC" : timeZone, weekday: "short", month: "short", day: "numeric",
    ...(allDay ? {} : { hour: "numeric", minute: "2-digit" }),
  });
  return !allDay && end > start ? format.formatRange(start, end) : format.format(start);
}
export function SuggestedTodosReview({ kind = "task", actions, eventId, onCancel, onReview, onChanged, onDone, onBusyChange }: {
  kind?: "task" | "calendar"; actions: ProactiveAction[]; eventId: string; onCancel: () => void; onReview: (a: ProactiveAction) => void;
  onChanged: () => Promise<void>; onDone: () => void; onBusyChange: (busy: boolean) => void;
}) {
  const { updateActions } = useProductTransport();
  const t = useTranslations("managerConversation.updates.actions");
  const locale = useLocale();
  const calendar = kind === "calendar";
  // Keep this review's list stable while the parent refreshes after partial success.
  const [initialActions] = useState(actions);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [added, setAdded] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const saving = useRef(false);
  const prepare = useCallback(async (actionId: string, signal?: AbortSignal): Promise<Prepared> => {
    const response = await updateActions.prepare(eventId, actionId, signal);
    if (!response.ok) throw new Error(response.error ?? t("error"));
    return response.value;
  }, [eventId, t, updateActions]);
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      const rows: Suggestion[] = [];
      for (const action of initialActions) {
        try { rows.push({ action, prepared: await prepare(action.id, controller.signal) }); }
        catch (e) { if (controller.signal.aborted) return; rows.push({ action, error: e instanceof Error ? e.message : t("error") }); }
      }
      if (calendar) rows.sort((left, right) => {
        const start = (row: Suggestion) => {
          const mutation = row.prepared && mutationOf(row.prepared);
          return mutation ? Date.parse(String(proactiveMutationData(mutation).startsAt)) || Infinity : Infinity;
        };
        return start(left) - start(right);
      });
      if (!controller.signal.aborted) { setSuggestions(rows); setLoading(false); }
    })();
    return () => controller.abort();
  }, [calendar, initialActions, prepare, t]);

  async function addSelected() {
    if (saving.current || !selected.length) return;
    saving.current = true; setBusy(true); onBusyChange(true); setError("");
    let changed = false;
    try {
      for (const id of selected) {
        const original = suggestions.find(s => s.action.id === id)?.prepared;
        const fresh = await prepare(id);
        // Refresh the shared packet revision after each save, while preserving exactly what was reviewed.
        if (!original || !selectable(fresh, kind) || JSON.stringify(mutationOf(original)) !== JSON.stringify(mutationOf(fresh)) || JSON.stringify(original.calendarPrevious) !== JSON.stringify(fresh.calendarPrevious) || JSON.stringify(original.calendarConflicts) !== JSON.stringify(fresh.calendarConflicts)) throw new Error(t(calendar ? "calendarChanged" : "todosChanged"));
        const response = await updateActions.confirm(eventId, { actionId: id, expectedUpdatedAt: fresh.packet!.updatedAt, fields: {} });
        if (!response.ok) throw new Error(response.error ?? t("error"));
        const payload = response.value;
        changed = true;
        setAdded(current => [...current, id]);
        setSelected(current => current.filter(value => value !== id));
        notifyContextualReviewChanged();
        if (payload.calendarSync?.some((outcome: {status: string}) => outcome.status === "failed")) throw new Error(t("syncFailed"));
      }
      await onChanged(); onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("error"));
      if (changed) await onChanged().catch(() => {});
    } finally { saving.current = false; setBusy(false); onBusyChange(false); }
  }

  return <div className="updates-action-form">
    <div className="updates-review-main">
      <p>{t(calendar ? "chooseCalendar" : "chooseTodos")}</p>
      {loading ? <p role="status">{t("loading")}</p> : <div className="updates-todo-suggestions">
        {suggestions.map(({ action, prepared, error: rowError }) => {
          const done = added.includes(action.id) || prepared?.action.state === "saved";
          const canSelect = prepared && selectable(prepared, kind) && !done;
          const data = prepared && mutationOf(prepared) ? proactiveMutationData(mutationOf(prepared)!) : {};
          const timeZone = prepared?.timeZone ?? "UTC";
          const previous = prepared?.calendarPrevious;
          const evidence = prepared && mutationOf(prepared)?.evidence;
          return <div className="updates-todo-suggestion" key={action.id}>
            <label><input type="checkbox" checked={selected.includes(action.id)} disabled={busy || !canSelect} onChange={e => setSelected(current => e.target.checked ? [...current, action.id] : current.filter(id => id !== action.id))}/><span>{String(data.title ?? action.title)}</span></label>
            {data.deadlineDate || data.dueAt ? <p className="quiet">{t("fields.dueAt")}: {String(data.deadlineDate ?? data.dueAt)}</p> : null}
            {calendar && data.startsAt ? <>
              <p>{t(action.operation === "update" ? "update.calendar" : "add.calendar")} · {calendarTime(data.startsAt, data.endsAt, timeZone, locale, data.allDay)}</p>
              {previous ? <p className="quiet">{t("previousCalendarTime")} {calendarTime(previous.starts_at, previous.ends_at, timeZone, locale, data.allDay)} {previous.location}</p> : null}
              {data.location ? <p>{String(data.location)}</p> : null}
              {prepared?.calendarConflicts?.length ? <div className="quiet">
                <p>{t("calendarOverlaps")}</p>
                <ul>{prepared.calendarConflicts.map(event => <li key={event.id}>{event.title} · {calendarTime(event.starts_at, event.ends_at, timeZone, locale)}</li>)}</ul>
              </div> : null}
              {data.notes ? <p>{String(data.notes)}</p> : null}
              {prepared && mutationOf(prepared)?.reason ? <p className="quiet">{mutationOf(prepared)?.reason}</p> : null}
              {evidence?.length ? <details><summary>{t("evidence")}</summary>{evidence.map(quote => <blockquote key={quote}>{quote}</blockquote>)}</details> : null}
            </> : null}
            {done ? <p role="status">{t(calendar ? "saved" : "todoAdded")}</p> : !canSelect ? <><p className="quiet">{rowError ?? t(calendar ? "calendarNeedsReview" : "todoNeedsReview")}</p><button type="button" className="om-button om-button-secondary" disabled={busy} onClick={() => onReview(action)}>{t("reviewTodoDetails")}</button></> : null}
          </div>;
        })}
      </div>}
      {error ? <p role="alert">{error}</p> : null}
    </div>
    <footer className="updates-review-footer"><button type="button" className="om-button om-button-secondary" disabled={busy} onClick={onCancel}>{t("cancel")}</button><button type="button" className="om-button om-button-primary" disabled={loading || busy || !selected.length} onClick={() => void addSelected()}>{busy ? t("saving") : t(calendar ? "saveSelectedCalendar" : "addSelectedTodos", { count: selected.length })}</button></footer>
  </div>;
}
