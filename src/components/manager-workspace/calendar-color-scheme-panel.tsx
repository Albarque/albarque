"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useProductTransport } from "@/lib/product-transport/context";
import { DismissibleDialog } from "@/components/primitives/DismissibleDialog";
import { useLayoutEffect, useCallback, useEffect, useRef, useState } from "react";
import { useLocale } from "next-intl";
import { ApiError } from "@/lib/api/client";
import { calendarSchemePreset, validateCalendarScheme, CALENDAR_SCHEME_LIMIT, type CalendarCategory, type CalendarScheme, type CalendarSchemeEvent, type KeywordResolutions, type SavedCalendarScheme, type SchemeReview } from "@/lib/calendar-scheme";
import { googleEventColor, type GoogleCalendarColorOption } from "@/lib/google-calendar-colors";
import { calendarSchemeCopy, calendarSchemeKeywordSummary } from "./calendar-scheme-copy";
import { CalendarSchemeColorPicker } from "./calendar-scheme-color-picker";
const textsFor = (scheme: CalendarScheme) => Object.fromEntries(scheme.categories.map((item) => [item.id, item.keywords.join(", ")]));
const parseKeywords = (text: string) => text.split(/[,，、\n]/).map((word) => word.trim()).filter(Boolean);
const initial: SavedCalendarScheme = { scheme: calendarSchemePreset("simple"), version: null, legacyVersion: null, source: "default" };
export function CalendarColorSchemePanel({ eventColors, events, monthLabel, onSaved }: {
  eventColors: GoogleCalendarColorOption[]; events: CalendarSchemeEvent[]; monthLabel: string; onSaved: (value: SavedCalendarScheme) => void;
}) {
  const { workspaceOps } = useProductTransport();
  const locale = useLocale(), t = calendarSchemeCopy[locale === "ja" ? "ja" : locale === "zh-CN" ? "zh-CN" : "en"];
  const [saved, setSaved] = useState(initial), [draft, setDraft] = useState(initial.scheme), [texts, setTexts] = useState(textsFor(initial.scheme));
  const [editing, setEditing] = useState(false), [loaded, setLoaded] = useState(false), [busy, setBusy] = useState(false);
  const [review, setReview] = useState<SchemeReview | null>(null), [resolutions, setResolutions] = useState<KeywordResolutions>({});
  const [error, setError] = useState(""), [status, setStatus] = useState(""), [stale, setStale] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false), [showAllEvents, setShowAllEvents] = useState(false);
  const [focusCategory, setFocusCategory] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null), dialogTitle = useRef<HTMLHeadingElement>(null), dialogBody = useRef<HTMLDivElement>(null);
  const mounted = useRef(true), generation = useRef(0), editButton = useRef<HTMLButtonElement>(null), focusEdit = useRef(false), errorAlert = useRef<HTMLDivElement>(null);
  useEffect(() => { if (error) errorAlert.current?.scrollIntoView?.({ block: "nearest" }); }, [error]);
  const contextKey = JSON.stringify([monthLabel, events, eventColors]);
  if (useInputsChanged(contextKey)) { setReview(null); }
  useEffect(() => { generation.current++; }, [contextKey]);
  useEffect(() => { if (!editing && !busy && focusEdit.current) { editButton.current?.focus(); focusEdit.current = false; } }, [editing, busy]);
  const requestScheme = useCallback((keepDraft = false, signal?: AbortSignal) =>
    workspaceOps.calendar.readScheme("Could not load the color scheme.", signal).then(value => {
      if (signal?.aborted || !mounted.current) return;
      value.scheme = validateCalendarScheme(value.scheme);
      if (!(value.version === null || typeof value.version === "string") || !(value.legacyVersion === null || typeof value.legacyVersion === "string")) throw new Error("Invalid saved scheme version.");
      setSaved(value); onSaved(value); setLoaded(true); setReview(null); setResolutions({});
      if (!keepDraft) {
        setDraft(value.scheme); setTexts(textsFor(value.scheme)); setEditing(false); setDialogOpen(false);
      }
    }).catch(cause => {
      if (!signal?.aborted && mounted.current) setError(cause instanceof Error ? cause.message : String(cause));
    }), [onSaved, workspaceOps]);
  function load(keepDraft = false) {
    setError(""); setStale(false); setLoaded(false);
    return requestScheme(keepDraft);
  }
  if (useInputsChanged(requestScheme)) { setError(""); setStale(false); setLoaded(false); }
  useEffect(() => {
    mounted.current = true;
    generation.current++;
    const controller = new AbortController(); void requestScheme(false, controller.signal);
    return () => { mounted.current = false; controller.abort(); };
  }, [requestScheme]);
  function fail(cause: unknown) {
    setError(cause instanceof Error ? cause.message : String(cause));
    setStale(cause instanceof ApiError && cause.status === 409);
  }
  function currentDraft(): CalendarScheme {
    return { ...draft, categories: draft.categories.map((item) => ({ ...item, keywords: parseKeywords(texts[item.id] ?? item.keywords.join(", ")) })), urgency: saved.scheme.urgency };
  }
  function replaceDraft(value: CalendarScheme) {
    generation.current++; setDraft(value); setTexts(textsFor(value)); setReview(null); setResolutions({}); setStatus(""); setError("");
  }
  function change(value: CalendarScheme) {
    generation.current++; setDraft({ ...value, preset: "custom" }); setReview(null); setResolutions({}); setStatus(""); setError("");
  }
  function reset() {
    replaceDraft(saved.scheme); setEditing(false); setDialogOpen(false); setStale(false); focusEdit.current = true;
  }
  function updateCategory(id: string, patch: Partial<CalendarCategory>) {
    change({ ...draft, categories: draft.categories.map((item) => item.id === id ? { ...item, ...patch } : item) });
  }
  function addCategory(id: string) {
    change({ ...draft, categories: [...draft.categories, { id, name: "", colorId: "9", keywords: [], parentId: null, enabled: true }] });
    setTexts({ ...texts, [id]: "" }); setFocusCategory(id);
  }
  function removeCategory(id: string) {
    change({ ...draft, categories: draft.categories.filter((item) => item.id !== id).map((item) => item.parentId === id ? { ...item, parentId: null } : item) });
    setTexts((previous: Record<string, string>) => { const next = { ...previous }; delete next[id]; return next; });
  }
  function changeKeywords(id: string, value: string) {
    setTexts({ ...texts, [id]: value }); change(draft);
  }
  function closeEditor() { setDialogOpen(false); }
  useEffect(() => {
    const element = dialog.current;
    if (!editing || !dialogOpen || !element) return;
    const trigger = editButton.current;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    element.showModal();
    dialogTitle.current?.focus();
    return () => { element.close(); document.body.style.overflow = previousOverflow; trigger?.focus(); };
  }, [editing, dialogOpen]);
  const reviewing = Boolean(review);
  useEffect(() => {
    if (dialogOpen) { dialogBody.current?.scrollTo?.(0, 0); dialogTitle.current?.focus(); }
  }, [reviewing, dialogOpen]);
  useLayoutEffect(() => {
    if (!focusCategory) return;
    const input = document.getElementById("scheme-name-" + focusCategory);
    input?.focus();
    input?.scrollIntoView?.({ block: "nearest" });
  }, [focusCategory]);
  async function check(choices = resolutions) {
    const attempt = generation.current;
    setBusy(true); setError(""); setStale(false); setStatus("");
    try {
      const value = await workspaceOps.calendar.reviewScheme({
        action: "review", scheme: currentDraft(), expectedVersion: saved.version, expectedLegacyVersion: saved.legacyVersion,
        events: events.slice(0, 201), totalEvents: events.length, palette: eventColors, resolutions: choices, locale
      });
      if (mounted.current && attempt === generation.current) { setReview(value); setResolutions(choices); setShowAllEvents(false); }
    } catch (cause) { if (mounted.current && attempt === generation.current) fail(cause); }
    finally { if (mounted.current) setBusy(false); }
  }
  async function confirm() {
    if (!review) return;
    setBusy(true); setError(""); setStale(false);
    try {
      const value = await workspaceOps.calendar.confirmScheme({
        action: "confirm", confirmed: true, scheme: review.scheme, expectedVersion: saved.version, expectedLegacyVersion: saved.legacyVersion, resolutions
      });
      if (!mounted.current) return;
      setSaved(value); replaceDraft(value.scheme); onSaved(value); setEditing(false); setDialogOpen(false); setStatus(t.saved); focusEdit.current = true;
    } catch (cause) { if (mounted.current) fail(cause); }
    finally { if (mounted.current) setBusy(false); }
  }

  const errorBox = error && <div ref={errorAlert} className="om-scheme-error" role="alert"><p>{error}</p>{(!loaded || stale) && <button type="button" className="om-button" disabled={busy} onClick={() => void load(editing)}>{editing ? t.reloadKeep : t.reload}</button>}</div>;
  function legend(item: CalendarCategory) {
    return <div className={"om-calendar-scheme-rule" + (!item.enabled ? " is-disabled" : "")} key={item.id}>
      <span className="om-calendar-color-dot" style={{ backgroundColor: googleEventColor(item.colorId, eventColors) }} />
      <div className="om-calendar-scheme-rule-content"><strong>{item.name}</strong>{!item.enabled && <span className="om-calendar-scheme-muted"> · {t.inactive}</span>}<p>{calendarSchemeKeywordSummary(item.keywords, locale) || t.none}</p></div>
    </div>;
  }
  const changes = (review?.changes ?? []).filter((value) => !value.startsWith("Preset: ")).map((value) =>
    value.startsWith("Intentional shared keywords: ")
      ? t.sharedLabel + ": " + (saved.scheme.sharedKeywords.join(", ") || t.none) + " → " + (review?.scheme.sharedKeywords.join(", ") || t.none)
      : value);
  const preview = review?.events.filter((event) => showAllEvents || event.changed) ?? [];
  return <>
    <section className="om-calendar-scheme" aria-label={t.title}>
      <div className="om-calendar-scheme-heading"><h3>{t.title}</h3><button ref={editButton} className="om-button" type="button" disabled={!loaded || busy} onClick={() => { setEditing(true); setDialogOpen(true); setStatus(""); }}>{t.edit}</button></div>
      <p className="om-calendar-scheme-note">{t.scope}</p>
      {!loaded && !error && <p role="status">{t.loading}</p>}
      {!dialogOpen && errorBox}
      {!dialogOpen && status && <p role="status">{status}</p>}
      <div className="om-calendar-scheme-rules">{saved.scheme.categories.map(legend)}</div>
    </section>
    {editing && <DismissibleDialog ref={dialog} className="om-scheme-dialog" aria-labelledby="scheme-dialog-title" aria-describedby="scheme-dialog-hint"
      onCancel={(event) => { event.preventDefault(); closeEditor(); }}
      onKeyDown={(event) => {
        if (event.key !== "Tab") return;
        const controls = [...event.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), summary")]
          .filter((element) => element.tabIndex >= 0 && element.getClientRects().length > 0);
        const first = controls[0], last = controls.at(-1), active = document.activeElement;
        if (event.shiftKey && (active === first || active === dialogTitle.current)) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && active === last) { event.preventDefault(); first?.focus(); }
      }}>
      <header className="om-scheme-dialog-header"><div><h2 id="scheme-dialog-title" ref={dialogTitle} tabIndex={-1}>{review ? t.final : t.editTitle}</h2><p id="scheme-dialog-hint">{review ? t.reviewHint : t.editorHint}</p></div>
        <button type="button" className="om-scheme-close" aria-label={t.close} onClick={closeEditor}>×</button>
      </header>
      <div className="om-scheme-dialog-body" ref={dialogBody} aria-busy={busy}>
        {dialogOpen && errorBox}
        {status && <p role="status" className="om-calendar-scheme-note">{status}</p>}
        {saved.source === "legacy" && <p className="om-calendar-scheme-note">{t.legacyNote}</p>}
        {!review ? <>
          <div className="om-scheme-toolbar">
            <label className="om-calendar-scheme-toggle"><input type="checkbox" disabled={busy} checked={draft.mode === "keywords"} onChange={(event) => change({ ...draft, mode: event.target.checked ? "keywords" : "existing" })} />{t.keywordToggle}</label>
            <button type="button" className="om-scheme-text-button" disabled={busy} onClick={() => { replaceDraft(calendarSchemePreset("simple")); setStatus(t.defaultsStaged); }}>{t.defaults}</button>
          </div>
          <div className="om-scheme-categories">{draft.categories.map((item) => <div className={"om-scheme-category" + (!item.enabled ? " is-disabled" : "")} data-category-id={item.id} key={item.id}>
            <div className="om-scheme-category-heading">
              <div className="om-scheme-name"><label className="om-label" htmlFor={"scheme-name-" + item.id}>{t.name}</label>
                <input className="om-input" id={"scheme-name-" + item.id} required maxLength={120} disabled={busy} value={item.name} onChange={(event) => updateCategory(item.id, { name: event.target.value })} />
              </div>
              <CalendarSchemeColorPicker id={"scheme-color-" + item.id} label={t.color} value={item.colorId} colors={eventColors} disabled={busy} onChange={value => updateCategory(item.id, { colorId: value })} />
              <details className="om-scheme-category-menu"><summary aria-label={t.options + ": " + (item.name || t.name)}>{t.options}</summary><div>
                <button type="button" disabled={busy} onClick={(event) => { updateCategory(item.id, { enabled: !item.enabled }); event.currentTarget.closest("details")?.removeAttribute("open"); }}>{item.enabled ? t.disable : t.enable}</button>
                <button type="button" disabled={busy} onClick={() => removeCategory(item.id)}>{t.remove}</button>
              </div></details>
            </div>
            <label className="om-label" htmlFor={"scheme-keywords-" + item.id}>{t.keywords}</label>
            <textarea className="om-input om-scheme-keywords" id={"scheme-keywords-" + item.id} rows={2} disabled={busy} value={texts[item.id] ?? ""} onChange={(event) => changeKeywords(item.id, event.target.value)} />
            {!item.enabled && <span className="om-calendar-scheme-note">{t.inactive}</span>}
          </div>)}</div>
          <button type="button" className="om-button om-scheme-add" disabled={busy || draft.categories.length >= CALENDAR_SCHEME_LIMIT} onClick={() => addCategory(globalThis.crypto?.randomUUID?.() ?? "category-" + Date.now() + "-" + Math.floor(Math.random() * 1e9))}>+ {t.add}</button>
        </> : <div className="om-calendar-scheme-review">
          <section><h3>{t.conflicts}</h3>{review.conflicts.length ? <ul>{review.conflicts.map((conflict) => <li key={conflict.id}>{conflict.message.replace("Child rules override their parent; otherwise specificity then order wins.", t.overlapPolicy)}{conflict.kind === "keyword" && <label className="om-label">{t.keepIn}<select className="om-input" aria-label={t.keepIn + " “" + conflict.keyword + "”"} value={resolutions[conflict.keyword!] ?? conflict.suggestedOwner} disabled={busy} onChange={(event) => { const next = { ...resolutions, [conflict.keyword!]: event.target.value }; void check(next); }}><option value="shared">{t.shared}</option>{conflict.categoryIds.map((id) => <option key={id} value={id}>{draft.categories.find((item) => item.id === id)?.name}</option>)}</select></label>}</li>)}</ul> : <p className="om-calendar-scheme-note">{t.clean}</p>}</section>
          {review.adjustments.length > 0 && <section><h3>{t.adjustments}</h3><ul>{review.adjustments.map((value) => <li key={value}>{value}</li>)}</ul></section>}
          <section><h3>{t.changes}</h3>{changes.length ? <ul>{changes.map((value) => <li key={value}>{value}</li>)}</ul> : <p className="om-calendar-scheme-note">{t.noChanges}</p>}</section>
          <details className="om-scheme-final-categories"><summary>{t.finalCategories} ({review.scheme.categories.length})</summary>{review.scheme.categories.map(legend)}</details>
          <section><h3>{t.preview} · {monthLabel} ({review.events.length}/{review.totalEvents})</h3><p className="om-calendar-scheme-note">{t.previewNote}{review.truncated ? " · 200 / " + review.totalEvents : ""}</p>
            {review.events.length > 0 && <label className="om-calendar-scheme-toggle"><input type="checkbox" checked={showAllEvents} onChange={(event) => setShowAllEvents(event.target.checked)} />{t.showAll} ({review.events.length})</label>}
            {preview.length ? <div className="om-calendar-scheme-preview">{preview.map((event) => <div key={event.id} className="om-calendar-scheme-preview-event"><strong>{event.title}</strong><p><span className="om-calendar-color-dot" style={{ backgroundColor: event.oldColor ?? "#5f6368" }} />{event.before}</p><p><span className="om-calendar-color-dot" style={{ backgroundColor: event.newColor ?? "#5f6368" }} />→ {event.after}{!event.changed ? " · " + t.unchanged : ""}</p></div>)}</div> : <p className="om-calendar-scheme-note">{review.events.length ? t.noEventChanges : t.noEvents}</p>}
          </section>
        </div>}
      </div>
      <footer className="om-scheme-dialog-footer">
        {review && <button className="om-button" type="button" disabled={busy} onClick={() => setReview(null)}>{t.back}</button>}
        <div className="om-actions-row"><button className="om-button" type="button" disabled={busy} onClick={reset}>{t.cancel}</button>
          <button className="om-button om-button-primary" type="button" disabled={busy || !loaded || stale || draft.categories.some((item) => !item.name.trim())} onClick={review ? confirm : () => void check()}>{busy ? review ? t.saving : t.checking : review ? t.save : t.confirm}</button>
        </div>
      </footer>
    </DismissibleDialog>}
  </>;
}
