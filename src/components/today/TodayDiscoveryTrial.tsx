"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { discoveryLimits, type DiscoveryApproval, type DiscoveryDecision, type DiscoveryIdea, type DiscoveryReceipt, type DiscoveryOption, type DiscoveryReview, type DiscoveryRecord, type DiscoveryRecordRef, type DiscoverySelection, type DiscoverySource, type DiscoveryTransport } from "@/lib/discovery";
import { TodayDetailWindow } from "./TodayDetailWindow";
import { DiscoveryNoteReview } from "./DiscoveryNoteReview";
import type { DiscoveryFeedback } from "./discovery-feedback";
import { CreationStudio } from "@/components/manager-workspace/Creations";
import "./today-discovery.css";
export function TodayDiscoveryTrial({ api, name, feedback, fromWatch, initialRecord, aiReady, hidden, onHide, onReset, onSaved, onClose }: {
  feedback: DiscoveryFeedback;
  fromWatch?: boolean;
  initialRecord?: DiscoveryRecordRef;
  api: DiscoveryTransport; name: string; aiReady: boolean; onClose: () => void;
  hidden: string[]; onHide: (key: string, hidden: boolean) => void; onReset: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations("todayDiscovery");
  const ct = useTranslations("creations");
  const dirty = useRef(false);
  const trackDraft = useCallback((value: boolean) => { dirty.current = value; }, []);
  const [creationId, setCreationId] = useState<string>();
  const language = useLocale();
  const locale = language === "ja" || language === "zh-CN" ? language : "en";
  const [options, setOptions] = useState<DiscoveryOption[]>([]);
  const [sources, setSources] = useState<DiscoverySource[]>([]);
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<DiscoveryRecord[]>();
  const selectedTitleId = useId();
  const [pickedRecords, setPickedRecords] = useState<Array<DiscoveryRecordRef & { title?: string }>>(initialRecord ? [initialRecord] : []);
  const records = pickedRecords.map(({ source, id }) => ({ source, id }));
  const availableMatches = matches?.filter(item => !pickedRecords.some(record => record.source === item.source && record.id === item.id));
  const [review, setReview] = useState<DiscoveryReview>();
  const [selected, setSelected] = useState<DiscoverySelection[]>([]);
  const [result, setResult] = useState<DiscoveryDecision>();
  const [preview, setPreview] = useState<DiscoveryApproval["preview"]>();
  const [editing, setEditing] = useState<DiscoveryIdea>();
  const [receipt, setReceipt] = useState<DiscoveryReceipt>();
  const [postponed, setPostponed] = useState<string>();
  const [tooLate, setTooLate] = useState(false);
  const [lastHidden, setLastHidden] = useState<string>();
  const [currentKey, setCurrentKey] = useState<string>();
  const [error, setError] = useState<"changed" | "unavailable" | "failed" | "saveFailed">();
  const initialRequest = Boolean(fromWatch || initialRecord || !api.findRecords);
  const [busy, setBusy] = useState(initialRequest);
  const pending = useRef<AbortController | undefined>(undefined);
  const body = useRef<HTMLDivElement>(null);

  const run = useCallback(async <T,>(action: (signal: AbortSignal) => Promise<T>, receive: (value: T) => void,
    sending = false, saving = false) => {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError(undefined);
    try {
      const value = await action(controller.signal);
      if (!controller.signal.aborted) receive(value);
    } catch (reason) {
      if (controller.signal.aborted) return;
      setReview(undefined);
      setSelected([]);
      const stale = (reason as { status?: number })?.status === 409;
      if (saving && stale) { setEditing(undefined); setResult(undefined); setPreview(undefined); }
      setError(stale ? "changed" : saving ? "saveFailed" : sending ? "failed" : "unavailable");
    } finally {
      if (pending.current === controller) {
        pending.current = undefined;
        setBusy(false);
        if (body.current) body.current.scrollTop = 0;
      }
    }
  }, []);

  if (useInputsChanged(api, fromWatch, initialRecord)) { setBusy(initialRequest); setError(undefined); }
  useEffect(() => {
    const controller = new AbortController();
    pending.current = controller;
    async function initialize() {
      const { signal } = controller;
      try {
        if (fromWatch) {
          const [choices, packet] = await Promise.all([api.options(signal), api.openWatch(signal)]);
          if (signal.aborted) return;
          setOptions(choices); setPreview(packet.preview); setResult(packet.decision);
        } else if (initialRecord && api.findRecords) {
          const packet = await api.review([initialRecord.source], signal, [initialRecord]);
          if (signal.aborted) return;
            setPickedRecords(current => current.map(record =>
              record.source === initialRecord.source && record.id === initialRecord.id
                ? { ...record, title: packet.excerpts[0]?.title } : record));
            receiveRecordReview(packet);
        } else if (!api.findRecords) {
          const choices = await api.options(signal);
          if (!signal.aborted) setOptions(choices);
        }
      } catch (reason) {
        if (!signal.aborted) setError((reason as { status?: number })?.status === 409 ? "changed" : "unavailable");
      } finally {
        if (pending.current === controller) { pending.current = undefined; setBusy(false); }
      }
    }
    if (initialRequest) void initialize();
    else pending.current = undefined;
    return () => { pending.current?.abort(); pending.current = undefined; };
  }, [api, fromWatch, initialRecord, initialRequest]);

  // Keep reviewed material in this dialog only, including on mobile app switches.
  useEffect(() => {
    const hide = () => { if (document.hidden) onClose(); };
    document.addEventListener("visibilitychange", hide);
    return () => document.removeEventListener("visibilitychange", hide);
  }, [onClose]);
  useEffect(() => {
    if (!review && !result) return;
    const timeout = window.setTimeout(() => {
      pending.current?.abort();
      pending.current = undefined;
      setBusy(false);
      setReview(undefined);
      setSelected([]);
      setResult(undefined);
      setEditing(undefined);
      setPreview(undefined);
      setLastHidden(undefined);
      setPostponed(undefined);
      setCurrentKey(undefined);
      setError("changed");
    }, 5 * 60_000);
    return () => window.clearTimeout(timeout);
  }, [review, result]);

  function label(source: DiscoverySource) {
    const title = options.find(item => item.source === source)?.name;
    return title ? title[locale] ?? title.en : source.includes(":") ? t("extension") : t(source);
  }

  function receiveRecordReview(packet: DiscoveryReview) {
    setReview(packet);
    setSelected(packet.excerpts.map(item => ({ revision: item.revision, includePhoto: false })));
  }

  function searchRecords() {
    const findRecords = api.findRecords;
    if (findRecords && query.trim()) void run(signal => findRecords(query.trim(), signal), setMatches);
  }

  function reviewSources() {
    if (api.findRecords) {
      const requested = [...new Set(records.map(item => item.source))];
      void run(signal => api.review(requested, signal, records), receiveRecordReview);
      return;
    }
    void run(signal => api.review(sources, signal), setReview);
  }
  function send() {
    if (!aiReady || !selected.length) return;
    const chosen = review?.excerpts.filter(item => selected.some(choice => choice.revision === item.revision)) ?? [];
    const requested = [...new Set(chosen.map(item => item.source))];
    const input = { action: "preview" as const, locale, selected, sources: requested, ...(api.findRecords && !fromWatch && { records: records.filter(record => requested.includes(record.source)) }) } satisfies DiscoveryApproval["preview"];
    void run(signal => api.preview(input, signal), decision => {
      setPreview(input);
      setSelected([]);
      setReview(undefined);
      setResult(decision);
    }, true);
  }
  function approve(draft: Pick<DiscoveryApproval, "title" | "bodyMd">, edited: boolean) {
    if (!preview || !editing?.noteReview || pending.current) return;
    const input: DiscoveryApproval = { action: "approve_note", preview, ticket: editing.noteReview, ...draft };
    void run(signal => api.approveNote(input, signal), saved => {
      if (!saved.alreadySaved && !saved.differs) feedback.record(editing, edited ? "edited" : "saved");
      setReceipt(saved);
      setPreview(undefined);
      setResult(undefined);
      setEditing(undefined);
      onSaved();
    }, false, true);
  }

  const ideas = result && result.kind !== "quiet" ? [result, ...(result.alternatives ?? [])] : [];
  const dismissed = ideas.find(item => item.evidenceKey === lastHidden && hidden.includes(item.evidenceKey));
  const reason = dismissed && feedback.reason(dismissed.evidenceKey);
  const snoozed = feedback.reminders.waiting(ideas.find(item => item.evidenceKey === postponed)?.reminder?.token);
  const available = (fromWatch ? feedback.order(ideas) : ideas).filter(item =>
    !hidden.includes(item.evidenceKey) && !feedback.reminders.waiting(item.reminder?.token));
  const index = Math.max(0, available.findIndex(item => item.evidenceKey === currentKey));
  const visible = available[index];
  const delays = feedback.reminders.options(visible?.reminder);
  function showIdea(key?: string) {
    setTooLate(false);
    setCurrentKey(key);
    if (body.current) body.current.scrollTop = 0;
  }
  function hide(key: string, value: boolean) {
    setPostponed(undefined);
    onHide(key, value);
    if (value && visible?.evidenceKey === key) feedback.record(visible, "dismissed");
    if (!value) feedback.restore(key);
    setLastHidden(value ? key : undefined);
    showIdea(value ? undefined : key);
  }

  const photos = selected.filter(item => item.includePhoto).length;
  if (editing?.creationReview && preview) {
    return <TodayDetailWindow wide title={t("creation")} managerName={name} closeLabel={t("close")}
      onClose={() => { if (!dirty.current || window.confirm(ct("discard"))) onClose(); }}>
      <div>
        <CreationStudio id="new" managerName={name} onDirtyChange={trackDraft}
          today={{ onSave: edited => feedback.record(editing, edited ? "edited" : "saved"),
            review: editing.creationReview, proposal: editing.work ? ct("revise", { title: editing.work.title, version: editing.work.revision }) + " · " + editing.proposal : editing.proposal, locale: preview.locale }}
          navigate={id => {
            setEditing(undefined);
            if (!id) return;
            setCreationId(id);
            setResult(undefined);
            setPreview(undefined);
          }} />
      </div>
    </TodayDetailWindow>;
  }
  const step = result || receipt || creationId ? "outcome" : review ? "review" : "choose";
  const recordPicker = !fromWatch && !!api.findRecords;
  return <TodayDetailWindow title={t(fromWatch ? "watchReview" : "title")} managerName={name} onClose={onClose} closeLabel={t("close")}>
    <div ref={body} className="om-discovery" aria-busy={busy}>
      <div className="om-discovery-inner">
        <div className="om-discovery-steps" aria-live="polite">
          {(["choose", "review", "outcome"] as const).map((key, index) =>
            <span key={key} aria-current={step === key ? "step" : undefined}>{index + 1} · {t(recordPicker && key === "choose" ? "pickItem" : recordPicker && key === "review" ? "reviewItems" : key, { name })}</span>)}
        </div>
        {error && <p role="alert">{t(error)}</p>}
        {busy && <p role="status">{editing ? t("saving") : review ? t("thinking", { name }) : t("checking")}</p>}
        {editing?.noteReview && <DiscoveryNoteReview idea={editing} ticket={editing.noteReview} busy={busy}
          onCancel={() => { setEditing(undefined); setError(undefined); }} onApprove={approve} />}
        {creationId && <>
          <p role="status">{t("creationSaved")}</p>
          <div className="om-discovery-actions">
            <button type="button" className="om-button om-button-secondary" onClick={onClose}>{t("close")}</button>
            <a className="om-button" href={`/${locale}/knowledge?view=creations&creation=${encodeURIComponent(creationId)}`}>{t("openCreation")}</a>
          </div>
        </>}
        {receipt && <>
          <p role="status">{t(receipt.appended ? "appended" : receipt.differs ? "exists" : receipt.alreadySaved ? "alreadySaved" : "saved")}</p>
          <div className="om-discovery-actions">
            <button type="button" className="om-button om-button-secondary" onClick={onClose}>{t("close")}</button>
            <a className="om-button" href={`/${locale}/knowledge?view=notes&note=${encodeURIComponent(receipt.id)}`}>{t("openNote")}</a>
          </div>
        </>}
        {!review && !result && !receipt && !creationId && (!fromWatch || !busy) && <>
          {recordPicker ? <>
            <form className="om-discovery-search" onSubmit={event => { event.preventDefault(); searchRecords(); }}>
              <input className="om-input" type="search" aria-label={t("searchItems")} placeholder={t("searchItems")} value={query}
                maxLength={120} disabled={busy} onChange={event => { setQuery(event.target.value); setMatches(undefined); }} />
              <button className="om-button om-button-secondary" type="submit" disabled={busy || !query.trim()}>{t("searchItemsButton")}</button>
            </form>
            {pickedRecords.map((item, index) => {
              const titleId = selectedTitleId + "-" + index;
              return <div key={item.source + ":" + item.id} className="om-discovery-reset">
                <span><strong id={titleId}>{item.title || label(item.source)}</strong>{item.title && <><br />{label(item.source)}</>}</span>
                <button type="button" className="om-button om-button-secondary" aria-describedby={titleId} disabled={busy}
                  onClick={() => setPickedRecords(current => current.filter(record => record !== item))}>{t("removeItem")}</button>
              </div>;
            })}
            {matches?.length === 0 && <p role="status">{t("noMatchingItems")}</p>}
            {!!availableMatches?.length && <div className="om-discovery-list">
              {availableMatches.map(item => <article key={item.source + ":" + item.id}><label>
                <input type="checkbox" checked={false} disabled={busy || records.length >= 2}
                  onChange={() => setPickedRecords(current => [...current, item])} />
                <span><strong>{item.title}</strong><br />{label(item.source)}</span>
              </label></article>)}
            </div>}
            <div className="om-discovery-actions">
              <button className="om-button om-button-secondary" type="button" onClick={onClose}>{t("modeCancel")}</button>
              <button className="om-button om-button-primary" type="button" disabled={busy || !records.length} onClick={reviewSources}>{t("reviewItemsButton", { count: records.length })}</button>
            </div>
            {hidden.length > 0 && <button className="om-button om-button-secondary" type="button"
              onClick={() => { onReset(); feedback.restore(); }}>{t("reset")}</button>}
          </> : <>
          <p>{t("intro", { name })}</p>
          <fieldset disabled={busy} className="om-discovery-sources">
            <legend>{t("choose")}</legend>
            {options.map(({ source }) => <label key={source}>
              <input type="checkbox" checked={sources.includes(source)}
                disabled={!sources.includes(source) && sources.length >= discoveryLimits.sources}
                onChange={event => setSources(event.target.checked ? [...sources, source] : sources.filter(s => s !== source))} />
              {label(source)}
            </label>)}
          </fieldset>
          <p className="om-discovery-hint">{t("access")}</p>
          {hidden.length > 0 && <div className="om-discovery-reset">
            <p className="om-discovery-hint">{t("history", { count: hidden.length })}</p>
            <button type="button" className="om-button om-button-secondary" onClick={() => { onReset(); feedback.restore(); }}>{t("reset")}</button>
          </div>}
          <div className="om-discovery-actions">
            {error && !options.length
              ? <button className="om-button" type="button" disabled={busy} onClick={() => void run(signal => api.options(signal), setOptions)}>{t("retry")}</button>
              : <button className="om-button" type="button" disabled={busy || !sources.length} onClick={reviewSources}>{t("check")}</button>}
          </div>
          </>}
        </>}
        {review && <>
          {review.unavailable.length > 0 && <p role="status">{t("skipped", { sources: review.unavailable.map(label).join(", ") })}</p>}
          {!review.excerpts.length ? <p>{t("empty")}</p> : <>
            <p>{t(recordPicker ? "recordConsent" : "consent", { name })}</p>
            {review.excerpts.some(item => item.photo) && <p className="om-discovery-hint">{t("photoWarning")}</p>}
            <div className="om-discovery-list">
              {review.excerpts.map(({ revision, source, title, text, photo }) => {
                const choice = selected.find(item => item.revision === revision);
                return <article key={revision}>
                  <label><input type="checkbox" disabled={busy} checked={!!choice}
                    onChange={() => setSelected(choice ? selected.filter(item => item !== choice)
                      : [...selected, { revision, includePhoto: false }])} />
                    <strong>{label(source)}{title && " · " + title}</strong>
                  </label>
                  <p dir="auto">{text}</p>
                  {photo && <label><input type="checkbox" checked={!!choice?.includePhoto}
                    disabled={busy || !choice || (!choice.includePhoto && photos >= discoveryLimits.photos)}
                    onChange={() => setSelected(selected.map(item => item === choice ? { ...item, includePhoto: !item.includePhoto } : item))} />
                    {t("photo")}
                  </label>}
                </article>;
              })}
            </div>
            {!aiReady && <p role="status">{t("noAi")}</p>}
          </>}
          <div className="om-discovery-actions">
            <button className="om-button om-button-secondary" type="button" disabled={busy} onClick={() => {
              setReview(undefined); setSelected([]); if (body.current) body.current.scrollTop = 0;
            }}>{t(recordPicker ? records.length < 2 ? "addItem" : "changeItems" : "back")}</button>
            {!!review.excerpts.length && <button type="button" className="om-button" disabled={busy || !aiReady || !selected.length}
              onClick={send}>{recordPicker ? t("recordSend") : t("send", { count: selected.length, photos })}</button>}
          </div>
        </>}
        {result && !editing && <>
          {snoozed && <div className="om-discovery-reset" role="status">
            <p>{t("reminderSet", { when: new Date(snoozed.at).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" }) })}</p>
            <button type="button" className="om-button om-button-secondary" onClick={() => {
              feedback.reminders.cancel(snoozed.token);
              setPostponed(undefined);
              showIdea(postponed);
            }}>{t("undo")}</button>
          </div>}
          {dismissed && <div className="om-discovery-result">
            <div className="om-discovery-reset" role="status">
              <p>{t("hidden")}</p>
              <button type="button" className="om-button om-button-secondary" onClick={() => hide(dismissed.evidenceKey, false)}>{t("undo")}</button>
            </div>
            {feedback.enabled && dismissed.kind !== "conflict" && <fieldset className="om-discovery-reasons">
              <legend>{t("whyDismissed")}</legend>
              {(["handled", "irrelevant"] as const).map(value => <button type="button" key={value}
                className="om-button om-button-secondary" aria-pressed={reason === value}
                onClick={() => feedback.record(dismissed, reason === value ? "dismissed" : value)}>{t(value)}</button>)}
              <p className="om-discovery-hint">{t("reasonHelp")}</p>
            </fieldset>}
          </div>}
          {result.kind === "quiet" ? <p role="status">{t("quiet", { name })}</p>
            : !visible ? snoozed ? null : <p role="status">{t("noneLeft")}</p> : <>
            {available.length > 1 && <div className="om-discovery-reset">
              <span className="om-discovery-hint">{t("position", { current: index + 1, total: available.length })}</span>
              <button type="button" className="om-button om-button-secondary"
                onClick={() => showIdea(available[(index + 1) % available.length].evidenceKey)}>{t("next")}</button>
            </div>}
            <section className="om-discovery-result" aria-live="polite">
              <strong>{t(visible.kind)}</strong>
              {fromWatch && (feedback.reminders.get(visible.reminder?.token)
                ? <p className="om-discovery-hint">{t("reminderDue")}</p>
                : feedback.repeated(visible.repeatKey) && <p className="om-discovery-hint">{t("repeatHint")}</p>)}
              <h3 dir="auto">{visible.proposal}</h3>
              {visible.work && <p>{ct("revise", { title: visible.work.title, version: visible.work.revision })}</p>}
              {visible.revisited && <p className="om-discovery-hint">{t("revisited", {
                title: visible.revisited.title, time: new Date(visible.revisited.at).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" }),
              })}</p>}
              {visible.target && <p>{t("destination", { title: visible.target.title })}</p>}
              <h4>{t("why")}</h4><p dir="auto">{visible.why}</p>
              {visible.missing && <><h4>{t("missing")}</h4><p dir="auto">{visible.missing}</p></>}
            </section>
            <h4>{t("evidence")}</h4>
            {visible.citations.map(({ number, source, title, quote, photo, context }, i) => <blockquote key={i}>
              <strong>#{number} · {label(source)} · {title}{photo && " · " + t("withPhoto")}
                {context && " · " + t(context === "change" ? "changedEvidence" : "earlierEvidence")}</strong>
              <p dir="auto">{quote}</p>
            </blockquote>)}
          </>}
          {fromWatch && visible?.reminder && <details key={visible.evidenceKey} className="om-discovery-later">
            <summary>{t("remind")}</summary>
            <p className="om-discovery-hint">{t(delays.length && !tooLate ? "remindHelp" : "remindExpired")}</p>
            {!tooLate && <div>{delays.map(minutes => <button type="button" className="om-button om-button-secondary"
              key={minutes} onClick={() => {
                if (!visible.reminder || !feedback.reminders.set(visible.reminder, minutes)) {
                  setTooLate(true);
                  return;
                }
                setLastHidden(undefined);
                setPostponed(visible.evidenceKey);
                showIdea();
              }}>{minutes === 15 ? t("inMinutes", { count: minutes }) : t("inHours", { count: minutes / 60 })}</button>)}</div>}
          </details>}
          <p className="om-discovery-hint">{t(visible?.creationReview ? "creationTrial" : "trial")}</p>
          <div className="om-discovery-actions">
            {visible && <button type="button" className="om-button om-button-secondary"
              onClick={() => hide(visible.evidenceKey, true)}>{t("dismiss")}</button>}
            <button type="button" className="om-button" onClick={onClose}>{t("close")}</button>
            {(visible?.noteReview || visible?.creationReview) && <button type="button" className="om-button om-button-primary"
              onClick={() => { setEditing(visible); if (body.current) body.current.scrollTop = 0; }}>{t(visible.creationReview ? "reviewCreation" : visible.target ? "reviewAddition" : "reviewNote")}</button>}
          </div>
        </>}
      </div>
    </div>
  </TodayDetailWindow>;
}
