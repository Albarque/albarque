"use client";
import Image from "next/image";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, Camera, PenLine, Search, X } from "lucide-react";
import { matchRanges, searchTerms, snippetOf } from "@/lib/extensions/journal-search";
import { mediaIds, richTextPlain } from "@/lib/extensions/journal";
import { useBrowserState } from "@/lib/use-render-inputs";
import type { JournalCursor } from "@/lib/server/extensions/journal";
import type { JournalDay } from "@/lib/server/extensions/runtime";
import { Calendar } from "./Calendar";
import { configOf, type Block, type JournalCtx } from "./context";
import { dayName, RemovalNotes, useDay, useEntryActions } from "./Day";
import { EntryEditor, type Privacy } from "./Editor";
import { EntryPage } from "./EntryPage";
import { listedItem, type Item } from "./items";
import { formatDay, journalApi, localToday, markOptions, type JournalConfig } from "./journal-client";
import { useRemovals } from "./removals";
import styles from "./journal.module.css";
/**
 * Every entry, to reread and to search: a calendar to jump to a day, and the
 * entries themselves in full, newest first, loading more as you go.
 */

const PAGE = 15, RESULTS = 30;
const SEARCH_WAIT = 250;
type Stream = { items: Item[]; next: JournalCursor | null; companion?: Privacy; for: string; search: boolean };

