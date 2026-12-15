"use client";
import { startBackoffPolling } from "@/lib/visible-polling";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ArrowLeft, ArrowUp, ArrowDown, Download, Sparkles } from "lucide-react";
import { useDownload } from "@/components/downloads/DownloadProvider";
import { useProductTransport } from "@/lib/product-transport/context";
import { localNoteDate } from "@/lib/notes";
import { creationLayouts, validDocument, type Creation, type Choice, type CreationDocument, type CreationPage, type Reference, type CreationTransport } from "@/lib/creations";
import { renderCreation } from "@/lib/creation-render";
import "./creations.css";
type TodayOffer = { review: string; proposal: string; locale: string; onSave?: (edited: boolean) => void };
type Props = {
  today?: TodayOffer;
  id: string; edition?: number; managerName: string;
  navigate: (id?: string, edition?: number) => void;
  onDirtyChange?: (dirty: boolean) => void;
};
const primary = "om-button om-button-primary";
const secondary = "om-button om-button-secondary";
function useRefresh() {
  const [attempt, retry] = useState(0);
  useEffect(() => {
    function refresh() { if (!document.hidden) retry(n => n + 1); }
    const stop = startBackoffPolling(60000, refresh);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      stop();
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  return attempt;
}
export function CreationStudio({ id, edition, managerName, navigate, onDirtyChange, today }: Props) {
  const api = useProductTransport().creations;
  const t = useTranslations("creations");
  const locale = useLocale();
  const download = useDownload();
  const [item, setItem] = useState<Creation>();
  const [draft, setDraft] = useState<CreationDocument>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [restart, setRestart] = useState(0);
  const currentRequest = useRef<AbortController | null>(null);
  const refresh = useRefresh();
  const dirty = !!item && (!item.current || item.document !== draft);
  const preview = useMemo(() => item && draft ? renderCreation({ ...item, document: draft }) : "", [item, draft]);

  useEffect(() => () => currentRequest.current?.abort(), []);
  useEffect(() => {
    if (!api || id === "new") return;
    const controller = new AbortController();
    const { signal } = controller;
    void api.open(id, edition, signal).then(result => {
      if (!signal.aborted) { setItem(result); setDraft(result.document); }
    }).catch(() => { if (!signal.aborted) setError("unavailable"); });
    return () => controller.abort();
  }, [api, id, edition, restart]);

  useEffect(() => {
    if (!item || !api || busy || !refresh) return;
    const controller = new AbortController();
    const { signal } = controller;
    void api.check(item.id, item.current, item.libraryRevision, item.ticket, signal, item.revision < item.current ? item.revision : undefined).then(({ sources, stale }) => {
      if (signal.aborted) return;
      if (stale) setError("stale");
      if (sources.length !== item.sources.length) return;
      const updated = sources.some((s, i) => s.title !== item.sources[i].title || s.changed !== item.sources[i].changed ||
        JSON.stringify(s.pins) !== JSON.stringify(item.sources[i].pins));
      if (updated) setItem({ ...item, sources: sources.map((s, i) => ({ ...s, image: item.sources[i].image })) });
    }).catch(error => {
      if (signal.aborted) return;
      if (error?.status === 409 || error?.status === 401 || error?.status === 403) {
        setItem(undefined);
        setDraft(undefined);
        setError("unavailable");
      } else setError("failed");
    });
    return () => controller.abort();
  }, [refresh, item, api, busy]);

  useEffect(() => {
    if (!dirty) return;
    onDirtyChange?.(true);
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      onDirtyChange?.(false);
    };
  }, [dirty, onDirtyChange]);

  async function run(request: (api: CreationTransport, signal: AbortSignal) => Promise<Creation | void>, saving = false) {
    if (!api || busy) return;
    setBusy(true);
    setError("");
    const controller = new AbortController();
    currentRequest.current = controller;
    try {
      const result = await request(api, controller.signal);
      if (!result || controller.signal.aborted) return;
      if (saving && result.current && today?.onSave && item && draft) {
        today.onSave(JSON.stringify(item.document) !== JSON.stringify(draft));
      }
      setItem(result);
      setDraft(result.document);
      if (result.current && (id !== result.id || edition)) navigate(result.id);
    } catch (err) {
      if (controller.signal.aborted) return;
      const status = (err as {status?: number})?.status;
      if (status === 412) setError("stale");
      else if (status === 409 || status === 401) {
        setDraft(undefined);
        setItem(undefined);
        setError("unavailable");
      } else setError(status === 413 ? "limit" : status === 403 ? "noAI" : "failed");
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function exportCopy() {
    if (!item || !window.confirm(t("warning"))) return;
    void run(async (api, signal) => {
      const { html } = await api.export(item.id, item.revision, signal);
      if (signal.aborted) return;
      const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = item.document.title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_") + "-v" + item.revision + ".html";
      if (download) download(url, link.download); else link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    });
  }

  if (!api) return <p>{t("unavailable")}</p>;
  return <section className="om-studio">
    <div className="om-studio-row">
      <button type="button" className={secondary} disabled={busy} onClick={() => {
        if (!dirty || window.confirm(t("discard"))) navigate();
      }}><ArrowLeft size={16} />{t(today ? "backToday" : "title")}</button>
      {item && draft && <>
        {item.current > 0 && <select className="om-input" aria-label={t("versions")} disabled={busy}
          value={item.revision} onChange={e => {
            if (!dirty || window.confirm(t("discard"))) navigate(item.id, Number(e.target.value));
          }}>
          {item.editions.map(v => <option key={v.revision} value={v.revision}>v{v.revision} · {new Date(v.saved).toLocaleString(locale)}</option>)}
        </select>}
        <button type="button" className={primary} disabled={busy || error === "stale" || (!dirty && item.current === item.revision) ||
          !validDocument(draft, item.sources.length)} onClick={() => void run((api, signal) => api.write({
            action: "save", document: draft, id: item.id, revision: item.current, libraryRevision: item.libraryRevision,
            ticket: item.ticket, ...(item.revision < item.current && { restore: item.revision }),
          }, signal), true)}>{t(item.revision < item.current ? "restore" : item.update ? "saveEdition" : "save")}</button>
        {item.current > 0 && <button type="button" className={secondary} disabled={busy || dirty || error === "stale"} onClick={exportCopy}>
          <Download size={15} />{t("export")}</button>}
      </>}
      {busy && <span role="status">{t("working")}</span>}
    </div>
    {error && <div role="alert">{t(error)} {(error === "unavailable" || error === "stale") && <button className={secondary} type="button"
      onClick={() => {
        if (dirty && !window.confirm(t("discard"))) return;
        setItem(undefined); setDraft(undefined); setError(""); setRestart(n => n+1);
      }}>{t("retry")}</button>}</div>}
    {item?.follow && api.follow && item.revision === item.current && <details className="om-studio-follow">
      <summary>{t(item.follow.enabled ? "following" : "follow")}</summary>
      <p>{t("followHelp", { name: managerName })}</p>
      <button type="button" className={secondary} disabled={busy || dirty || error === "stale"}
        onClick={() => void run((transport, signal) => transport.follow!(item.id, item.current, item.libraryRevision,
          item.follow!.generation, !item.follow!.enabled, signal))}>{t(item.follow.enabled ? "stop" : "follow")}</button>
    </details>}
    {item?.update && <p role="status">{t("editionHint", { version: item.update.revision })}</p>}
    {item && draft ? <div className="om-studio-spread">
      <fieldset disabled={busy}>
        <label>{t("name")}<input className="om-input" value={draft.title} maxLength={140}
          onChange={e => setDraft({ ...draft, title: e.target.value })} /></label>
        <label>{t("intro")}<textarea className="om-input" rows={3} value={draft.intro} maxLength={2000}
          onChange={e => setDraft({ ...draft, intro: e.target.value })} /></label>
        <label>{t("layout")}<select className="om-input" value={draft.layout}
          onChange={e => setDraft({ ...draft, layout: e.target.value as CreationDocument["layout"] })}>
          {creationLayouts.map(layout => <option key={layout} value={layout}
            disabled={layout === "map" && !item.sources.some(s => s.pins.length)}>{t(layout)}</option>)}
        </select></label>
        {draft.layout === "map" && <small>{t(item.sources.some(s => s.pins.length) ? "places" : "noPins")}</small>}
        {item.sources.some(s => s.changed) && <p role="status">{t("changed")}</p>}
        {draft.pages.map((page, i) => {
          function update(change: Partial<CreationPage>) {
            setDraft({ ...draft!, pages: draft!.pages.map(p => p === page ? { ...p, ...change } : p) });
          }
          function move(delta: number) {
            const pages = [...draft!.pages];
            pages.splice(i, 1);
            pages.splice(i + delta, 0, page);
            setDraft({ ...draft!, pages });
          }
          const source = item.sources[page.source - 1];
          const ref = item.refs[page.source - 1];
          const changed = item.update?.changed.includes(page.source);
          const previous = changed && item.update?.previous.find(p => p.source === page.source);
          return <details key={page.source} open={(item.update ? changed : i === 0) || undefined}>
            <summary>{i+1} · {page.heading}{changed && " · " + t(previous ? "revisedPage" : "newPage")}</summary>
            {previous && <div>
              <strong>{t("previousText")}</strong>
              <p style={{ whiteSpace: "pre-wrap" }}>{previous.text}</p>
              <button type="button" className={secondary} onClick={() => update({ text: previous.text })}>{t("keepText")}</button>
            </div>}
            <small>{t("source")} [{page.source}] {ref.provider === "note"
              ? <a target="_blank" rel="noreferrer" href={"?view=notes&note=" + encodeURIComponent(ref.id)}>{source.title}</a>
              : source.title}</small>
            <label>{t("heading")}<input className="om-input" maxLength={160} value={page.heading}
              onChange={e => update({ heading: e.target.value })} /></label>
            <label>{t("date")}<input className="om-input" type="date" value={page.date}
              onChange={e => update({ date: e.target.value })} /></label>
            <label>{t("text")}<textarea className="om-input" rows={7} maxLength={8000} value={page.text}
              onChange={e => update({ text: e.target.value })} /></label>
            {draft.layout !== "timeline" && draft.pages.length > 1 && <div className="om-studio-row">
              <button className={secondary} type="button" disabled={!i} onClick={() => move(-1)}><ArrowUp size={15}/>{t("up")}</button>
              <button className={secondary} type="button" disabled={i === draft.pages.length-1} onClick={() => move(1)}><ArrowDown size={15}/>{t("down")}</button>
            </div>}
          </details>;
        })}
      </fieldset>
      <iframe title={t("preview")} sandbox="" referrerPolicy="no-referrer" srcDoc={preview} />
    </div> : id === "new" && error !== "unavailable" ?
      <Picker today={today} api={api} managerName={managerName} busy={busy} prepare={(refs, prompt) =>
        void run((api, signal) => api.write({ action: "prepare", refs, locale: today?.locale ?? locale, prompt, review: today?.review }, signal))} />
      : !error && <p role="status">{t("working")}</p>}
  </section>;
}
function Picker({ api, today, managerName, busy, prepare }: {
  today?: TodayOffer;
  api: CreationTransport; managerName: string; busy: boolean; prepare: (refs: Reference[], prompt?: string) => void;
}) {
  const t = useTranslations("creations");
  const [from, setFrom] = useState(() => localNoteDate(new Date(Date.now() - 30 * 86400000)));
  const [to, setTo] = useState(() => localNoteDate());
  const [choices, setChoices] = useState<Choice[]>();
  const [selected, setSelected] = useState<Reference[]>([]);
  const [query, setQuery] = useState("");
  const [prompt, setPrompt] = useState(today?.proposal ?? "");
  const review = today?.review;
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const refresh = useRefresh();
  useEffect(() => {
    if (!from || !to || from > to) return;
    const controller = new AbortController();
    const { signal } = controller;
    const lookup = review ? api.todaySources(review, signal) : api.choices(from, to, signal);
    void lookup.then(({ choices }) => {
      if (signal.aborted) return;
      setChoices(choices);
      setSelected(old => review
        ? choices.map(c => ({ ...c.ref, photo: c.hasPhoto && old.some(ref => ref.stamp === c.ref.stamp && ref.photo) }))
        : old.filter(ref => choices.some(c => c.ref.stamp === ref.stamp)));
      setFailed(false);
    }).catch(() => {
      if (!signal.aborted) { setFailed(true); setChoices(undefined); setSelected([]); }
    });
    return () => controller.abort();
  }, [api, from, to, attempt, refresh, review]);
  const visible = choices?.filter(c => (c.title + " " + c.text).toLowerCase().includes(query.toLowerCase().trim()));
  return <fieldset disabled={busy} className="om-studio-picker">
    <h2>{today ? today.proposal : t("new")}</h2>
    <small>{t(today ? "todayHint" : "hint")}</small>
    {!today && <div className="om-studio-row">
      <label>{t("from")}<input className="om-input" type="date" value={from}
        onChange={e => { setChoices(undefined); setFrom(e.target.value); }} /></label>
      <label>{t("to")}<input className="om-input" type="date" value={to}
        onChange={e => { setChoices(undefined); setTo(e.target.value); }} /></label>
      <label>{t("search")}<input className="om-input" type="search" value={query} onChange={e => setQuery(e.target.value)} /></label>
    </div>}
    <div className="om-studio-choices">
      {failed ? <button className={secondary} type="button" onClick={() => setAttempt(n => n+1)}>{t("retry")}</button>
        : !from || !to || from > to ? t("dates") : !visible ? t("working") : !visible.length ? t("none") : visible.map(c => {
          const current = selected.find(s => s.stamp === c.ref.stamp);
          return <div key={c.ref.stamp}>
            <label>{!today && <input type="checkbox" checked={!!current} disabled={!current && selected.length >= 12}
              onChange={() => setSelected(current ? selected.filter(s => s !== current) : [...selected, c.ref])} />}
              <span>{c.title}<small>{today ? c.text : c.text.slice(0, 160)}</small></span></label>
            {current && c.hasPhoto && <label><input type="checkbox" checked={current.photo}
              onChange={e => setSelected(selected.map(s => s === current ? { ...s, photo: e.target.checked } : s))} />{t("photo")}</label>}
          </div>;
        })}
    </div>
    <div className="om-studio-row">
      {!today && <strong>{selected.length} / 12</strong>}
      <button className={primary} type="button" disabled={!choices || !selected.length} onClick={() => prepare(selected)}>{t("manual")}</button>
    </div>
    {!today && choices && selected.length > 0 && <details>
      <summary>{t("review")}</summary>
      {selected.map((ref, i) => {
        const source = choices.find(c => c.ref.stamp === ref.stamp);
        if (!source) return null;
        return <details key={ref.stamp}>
          <summary>{i+1} · {source.title} {ref.photo && " · " + t("photo")}</summary>
          <p>{source.text.slice(0, 2000)}</p>
          <button type="button" className={secondary} onClick={() => setSelected(selected.filter(s => s !== ref))}>
            {t("remove")}
          </button>
        </details>;
      })}
    </details>}
    <label>{t("request", { name: managerName })}<textarea className="om-input" rows={2} maxLength={1200} value={prompt}
      onChange={e => setPrompt(e.target.value)} /></label>
    <small>{t(today ? "todayConsent" : "consent")}</small>
    <div><button type="button" className={secondary} disabled={!choices || !selected.length || !prompt.trim()}
      onClick={() => prepare(selected, prompt.trim())}><Sparkles size={16} />{t("ai", { name: managerName })}</button></div>
  </fieldset>;
}
