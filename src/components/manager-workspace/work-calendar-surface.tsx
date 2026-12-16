"use client";
import { calendarSpanProblem, calendarStorageTimestamp, convertCalendarSpan } from "@/lib/calendar-time-span";
import { WorkspacePageHeader } from "./page-header";
import { useProductTransport } from "@/lib/product-transport/context";
import { localizedCopy } from "@/lib/preferences";
import { ChevronLeft, ChevronRight, MapPin, Plus, X } from "lucide-react";
import { CalendarSuggestionAction } from "@/components/today/RecordSuggestionAction";
import { CalendarColorSchemePanel } from "./calendar-color-scheme-panel";
import { CalendarLayerMarks, CalendarLayerPreview, CalendarLayerToggles, useCalendarLayers, type CalendarLayerMark } from "./calendar-extension-layers";
import { calendarSchemePreset, resolveCalendarSchemeEvent, resolveAlbarqueCalendarColor, type CalendarCategory, type CalendarScheme, type CalendarSchemeEvent, type SavedCalendarScheme } from "@/lib/calendar-scheme";
import Link from "next/link";
import { useRef, useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { navigateClient, useClientSearchParams } from "@/lib/client-navigation";
import { DEFAULT_GOOGLE_EVENT_COLORS, type GoogleCalendarColorOption } from "@/lib/google-calendar-colors";
import { ApiError } from "@/lib/api/client";
import type { GoogleCalendarEventChanges, GoogleCalendarEventEdit } from "@/lib/google-calendar-event-edit";
import type { WorkspaceCalendarItem, WorkspaceCalendarItemDraft, WorkspaceTask } from "@/lib/types";
export type CalendarEventFormValue = {
  title: string;
  startsAt: string;
  endsAt: string;
  allDay: boolean;
  location: string;
  notes: string;
  colorId: string;
  reminderMinutes: string;
};
type GoogleCalendarEvent = {
  id: string;
  title: string;
  startsAt: string;
  endsAt?: string;
  allDay: boolean;
  location?: string;
  displayColor: string;
  htmlLink?: string;
  albarqueEvent: boolean;
  canEdit?: boolean;
};
type DisplayCalendarEvent = (WorkspaceCalendarItem & { external: false }) | (GoogleCalendarEvent & { kind: "other"; external: true }) | { id: string; title: string; kind: "task"; startsAt: string; allDay: true; external: "task" } | { id: string; title: string; kind: "other"; startsAt: string; allDay: true; external: "relationship"; relationshipId: string };
export type CalendarRelationshipFollowUp = { id: string; title: string; date: string };
type GoogleCalendarState = { connected: boolean; reauthRequired: boolean; eventColors: GoogleCalendarColorOption[]; events: GoogleCalendarEvent[] };
type CalendarSegment = { event: DisplayCalendarEvent; startColumn: number; endColumn: number; lane: number };
type CalendarWeek = { days: Date[]; segments: CalendarSegment[]; moreByDay: number[] };
type Props = {
  items: WorkspaceCalendarItem[];
  /** Active tasks without any date; shown as local today-only task markers. */
  undatedTasks?: WorkspaceTask[];
  editor: ReactNode | ((eventColors: GoogleCalendarColorOption[], scheme: CalendarScheme) => ReactNode);
  onCreate?: () => void;
  onSaveDraft?: (item: WorkspaceCalendarItemDraft) => Promise<void>;
  onEdit: (item: WorkspaceCalendarItem) => void;
  relationshipFollowUps?: CalendarRelationshipFollowUp[];
};
export function WorkCalendarSurface({ items, undatedTasks = [], editor, onCreate = () => undefined, onSaveDraft, onEdit, relationshipFollowUps = [] }: Props) {
  const { calendarApi } = useProductTransport();
  const [colorScheme, setColorScheme] = useState<SavedCalendarScheme>({ scheme: calendarSchemePreset("simple"), version: null, legacyVersion: null, source: "default" });
  const t = useTranslations("route.calendar");
  const tShared = useTranslations("route.calendar.weekdays");
  const locale = useLocale();
  const [cursor, setCursor] = useState(() => startOfMonth(new Date()));
  const [selectedDay, setSelectedDay] = useState(() => new Date());
  const [compactCalendar, setCompactCalendar] = useState(
    () => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(max-width: 680px)").matches
  );
  const [showEditor, setShowEditor] = useState(false);
  const [editorVersion, setEditorVersion] = useState(0);
  const [google, setGoogle] = useState<GoogleCalendarState>({ connected: false, reauthRequired: false, eventColors: DEFAULT_GOOGLE_EVENT_COLORS, events: [] });
  const [onlyAlbarque, setOnlyAlbarque] = useState(false);
  const [selectedGoogleEvent, setSelectedGoogleEvent] = useState<GoogleCalendarEvent | null>(null);
  const [googleRevision, setGoogleRevision] = useState(0);
  const searchParams = useClientSearchParams(useSearchParams());
  const requestedItemId = searchParams.get("itemId");
  const requestedGoogleId = searchParams.get("googleEvent");
  const requestedDate = searchParams.get("date");

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return undefined;
    const media = window.matchMedia("(max-width: 680px)");
    const update = () => setCompactCalendar(media.matches);
    update();
    media.addEventListener?.("change", update);
    return () => media.removeEventListener?.("change", update);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const from = startOfMonth(cursor).toISOString(); const to = startOfMonth(addMonths(cursor, 1)).toISOString();
    calendarApi.listGoogleCalendarEvents(from, to, controller.signal)
      .then((value) => {
        if (controller.signal.aborted || !value) return;
        setGoogle({
          connected: value.connected === true,
          reauthRequired: value.reauthRequired === true,
          eventColors: Array.isArray(value.eventColors) && value.eventColors.length ? value.eventColors : DEFAULT_GOOGLE_EVENT_COLORS,
          events: Array.isArray(value.events) ? value.events : []
        });
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [cursor, googleRevision, calendarApi]);

  function onGoogleSaved(id: string) {
    setSelectedGoogleEvent((current) => current?.id === id ? null : current);
    setGoogleRevision((revision) => revision + 1);
  }

  const todayMarker = new Date();
  const todayDate = `${todayMarker.getFullYear()}-${String(todayMarker.getMonth() + 1).padStart(2, "0")}-${String(todayMarker.getDate()).padStart(2, "0")}`;
  const displayEvents: DisplayCalendarEvent[] = useMemo(() => [
    ...items.map((item) => ({ ...item, external: false as const })),
    ...undatedTasks.map((task) => ({
      id: `task:${task.id}`,
      title: task.title,
      kind: "task" as const,
      startsAt: `${todayDate}T00:00:00`,
      allDay: true as const,
      external: "task" as const
    })),
    ...relationshipFollowUps.map(followUp => ({
      id: `relationship:${followUp.id}`,
      title: followUp.title,
      kind: "other" as const,
      startsAt: followUp.date,
      allDay: true as const,
      external: "relationship" as const,
      relationshipId: followUp.id,
    })),
    ...google.events
      .filter((event) => !event.albarqueEvent && !onlyAlbarque)
      .map((event) => ({ ...event, id: "google:" + event.id, kind: "other" as const, external: true as const }))
  ], [google.events, items, onlyAlbarque, todayDate, undatedTasks, relationshipFollowUps]);
  const days = useMemo(() => monthDays(cursor), [cursor]);
  const weeks = useMemo(() => buildCalendarWeeks(days, displayEvents), [days, displayEvents]);
  const extensionLayers = useCalendarLayers(days[0], days[days.length - 1], locale);
  const [layerPreview, setLayerPreview] = useState<CalendarLayerMark | null>(null);
  const openLayerMark = useCallback((mark: CalendarLayerMark) => { setSelectedGoogleEvent(null); setShowEditor(false); setLayerPreview(mark); }, [setLayerPreview]);
  const title = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" }).format(cursor);

  // The phone agenda lists the selected day, so keep that day inside the month on screen:
  // today in the current month, otherwise the 1st.
  function showMonth(month: Date) {
    setCursor(month);
    const now = new Date();
    setSelectedDay(month.getFullYear() === now.getFullYear() && month.getMonth() === now.getMonth() ? now : month);
  }

  function startNewEvent() {
    onCreate();
    setSelectedGoogleEvent(null);
    setShowEditor(true);
    setEditorVersion((version) => version + 1);
  }

  const openEvent = useCallback((item: DisplayCalendarEvent) => {
    if (item.external === "relationship") {
      setSelectedGoogleEvent(null);
      setShowEditor(false);
      navigateClient(`/relationships/${encodeURIComponent(item.relationshipId)}`);
      return;
    }
    if (item.external === "task") {
      setSelectedGoogleEvent(null);
      setShowEditor(false);
      return;
    }
    if (item.external) {
      setSelectedGoogleEvent(item);
      setShowEditor(false);
      return;
    }
    setEditorVersion((version) => version + 1);
    onEdit(item);
    setSelectedGoogleEvent(null);
    setShowEditor(true);
  }, [onEdit]);

  const linkedEvent = requestedItemId
    ? displayEvents.find(event => event.external === false && event.id === requestedItemId)
    : requestedGoogleId ? displayEvents.find(event => event.external === true && event.id === "google:" + requestedGoogleId) : undefined;
  const linkKey = JSON.stringify([requestedItemId, requestedGoogleId, requestedDate, linkedEvent?.id]);
  const [handledLink, setHandledLink] = useState<string>();
  if (linkKey !== handledLink) {
    setHandledLink(linkKey);
    if (requestedGoogleId) setOnlyAlbarque(false);
    const date = linkedEvent ? calendarDate(linkedEvent.startsAt, linkedEvent.allDay === true)
      : requestedDate ? calendarDate(requestedDate, /^\d{4}-\d{2}-\d{2}$/.test(requestedDate)) : null;
    if (date) setCursor(startOfMonth(date));
    if (linkedEvent) {
      setSelectedGoogleEvent(linkedEvent.external === true ? linkedEvent : null);
      setShowEditor(linkedEvent.external === false);
      if (linkedEvent.external === false) setEditorVersion(version => version + 1);
    }
  }
  const lastOpenedLink = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!linkedEvent) { lastOpenedLink.current = undefined; return; }
    if (lastOpenedLink.current === linkKey) return;
    lastOpenedLink.current = linkKey;
    if (linkedEvent.external === false) onEdit(linkedEvent);
    const next = new URLSearchParams(searchParams.toString());
    next.delete("itemId");
    next.delete("googleEvent");
    next.delete("date");
    navigateClient(`/calendar${next.size ? `?${next}` : ""}`, { replace: true });
  }, [linkKey, linkedEvent, onEdit, searchParams]);

  const selectedMatch = selectedGoogleEvent ? resolveCalendarSchemeEvent({ id: selectedGoogleEvent.id, title: selectedGoogleEvent.title, sourceColor: selectedGoogleEvent.displayColor }, colorScheme.scheme, google.eventColors) : null;
  const externalCount = google.events.filter((event) => !event.albarqueEvent).length;
  const selectedDayEvents = useMemo(() => {
    if (!compactCalendar) return [];
    return displayEvents.filter((event) => {
      const range = displayRange(event);
      if (!range) return false;
      return compareCalendarDays(selectedDay, range.start) >= 0 && compareCalendarDays(selectedDay, range.end) <= 0;
    });
  }, [compactCalendar, displayEvents, selectedDay]);
  const selectedDayHeading = useMemo(() => {
    return selectedDay.toLocaleDateString(locale, { weekday: "short", month: "short", day: "numeric" });
  }, [locale, selectedDay]);
  return (
    <section data-guide-panel="calendar" className="om-work-calendar" aria-label={t("ariaLabel")}>
      <WorkspacePageHeader className="om-work-calendar-header" eyebrow={t("eyebrow")}
        title={`${title} · ${t("albarqueEvents", { count: items.length })}`}
        actions={<>
          <button className="om-button om-button-secondary" type="button" aria-label={t("previousMonth")} onClick={() => showMonth(addMonths(cursor, -1))}><ChevronLeft size={16} /></button>
          <button className="om-button om-button-secondary" type="button" onClick={() => { const now = new Date(); setCursor(startOfMonth(now)); setSelectedDay(now); }}>{t("today")}</button>
          <button className="om-button om-button-secondary" type="button" aria-label={t("nextMonth")} onClick={() => showMonth(addMonths(cursor, 1))}><ChevronRight size={16} /></button>
          <button className="om-button om-button-secondary" type="button" onClick={startNewEvent}><Plus size={16} /> {t("addEvent")}</button>
        </>} />
      <div className="om-work-calendar-layout">
        <div className={"om-month-grid" + (compactCalendar ? " is-compact" : "")} role="grid" aria-label={title}>
          {(["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const).map((day) => <div className="om-month-weekday" key={day}>{tShared(day)}</div>)}
          {weeks.map((week, weekIndex) => <div className="om-month-week" role="row" key={week.days[0]?.toISOString()}>
            {week.days.map((day, dayIndex) => {
              const today = sameCalendarDay(day, new Date());
              const isSelected = compactCalendar && sameCalendarDay(day, selectedDay);
              const more = week.moreByDay[dayIndex] ?? 0;
              const className = "om-month-day" + (day.getMonth() !== cursor.getMonth() ? " is-outside" : "") + (today ? " is-today" : "") + (isSelected ? " is-selected" : "");
              if (compactCalendar) {
                // Phones: the month is a date picker. Event titles do not fit in a seventh of
                // the screen, so each day shows colored dots and the agenda below lists the day.
                const daySegments = week.segments.filter((segment) => segment.startColumn <= dayIndex && dayIndex <= segment.endColumn);
                const dateLabel = day.toLocaleDateString(locale, { weekday: "long", month: "long", day: "numeric" });
                return <div className={className} role="gridcell" key={day.toISOString()} aria-selected={isSelected}>
                  <button type="button" className="om-month-day-button" aria-pressed={isSelected}
                    aria-label={daySegments.length ? `${dateLabel}, ${t("dayEventCount", { count: daySegments.length })}` : dateLabel}
                    onClick={() => setSelectedDay(day)}>
                    <span className="om-month-day-number">{day.getDate()}</span>
                    <span className="om-month-day-dots" aria-hidden="true">
                      {extensionLayers.marksFor(day).map((mark) => <span key={mark.extensionId} className="om-month-day-layer">{mark.icon || "📝"}</span>)}
                      {daySegments.slice(0, 3).map((segment) => {
                        const match = segment.event.external === false
                          ? resolveAlbarqueCalendarColor(schemeEvent(segment.event), colorScheme.scheme, google.eventColors)
                          : resolveCalendarSchemeEvent(schemeEvent(segment.event), colorScheme.scheme, google.eventColors);
                        return <span key={segment.event.id} className={"om-month-day-dot om-month-day-dot-" + segment.event.kind} style={match.displayColor ? { backgroundColor: match.displayColor } : undefined} />;
                      })}
                      {daySegments.length > 3 ? <span className="om-month-day-dot-more">+{daySegments.length - 3}</span> : null}
                    </span>
                  </button>
                </div>;
              }
              return <div
                className={className}
                role="gridcell"
                key={day.toISOString()}
              >
                <span className="om-month-day-number">{day.getDate()}</span>
                <CalendarLayerMarks marks={extensionLayers.marksFor(day)} onOpen={openLayerMark} locale={locale} />
                {more ? <span className="om-month-more">{t("more", { count: more })}</span> : null}
              </div>;
            })}
            {compactCalendar ? null : <div className="om-month-week-events" aria-label={t("weekEvents", { week: weekIndex + 1 })}>
              {week.segments.filter((segment) => segment.lane < 3).map((segment) => {
                const match = segment.event.external === false
                  ? resolveAlbarqueCalendarColor(schemeEvent(segment.event), colorScheme.scheme, google.eventColors)
                  : resolveCalendarSchemeEvent(schemeEvent(segment.event), colorScheme.scheme, google.eventColors);
                const eventColor = match.displayColor;
                return <button className={"om-month-event om-month-event-" + segment.event.kind + (eventColor ? " om-month-event-colored" : "")} type="button" key={segment.event.id + "-" + weekIndex} onClick={() => openEvent(segment.event)} style={{ gridColumn: (segment.startColumn + 1) + " / " + (segment.endColumn + 2), gridRow: segment.lane + 1, ...(eventColor ? { "--om-calendar-event-color": eventColor } : {}) } as CSSProperties} title={segment.event.title + " — " + match.explanation}>{segment.event.title}</button>;
              })}
            </div>}
          </div>)}
        </div>
        {compactCalendar ? (
          <section className="om-calendar-mobile-agenda" aria-label={selectedDayHeading}>
            <div className="om-calendar-mobile-agenda-header">
              <strong>{selectedDayHeading}</strong>
              <button type="button" className="om-button om-button-secondary om-calendar-mobile-agenda-add" onClick={startNewEvent}>
                <Plus size={14} aria-hidden="true" /> {t("addEvent")}
              </button>
            </div>
            {extensionLayers.marksFor(selectedDay).map((mark) => (
              <button key={mark.extensionId} type="button" className="om-calendar-mobile-agenda-item om-calendar-mobile-agenda-layer" onClick={() => openLayerMark(mark)}>
                <span className="om-calendar-mobile-agenda-copy">
                  <span className="om-calendar-mobile-agenda-title">{mark.icon ? `${mark.icon} ` : ""}{mark.label}</span>
                  {mark.day.excerpt ? <span className="quiet om-calendar-mobile-agenda-meta">{mark.day.excerpt}</span> : null}
                </span>
              </button>
            ))}
            {selectedDayEvents.length === 0 && !extensionLayers.marksFor(selectedDay).length ? (
              <p className="quiet om-calendar-mobile-agenda-empty">
                {localizedCopy(locale, "No events scheduled for this day.", "这一天暂无日程。", "この日の予定はありません。")}
              </p>
            ) : (
              <div className="om-calendar-mobile-agenda-list">
                {selectedDayEvents.map((event) => {
                  const match = event.external === false
                    ? resolveAlbarqueCalendarColor(schemeEvent(event), colorScheme.scheme, google.eventColors)
                    : resolveCalendarSchemeEvent(schemeEvent(event), colorScheme.scheme, google.eventColors);
                  const timeLabel = event.allDay === true
                    ? t("allDay")
                    : new Date(event.startsAt).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
                  const location = "location" in event && event.location ? event.location : "";
                  return (
                    <button key={event.id} type="button" className="om-calendar-mobile-agenda-item"
                      onClick={() => openEvent(event)} title={event.title + " — " + match.explanation}
                      style={match.displayColor ? { "--om-calendar-event-color": match.displayColor } as CSSProperties : undefined}>
                      <span className="om-calendar-mobile-agenda-copy">
                        <span className="om-calendar-mobile-agenda-title">{event.title}</span>
                        <span className="quiet om-calendar-mobile-agenda-meta">{location ? `${timeLabel} · ${location}` : timeLabel}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        ) : null}
        <aside className={"om-work-calendar-side" + (showEditor && !selectedGoogleEvent ? " is-editing" : "")}>
          <div className="om-calendar-connection">
            <strong>{t("calendarSync")}</strong>
            {google.connected
              ? <><p className="quiet">{t("externalEventsThisMonth", { count: externalCount })}</p><label className="om-calendar-filter"><input type="checkbox" checked={onlyAlbarque} onChange={(event) => setOnlyAlbarque(event.target.checked)} /> {t("showOnlyAlbarque")}</label></>
              : <><p className="quiet">{google.reauthRequired ? t("reconnectCalendar") : t("calendarReady")}</p><Link className="om-button om-button-secondary" href={"/settings/connectors/calendar" as never}>{t("connectCalendar")}</Link></>}
          </div>
          <CalendarLayerToggles layers={extensionLayers.layers} shown={extensionLayers.shown} toggle={extensionLayers.toggle} locale={locale} />
          {layerPreview && !selectedGoogleEvent && !showEditor ? <CalendarLayerPreview mark={layerPreview} onClose={() => setLayerPreview(null)} locale={locale} /> : selectedGoogleEvent ? <GoogleCalendarEventDetail key={selectedGoogleEvent.id} event={{ ...selectedGoogleEvent, displayColor: selectedMatch?.displayColor ?? selectedGoogleEvent.displayColor }} explanation={selectedMatch?.explanation} onClose={() => setSelectedGoogleEvent(null)} onSaved={() => onGoogleSaved(selectedGoogleEvent.id)} locale={locale} /> : showEditor ? <div className="om-calendar-editor om-calendar-local-editor" key={editorVersion}><button type="button" className="om-button om-button-secondary om-calendar-editor-close" aria-label={t("close")} onClick={() => setShowEditor(false)}><X size={16} aria-hidden="true" /></button>{typeof editor === "function" ? editor(google.eventColors, colorScheme.scheme) : editor}</div> : <p className="om-calendar-editor-hint">{t("editorHint")}</p>}
          <CalendarColorSchemePanel eventColors={google.eventColors} events={displayEvents.map(schemeEvent)} monthLabel={title} onSaved={setColorScheme} />
        </aside>
      </div>
    </section>
  );
}
function schemeEvent(event: DisplayCalendarEvent): CalendarSchemeEvent {
  const fallback = event.kind === "deadline" ? ["--red", "#9b3e3a"] : event.kind === "reminder" ? ["--amber", "#9a5b18"] : event.kind === "launch" ? ["--blue", "#285f83"] : event.kind === "task" ? ["--accent", "#2563eb"] : ["--green", "#17604d"];
  const sourceColor = event.external === false ? DEFAULT_GOOGLE_EVENT_COLORS.find(color => color.id === "10")!.background : event.external === true ? event.displayColor : (typeof document !== "undefined" ? getComputedStyle(document.documentElement).getPropertyValue(fallback[0]).trim() : "") || fallback[1];
  return { id: event.id, title: event.title, sourceColor, explicitColorId: event.external === false ? event.colorId : undefined };
}
function startOfMonth(date: Date) { return new Date(date.getFullYear(), date.getMonth(), 1); }
function addMonths(date: Date, amount: number) { return new Date(date.getFullYear(), date.getMonth() + amount, 1); }
function addCalendarDays(date: Date, amount: number) { return new Date(date.getFullYear(), date.getMonth(), date.getDate() + amount); }
function monthDays(month: Date) {
  const start = new Date(month.getFullYear(), month.getMonth(), 1 - month.getDay());
  return Array.from({ length: 42 }, (_, index) => addCalendarDays(start, index));
}
function calendarDate(value: string, allDay: boolean) {
  if (allDay) {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
    if (!match) return null;
    const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    return sameCalendarParts(date, Number(match[1]), Number(match[2]) - 1, Number(match[3])) ? date : null;
  }
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? new Date(date.getFullYear(), date.getMonth(), date.getDate()) : null;
}
function sameCalendarParts(date: Date, year: number, month: number, day: number) { return date.getFullYear() === year && date.getMonth() === month && date.getDate() === day; }
function calendarOrdinal(date: Date) { return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()); }
function compareCalendarDays(left: Date, right: Date) { return calendarOrdinal(left) - calendarOrdinal(right); }
function sameCalendarDay(left: Date, right: Date) { return compareCalendarDays(left, right) === 0; }
function isLocalMidnight(date: Date) { return date.getHours() === 0 && date.getMinutes() === 0 && date.getSeconds() === 0 && date.getMilliseconds() === 0; }
function displayRange(event: DisplayCalendarEvent) {
  const start = calendarDate(event.startsAt, Boolean(event.allDay));
  if (!start) return null;
  const endsAt = "endsAt" in event ? event.endsAt : undefined;
  if (!endsAt) return { start, end: start };
  if (event.allDay) {
    const endValue = calendarDate(endsAt, true);
    if (!endValue) return { start, end: start };
    const end = event.external === true ? addCalendarDays(endValue, -1) : endValue;
    return compareCalendarDays(end, start) >= 0 ? { start, end } : { start, end: start };
  }
  const startTime = new Date(event.startsAt); const endTime = new Date(endsAt);
  if (!Number.isFinite(startTime.getTime()) || !Number.isFinite(endTime.getTime()) || endTime <= startTime) return { start, end: start };
  const endDate = calendarDate(endsAt, false);
  if (!endDate) return { start, end: start };
  const end = isLocalMidnight(endTime) ? addCalendarDays(endDate, -1) : endDate;
  return compareCalendarDays(end, start) >= 0 ? { start, end } : { start, end: start };
}
function buildCalendarWeeks(days: Date[], events: DisplayCalendarEvent[]): CalendarWeek[] {
  return Array.from({ length: 6 }, (_, weekIndex) => {
    const weekDays = days.slice(weekIndex * 7, weekIndex * 7 + 7);
    const weekStart = weekDays[0]!; const weekEnd = weekDays[6]!;
    const segments = events.flatMap((event) => {
      const range = displayRange(event);
      if (!range || compareCalendarDays(range.end, weekStart) < 0 || compareCalendarDays(range.start, weekEnd) > 0) return [];
      const start = compareCalendarDays(range.start, weekStart) < 0 ? weekStart : range.start;
      const end = compareCalendarDays(range.end, weekEnd) > 0 ? weekEnd : range.end;
      return [{ event, startColumn: weekDays.findIndex((day) => sameCalendarDay(day, start)), endColumn: weekDays.findIndex((day) => sameCalendarDay(day, end)), lane: 0 }];
    }).sort((left, right) => left.startColumn - right.startColumn || right.endColumn - left.endColumn || left.event.title.localeCompare(right.event.title));
    const laneEnds: number[] = [];
    for (const segment of segments) {
      const openLane = laneEnds.findIndex((endColumn) => endColumn < segment.startColumn);
      segment.lane = openLane === -1 ? laneEnds.length : openLane;
      laneEnds[segment.lane] = segment.endColumn;
    }
    const moreByDay = Array.from({ length: 7 }, () => 0);
    for (const segment of segments.filter((segment) => segment.lane >= 3)) for (let day = segment.startColumn; day <= segment.endColumn; day += 1) moreByDay[day] += 1;
    return { days: weekDays, segments, moreByDay };
  });
}
function GoogleCalendarEventDetail({ event, onClose, onSaved, locale, explanation }: { event: GoogleCalendarEvent; onClose: () => void; onSaved: () => void; locale: string; explanation?: string }) {
  const t = useTranslations("route.calendar");
  const [editing, setEditing] = useState(false);
  return <section className="om-calendar-editor om-google-event-detail" aria-label={t("googleEventAriaLabel")}>
    {editing ? <ImportedGoogleEventEditor id={event.id.slice("google:".length)} onCancel={() => setEditing(false)} onSaved={onSaved} /> : <>
    <div className="om-calendar-editor-heading"><span className="om-calendar-color-dot" style={{ backgroundColor: event.displayColor || "#5f6368" }} /><strong>{event.title}</strong></div>{explanation && <p className="om-calendar-scheme-note">{explanation}</p>}
    <p className="quiet">{t("googleManaged")}</p>
    <p className="quiet">{formatEventDate(event, locale)}</p>
    {event.location ? <p className="quiet">{event.location}</p> : null}
    <div className="om-actions-row">
      <CalendarSuggestionAction id={event.id} />
      {event.canEdit ? <button type="button" className="om-button om-button-primary" onClick={() => setEditing(true)}>{t("editor.editTitle")}</button> : null}
      {event.htmlLink ? <a className={`om-button ${event.canEdit ? "om-button-secondary" : "om-button-primary"}`} href={event.htmlLink} target="_blank" rel="noreferrer">{t("editInGoogle")}</a> : null}
      <button type="button" className="om-button om-button-secondary" onClick={onClose}>{t("close")}</button>
    </div>
    </>}
  </section>;
}
function ImportedGoogleEventEditor({ id, onCancel, onSaved }: { id: string; onCancel: () => void; onSaved: () => void }) {
  const { calendarApi } = useProductTransport();
  const t = useTranslations("route.calendar");
  const [original, setOriginal] = useState<GoogleCalendarEventEdit | null>(null);
  const [draft, setDraft] = useState<CalendarEventFormValue | null>(null);
  const [error, setError] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    calendarApi.getImportedGoogleCalendarEvent(id, controller.signal).then((event) => {
      if (controller.signal.aborted) return;
      // The form displays an inclusive last day. Google returns an exclusive end date.
      const { endsAt } = convertCalendarSpan(event, "google", "form");
      const editable = { ...event, endsAt: endsAt ?? event.endsAt };
      setOriginal(editable);
      setDraft({ ...editable, colorId: "", reminderMinutes: "" });
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) setError(reason instanceof ApiError ? reason.status : 500);
    });
    return () => controller.abort();
  }, [id, calendarApi]);

  async function save() {
    if (!draft || !original || saving) return;
    const changes: GoogleCalendarEventChanges = { etag: original.etag };
    for (const field of ["title", "location", "notes"] as const) {
      if (draft[field] !== original[field]) changes[field] = draft[field];
    }
    // The server takes the form's bare dates and moves the last day to Google's exclusive end.
    const schedule = convertCalendarSpan(draft, "form", "form");
    const startsAt = schedule.startsAt, endsAt = schedule.endsAt ?? "";
    if (startsAt !== original.startsAt || endsAt !== original.endsAt) changes.schedule = { startsAt, endsAt };
    if (Object.keys(changes).length === 1) {
      onCancel();
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await calendarApi.updateImportedGoogleCalendarEvent(id, changes);
      onSaved();
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.status : 500);
      setSaving(false);
    }
  }

  const errors = { 400: "googleEditInvalid", 403: "googleEditDenied", 404: "googleEditMissing", 409: "googleEditConflict", 422: "googleEditReconnect" } as const;
  const blocked = error === 403 || error === 404 || error === 409 || error === 422;
  return <>
    {error && <p role="alert">{t(errors[error as keyof typeof errors] ?? "googleEditFailed")}</p>}
    {original?.recurring && <p className="quiet">{t("googleEditOccurrence")}</p>}
    {!draft && !error && <p role="status">{t("googleEditLoading")}</p>}
    {draft && <CalendarEventEditor editing googleEvent value={draft} disabled={saving || blocked}
      onChange={(field, value) => setDraft((current) => current && { ...current, [field]: value })}
      onSubmit={save} />}
    <div className="om-actions-row"><button type="button" className="om-button om-button-secondary" disabled={saving} onClick={onCancel}>{t("close")}</button></div>
  </>;
}
export function formatEventDate(event: Pick<GoogleCalendarEvent, "startsAt" | "endsAt" | "allDay">, locale: string) {
  if (event.allDay) {
    const start = calendarDate(event.startsAt, true);
    if (!start) return event.startsAt;
    const format = new Intl.DateTimeFormat(locale, { dateStyle: "full" });
    // Google all-day end dates are exclusive: a one-day event ends the next day.
    const endValue = event.endsAt ? calendarDate(event.endsAt, true) : null;
    const end = endValue ? addCalendarDays(endValue, -1) : null;
    return end && compareCalendarDays(end, start) > 0 ? format.formatRange(start, end) : format.format(start);
  }
  // Timed events keep their clock time: never reduce them to a calendar day here.
  const start = new Date(event.startsAt);
  if (!Number.isFinite(start.getTime())) return event.startsAt;
  const format = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  const end = event.endsAt ? new Date(event.endsAt) : null;
  return end && Number.isFinite(end.getTime()) && end > start ? format.formatRange(start, end) : format.format(start);
}
export function CalendarEventEditor({
  value,
  onChange,
  onSubmit,
  editing = false,
  submitLabel,
  typeCategories,
  eventColors = DEFAULT_GOOGLE_EVENT_COLORS,
  googleEvent = false,
  disabled = false
}: {
  value: CalendarEventFormValue;
  onChange: <Field extends keyof CalendarEventFormValue>(field: Field, value: CalendarEventFormValue[Field]) => void;
  onSubmit: () => void;
  editing?: boolean;
  submitLabel?: string;
  typeCategories?: CalendarCategory[];
  eventColors?: GoogleCalendarColorOption[];
  googleEvent?: boolean;
  disabled?: boolean;
}) {
  const t = useTranslations("route.calendar.editor");
  const tCalendar = useTranslations("route.calendar");
  const [selectedType, setSelectedType] = useState("");
  const locale = useLocale();
  const typeLabel = localizedCopy(locale, "Event type", "日程类型", "イベントタイプ");
  const automaticColor = localizedCopy(locale, "Automatic (use color scheme)", "自动（使用配色方案）", "自動（カラースキームを使用）");
  const fallbackStart = new Date();
  fallbackStart.setMinutes(0, 0, 0);
  fallbackStart.setHours(Math.max(9, fallbackStart.getHours()));
  const start = localDateTimeParts(value.startsAt, fallbackStart, value.allDay);
  const end = value.endsAt ? localDateTimeParts(value.endsAt, fallbackStart, value.allDay) : { date: "", time: "" };
  const rangeProblem = calendarSpanProblem({ ...value, startsAt: value.startsAt || fallbackStart.toISOString() }, googleEvent ? "google" : "albarque", "form");
  const invalidRange = rangeProblem !== null;
  const rangeMessage = rangeProblem === "missing_end"
    ? localizedCopy(locale, "Google Calendar requires an end for this event.", "Google 日历日程必须填写结束时间。", "Google カレンダーの予定には終了日時が必要です。")
    : localizedCopy(locale, "The end must follow the start. All-day events can end on the same day.", "结束时间必须晚于开始时间。全天日程可以在当天结束。", "終了は開始より後にしてください。終日予定は同日でも構いません。");

  function setDateTime(field: "startsAt" | "endsAt", date: string, time: string) {
    if (field === "endsAt" && (!date || (!time && !value.allDay))) {
      onChange(field, "");
      return;
    }
    if (!date) return;
    onChange(field, value.allDay ? calendarStorageTimestamp(date, true) : new Date(date + "T" + (time || "00:00")).toISOString());
  }

  const notes = <label className="om-field"><span className="om-label">{t("notes")}</span><textarea className="om-input" aria-label={t("notes")} value={value.notes} onChange={(event) => onChange("notes", event.target.value)} placeholder={t("notesPlaceholder")} rows={3} disabled={disabled} /></label>;
  return <form className="om-calendar-event-form" onSubmit={(event) => { event.preventDefault(); if (!disabled && !invalidRange) onSubmit(); }}>
    <div className="om-calendar-editor-heading"><strong>{editing ? t("editTitle") : t("addTitle")}</strong><span className="quiet">{googleEvent ? tCalendar("googleManaged") : t("subtitle")}</span></div>
    <label className="om-field">
      <span className="om-label">{t("titleField")}</span>
      <input className="om-input" autoFocus value={value.title} onChange={(event) => onChange("title", event.target.value)} placeholder={t("titlePlaceholder")} disabled={disabled} />
    </label>
    {googleEvent ? (value.allDay && <p className="quiet">{t("allDay")}</p>) : <label className="om-calendar-all-day"><input type="checkbox" checked={value.allDay} onChange={(event) => onChange("allDay", event.target.checked)} /> {t("allDay")}</label>}
    <div className="om-calendar-schedule">
      <div className="om-calendar-date-row">
        <label className="om-field"><span className="om-label">{t("startDate")}</span><input className="om-input" aria-label={t("startDate")} type="date" value={start.date} onChange={(event) => setDateTime("startsAt", event.target.value, start.time)} disabled={disabled} /></label>
        {!value.allDay ? <label className="om-field"><span className="om-label">{t("startTime")}</span><input className="om-input" aria-label={t("startTime")} type="time" value={start.time} onChange={(event) => setDateTime("startsAt", start.date, event.target.value)} disabled={disabled} /></label> : null}
      </div>
      <div className="om-calendar-date-row">
        <label className="om-field"><span className="om-label">{t("endDate")}</span><input className="om-input" aria-label={t("endDate")} type="date" value={end.date} onChange={(event) => setDateTime("endsAt", event.target.value, end.time || start.time)} disabled={disabled} /></label>
        {!value.allDay ? <label className="om-field"><span className="om-label">{t("endTime")}</span><input className="om-input" aria-label={t("endTime")} type="time" value={end.time} onChange={(event) => setDateTime("endsAt", end.date || start.date, event.target.value)} disabled={disabled} /></label> : null}
      </div>
    </div>
    {invalidRange && <p role="alert">{rangeMessage}</p>}
    <label className="om-field"><span className="om-label om-calendar-location-label"><MapPin size={14} aria-hidden="true" /> {t("location")}</span><input className="om-input" aria-label={t("location")} value={value.location} onChange={(event) => onChange("location", event.target.value)} placeholder={t("locationPlaceholder")} disabled={disabled} /></label>
    {googleEvent ? notes : <details className="om-calendar-event-options">
      <summary>{t("eventOptions")}</summary>
      <div className="om-calendar-event-options-fields">
        {typeCategories && <label className="om-field"><span className="om-label">{typeLabel}</span><select className="om-select" aria-label={typeLabel} value={selectedType} onChange={(event) => { setSelectedType(event.target.value); onChange("colorId", typeCategories.find(category => category.id === event.target.value)?.colorId ?? ""); }}><option value="">{automaticColor}</option>{typeCategories.filter(category => category.enabled && (!category.parentId || typeCategories.some(parent => parent.id === category.parentId && parent.enabled))).map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>}
        <fieldset className="om-calendar-colors"><legend className="om-label">{t("eventColor")}</legend><div role="radiogroup" aria-label={t("eventColor")}><button type="button" className={"om-button" + (!value.colorId ? " om-button-primary" : "")} role="radio" aria-checked={!value.colorId} aria-label={automaticColor} onClick={() => { setSelectedType(""); onChange("colorId", ""); }}>{automaticColor}</button>{eventColors.map((color) => <span className="om-calendar-color-tooltip" key={color.id}><button id={`calendar-colour-${color.id}`} type="button" className={"om-calendar-color-choice" + (value.colorId === color.id ? " is-selected" : "")} role="radio" aria-checked={value.colorId === color.id} aria-label={color.name} aria-describedby={`calendar-colour-tooltip-${color.id}`} title={color.name} style={{ backgroundColor: color.background }} onClick={() => { setSelectedType(""); onChange("colorId", color.id); }} /><span id={`calendar-colour-tooltip-${color.id}`} className="om-calendar-color-tooltip-content" role="tooltip">{color.name}</span></span>)}</div></fieldset>
        <label className="om-field"><span className="om-label">{t("reminder")}</span><select className="om-select" aria-label={t("reminder")} value={value.reminderMinutes} onChange={(event) => onChange("reminderMinutes", event.target.value)}><option value="">{t("reminderNone")}</option><option value="0">{t("reminderAtEvent")}</option><option value="5">{t("reminder5Min")}</option><option value="10">{t("reminder10Min")}</option><option value="15">{t("reminder15Min")}</option><option value="30">{t("reminder30Min")}</option><option value="60">{t("reminder1Hour")}</option><option value="1440">{t("reminder1Day")}</option></select></label>
        {notes}
      </div>
    </details>}
    <button className="om-button om-button-primary" type="submit" disabled={disabled || invalidRange}>{submitLabel ?? (editing ? t("saveChanges") : t("addEvent"))}</button>
  </form>;
}
function localDateTimeParts(value: string, fallback: Date, allDay: boolean) {
  const date = value ? (allDay ? calendarDate(value, true) : new Date(value)) : fallback;
  const safeDate = date && Number.isFinite(date.getTime()) ? date : fallback;
  const pad = (part: number) => String(part).padStart(2, "0");
  return {
    date: safeDate.getFullYear() + "-" + pad(safeDate.getMonth() + 1) + "-" + pad(safeDate.getDate()),
    time: pad(safeDate.getHours()) + ":" + pad(safeDate.getMinutes())
  };
}