export function MonthBlock({ block, ctx }: { block: Block<"month">; ctx: JournalCtx }) {
  const { copy, locale } = ctx;
  const config = configOf(ctx, block);
  const id = config.manifest.id;
  const marks = markOptions(config, locale);
  const { hidden } = useRemovals();

  /* ---------- What to show ---------- */
  const [anchor, setAnchor] = useBrowserState<string | null>(null, () => {
    const date = new URLSearchParams(window.location.search).get("date");
    return date && /^\d{4}-\d{2}-\d{2}$/.test(date) && date <= localToday() ? date : null;
  });
  const [typed, setTyped] = useState("");
  const [query, setQuery] = useState("");
  const [mark, setMark] = useState<string | null>(null);
  const [photos, setPhotos] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const timer = setTimeout(() => setQuery(typed.trim()), typed.trim() ? SEARCH_WAIT : 0);
    return () => clearTimeout(timer);
  }, [typed]);
  const terms = useMemo(() => searchTerms(query), [query]);
  const filtered = terms.length > 0 || mark !== null || photos;
  const wanted = JSON.stringify({ to: anchor ?? undefined, query: terms.length ? query : undefined, mark: mark ?? undefined, photos: photos || undefined });

  /* ---------- The entries ---------- */
  const [stream, setStream] = useState<Stream | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const request = useRef<AbortController | null>(null);
  const count = useRef(0);
  const { reload } = ctx;
  const latest = useRef(config);
  useEffect(() => { latest.current = config; count.current = stream?.items.length ?? 0; });
  const load = useCallback((from: JournalCursor | null, size: number) => {
    request.current?.abort();
    const mine = new AbortController();
    request.current = mine;
    setLoading(true);
    setFailed(false);
    return journalApi.page(id, { ...JSON.parse(wanted) as object, ...(from ?? {}), limit: size }, mine.signal).then((page) => {
      const items = page.entries.map((e) => listedItem(latest.current, e));
      setStream((old) => ({ items: from && old ? [...old.items, ...items.filter((i) => !old.items.some((o) => o.key === i.key))] : items, next: page.next, companion: page.companion, for: wanted, search: Boolean((JSON.parse(wanted) as { query?: string }).query) }));
      setLoading(false);
    }).catch((error: { status?: number }) => {
      if (mine.signal.aborted) return;
      setLoading(false);
      if (error.status === 423) reload(); else setFailed(true);
    });
  }, [id, wanted, reload]);
  const size = terms.length ? RESULTS : PAGE;
  useEffect(() => {
    // After a change, as many entries are read as were on screen, so the place isn't lost.
    void load(null, revision ? Math.min(500, Math.max(size, count.current)) : size);
    return () => request.current?.abort();
  }, [load, size, revision]);
  // Only a list that answers what is asked for now goes on from where it ended.
  const arrived = stream?.for === wanted;
  const next = arrived ? stream.next : null;
  const more = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const button = more.current;
    if (!button || !next || loading || failed || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([seen]) => { if (seen.isIntersecting) void load(next, size); }, { rootMargin: "600px" });
    observer.observe(button);
    return () => observer.disconnect();
  }, [next, loading, failed, load, size]);

  /* ---------- The calendar ---------- */
  const [month, setMonth] = useState(() => (anchor ?? `${block.month}-01`).slice(0, 7));
  const [days, setDays] = useState<Record<string, JournalDay[]>>(() => ({ [block.month]: block.days }));
  const [calendarOpen, setCalendarOpen] = useState(false);
  useEffect(() => {
    const asked = new AbortController();
    journalApi.month(id, month, asked.signal).then((r) => setDays((all) => ({ ...all, [r.month]: r.days }))).catch(() => undefined);
    return () => asked.abort();
  }, [id, month, revision]);

  // A different place to read from starts at its top, once it is on the page.
  const top = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  useLayoutEffect(() => {
    if (!arrived || !moved.current) return;
    moved.current = false;
    top.current?.scrollIntoView?.({ block: "start" });
  }, [arrived]);
  const changed = useCallback(() => setRevision((n) => n + 1), []);
  const { open, dialog } = useDay(ctx, config, { address: false, terms, onClosed: useCallback((did: boolean) => { if (did) changed(); }, [changed]) });
  const goTo = (date: string | null) => {
    setAnchor(date);
    setTyped("");
    setQuery("");
    setMark(null);
    setPhotos(false);
    setEditing(null);
    setCalendarOpen(false);
    if (date) setMonth(date.slice(0, 7));
    moved.current = true;
  };

  /* ---------- Changing an entry in place ---------- */
  const [editing, setEditing] = useState<string | null>(null);
  const actions = useEntryActions({ ctx, config, onRemoved: () => setEditing(null), onMoved: () => { setEditing(null); changed(); } });
  const entryOf = useRef(new Map<string, HTMLElement>());
  const done = (item: Item) => {
    setEditing(null);
    changed();
    setTimeout(() => entryOf.current.get(item.key)?.querySelector<HTMLElement>("[data-edit]")?.focus(), 0);
  };

  // What was found for other words, or a page of entries, isn't an answer to this search.
  const searching = terms.length > 0;
  const relevant = arrived || (searching ? stream?.search : !stream?.search);
  const shown = (relevant ? stream?.items ?? [] : []).filter((i) => !(i.draft.entryId && hidden.has(i.draft.entryId)) && !i.draft.removed);
  const nothingThatDay = anchor && !filtered && arrived && !shown.some((i) => i.draft.target.date === anchor);
  const total = copy(next ? `${shown.length}+ entries` : `${shown.length} ${shown.length === 1 ? "entry" : "entries"}`, next ? `${shown.length} 篇以上` : `${shown.length} 篇`, next ? `${shown.length}件以上` : `${shown.length}件`);
  return (
    <section className={styles.entries}>
      <div className={styles.finder}>
        <div className={styles.search} role="search" data-tour="diary-search">
          <Search size={16} aria-hidden="true" />
          <input type="search" value={typed} maxLength={200} placeholder={copy("Search your diary", "搜索日记", "日記を検索")} aria-label={copy("Search your diary", "搜索日记", "日記を検索")}
            onChange={(e) => { setTyped(e.target.value); if (anchor) setAnchor(null); }} onKeyDown={(e) => { if (e.key === "Escape" && typed) { e.preventDefault(); setTyped(""); } }} />
          {typed ? <button type="button" aria-label={copy("Clear search", "清除搜索", "検索をクリア")} onClick={() => setTyped("")}><X size={15} aria-hidden="true" /></button> : null}
        </div>
        <div className={styles.chips} role="group" aria-label={copy("Show only", "只显示", "絞り込み")}>
          {marks.map((m) => <button key={m.key} type="button" className={styles.chip} data-icon="" aria-pressed={mark === m.key} title={m.label} aria-label={m.label} onClick={() => setMark(mark === m.key ? null : m.key)}>{m.icon}</button>)}
          <button type="button" className={styles.chip} aria-pressed={photos} onClick={() => setPhotos(!photos)}><Camera size={14} aria-hidden="true" />{copy("Photos", "有照片", "写真あり")}</button>
        </div>
        <button type="button" className={styles.calendarToggle} aria-expanded={calendarOpen} onClick={() => setCalendarOpen((v) => !v)}><CalendarDays size={15} aria-hidden="true" />{copy("Calendar", "日历", "カレンダー")}</button>
        <div className={styles.calendarFold} data-open={calendarOpen ? "true" : undefined}>
          <Calendar ctx={ctx} config={config} month={month} days={days[month] ?? []} selected={anchor} onMonth={setMonth} onDay={goTo} />
        </div>
      </div>

      <div className={styles.stream} ref={top} aria-busy={loading}>
        <p className="om-sr-only" role="status">{filtered && arrived && !loading ? total : ""}</p>
        {filtered ? (
          <div className={styles.streamHead}><span className={styles.muted}>{arrived ? total : copy("Searching…", "搜索中…", "検索中…")}</span>
            <button type="button" className={styles.link} onClick={() => goTo(null)}>{copy("Show everything", "显示全部", "すべて表示")}</button></div>
        ) : anchor ? (
          <div className={styles.streamHead}>
            <span>{nothingThatDay ? copy(`Nothing is written on ${dayName(anchor, locale)}. Earlier entries follow.`, `${dayName(anchor, locale)}没有日记，下面是更早的日记。`, `${dayName(anchor, locale)}の日記はありません。それより前の日記を表示しています。`)
              : copy(`From ${dayName(anchor, locale)} back`, `从${dayName(anchor, locale)}往前`, `${dayName(anchor, locale)}から前へ`)}</span>
            <button type="button" className={styles.link} onClick={() => open(anchor)}><PenLine size={14} aria-hidden="true" />{nothingThatDay ? copy("Write about this day", "写写这一天", "この日のことを書く") : copy("Open this day", "打开这一天", "この日を開く")}</button>
            <button type="button" className={styles.link} onClick={() => goTo(null)}>{copy("Back to newest", "回到最新", "最新に戻る")}</button>
          </div>
        ) : null}
        <RemovalNotes ctx={ctx} />
        {arrived && !shown.length && !next && !failed ? (
          <p className={styles.empty}>{filtered ? copy("No entries match.", "没有匹配的日记。", "一致する日記はありません。") : anchor ? null : copy("Your entries will appear here once you write one.", "写下第一篇后，日记会显示在这里。", "日記を書くと、ここに表示されます。")}</p>
        ) : null}
        {terms.length ? (
          <ol className={styles.results}>{shown.map((item) => <li key={item.key}><Result ctx={ctx} config={config} item={item} terms={terms} onOpen={() => open(item.draft.target.date)} /></li>)}</ol>
        ) : shown.map((item, index) => {
          const { date } = item.draft.target;
          const month = date.slice(0, 7);
          const heading = month !== shown[index - 1]?.draft.target.date.slice(0, 7) ? <h2 key={`month-${month}`} className={styles.monthName}>{formatDay(`${month}-01`, locale, { year: "numeric", month: "long" })}</h2> : null;
          return [heading, (
            <article key={item.key} className={styles.streamEntry} aria-label={formatDay(date, locale)} ref={(el) => { if (el) entryOf.current.set(item.key, el); else entryOf.current.delete(item.key); }}>
              {editing === item.key ? (
                <>
                  <h3 className={styles.subhead}>{formatDay(date, locale)}</h3>
                  <EntryEditor ctx={ctx} config={config} draft={item.draft} extras={item.extras} companion={stream?.companion} autoFocus onDelete={() => actions.askDelete(item)} onMove={() => actions.askMove(item)} onDone={() => done(item)} />
                </>
              ) : <EntryPage id={item.draft.entryId} ctx={ctx} config={config} date={date} data={item.draft.data} writtenAt={item.writtenAt} mentions={item.extras.mentions} shorten onEdit={() => setEditing(item.key)} menu={actions.menu(item)} />}
            </article>
          )];
        })}
        {failed ? <p className={styles.note} role="alert" data-tone="bad">{copy("Entries couldn't be loaded.", "无法加载日记。", "日記を読み込めませんでした。")}
          <button type="button" className={styles.link} onClick={() => void load(next, size)}>{copy("Try again", "重试", "もう一度試す")}</button></p> : null}
        {!relevant && loading && !filtered ? <p className={styles.loading}>{copy("Loading…", "加载中…", "読み込み中…")}</p> : null}
        {next && !failed ? <button ref={more} type="button" className={styles.add} disabled={loading} onClick={() => void load(next, size)}>{loading ? copy("Loading…", "加载中…", "読み込み中…") : copy("Show more", "显示更多", "さらに表示")}</button> : null}
      </div>
      {actions.dialog}
      {dialog}
    </section>
  );
}
/** One search result: the day, and the words around what matched. */
function Result({ ctx, config, item, terms, onOpen }: { ctx: JournalCtx; config: JournalConfig; item: Item; terms: string[]; onOpen: () => void }) {
  const { fields } = config;
  const { data, target } = item.draft;
  const mark = fields.mark ? markOptions(config, ctx.locale).find((m) => m.key === data[fields.mark!]) : undefined;
  const snippet = snippetOf(richTextPlain(data[fields.text]), terms);
  const ranges = matchRanges(snippet, terms);
  const photo = fields.media ? mediaIds(data[fields.media])[0] : undefined;
  return (
    <button type="button" className={styles.result} onClick={onOpen}>
      <span className={styles.resultText}>
        <strong>{dayName(target.date, ctx.locale)}{mark ? <span role="img" aria-label={mark.label}> {mark.icon}</span> : null}</strong>
        <span>{ranges.flatMap(([from, to], i) => [snippet.slice(i ? ranges[i - 1][1] : 0, from), <mark key={from}>{snippet.slice(from, to)}</mark>])}{snippet.slice(ranges[ranges.length - 1]?.[1] ?? 0)}</span>
      </span>
      {photo ? <Image unoptimized width={56} height={56} src={journalApi.mediaSrc(config.manifest.id, photo)} alt="" loading="lazy" /> : null}
    </button>
  );
}
