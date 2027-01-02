"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BookOpen, FileDown, Printer } from "lucide-react";
import { mediaIds } from "@/lib/extensions/journal";
import type { RecordData } from "@/lib/extensions/records";
import type { ResolvedBlock } from "@/lib/server/extensions/runtime";
import { text } from "../copy";
import { EntryPage, type JournalCtx } from "./Journal";
import { formatDay, journalApi, localToday, type JournalConfig } from "./journal-client";
import { useRemovals } from "./removals";
import styles from "./journal.module.css";
type Block = Extract<ResolvedBlock, { type: "book" }>;
type Entry = { id: string; date: string; data: RecordData; createdAt: string };
type PageSize = "A4" | "A5" | "Letter";
type DesktopPdf = { savePdf?: (request: { fileName: string; pageSize: PageSize; pageNumbers: boolean }) => Promise<{ saved: boolean }> };
const PREVIEW = 8;
const entryCount = (n: number) => `${n} ${n === 1 ? "entry" : "entries"}`;
/** The cover fills the first page: the page height less its margins. */
const COVER: Record<PageSize, string> = { A4: "250mm", A5: "170mm", Letter: "235mm" };
const desktop = () => (typeof window === "undefined" ? undefined : (window as Window & { albarqueDesktop?: DesktopPdf }).albarqueDesktop);
/** Waits until every picture inside has loaded (or failed), so nothing prints blank. */
function imagesReady(root: HTMLElement | null, timeout = 20_000) {
  const images = root ? [...root.querySelectorAll("img")] : [];
  const each = images.map((img) => (img.complete ? Promise.resolve() : new Promise<void>((done) => {
    img.addEventListener("load", () => done(), { once: true });
    img.addEventListener("error", () => done(), { once: true });
  })));
  return Promise.race([Promise.all(each), new Promise((done) => setTimeout(done, timeout))]);
}
/** A book of the diary over a year or a date range, in each page's own look, printed or saved as a PDF. */
export function BookBlock({ block, ctx }: { block: Block; ctx: JournalCtx }) {
  const c = ctx.copy;
  const config: JournalConfig = { manifest: ctx.manifest, collection: block.collection, fields: block.fields };
  const today = localToday();
  const [range, setRange] = useState<"year" | "custom">("year");
  const [year, setYear] = useState(block.years[0]?.year ?? today.slice(0, 4));
  const [from, setFrom] = useState(`${today.slice(0, 4)}-01-01`);
  const [to, setTo] = useState(today);
  const start = range === "year" ? `${year}-01-01` : from;
  const end = range === "year" ? (`${year}-12-31` > today ? today : `${year}-12-31`) : to;
  const name = text(ctx.manifest.name, ctx.locale);
  const [title, setTitle] = useState<string | null>(null);
  const cover = title ?? (range === "year" ? `${name} ${year}` : name);
  const [withAlba, setWithAlba] = useState(true);
  const [newPage, setNewPage] = useState(false);
  const [size, setSize] = useState<PageSize>("A4");
  const [entries, setEntries] = useState<Entry[] | null>(!start || !end || start > end ? [] : null);
  const [failed, setFailed] = useState(false);
  const [printing, setPrinting] = useState<"pdf" | "print" | null>(null);
  const [saved, setSaved] = useState(false);
  const printRoot = useRef<HTMLDivElement>(null);
  const { author, status, media } = block.fields;

  if (useInputsChanged(ctx.manifest, block.collection, start, end, author, status)) {
    setEntries(!start || !end || start > end ? [] : null);
    setFailed(false);
  }
  useEffect(() => {
    if (!start || !end || start > end) return;
    let live = true;
    journalApi.range(ctx.manifest.id, block.collection, start, end).then((records) => {
      if (!live) return;
      const dateField = ctx.manifest.collections.find((x) => x.id === block.collection)?.dateField ?? "date";
      setEntries(records
        // Alba's entries that are still waiting for you never go in a book.
        .filter((r) => !(author && status && r.data[author] === "alba" && r.data[status] === "proposed"))
        .map((r) => ({ id: r.id, date: String(r.data[dateField] ?? ""), data: r.data, createdAt: r.createdAt }))
        .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt)));
    }).catch(() => { if (live) { setFailed(true); setEntries([]); } });
    return () => { live = false; };
  }, [ctx.manifest, block.collection, start, end, author, status]);

  const { hidden, finished } = useRemovals();
  const pages = useMemo(() => (entries ?? []).filter((e) => !hidden.has(e.id) && (withAlba || !author || e.data[author] !== "alba")), [entries, hidden, withAlba, author]);
  // How many entries a year has comes with the view, so that is read again once a deleted one is gone for good.
  const { reload } = ctx, known = useRef(finished);
  useEffect(() => {
    if (known.current === finished) return;
    known.current = finished;
    reload(true);
  }, [finished, reload]);
  // The chosen year stays in the list when its last entry is deleted.
  const years = block.years.some((y) => y.year === year) ? block.years : [...block.years, { year, entries: 0 }].sort((a, b) => b.year.localeCompare(a.year));
  const photos = media ? pages.reduce((n, e) => n + mediaIds(e.data[media]).length, 0) : 0;
  const pdf = Boolean(desktop()?.savePdf);

  useEffect(() => {
    if (!printing) return;
    let live = true;
    const html = document.documentElement;
    (async () => {
      await imagesReady(printRoot.current);
      if (!live) return;
      html.dataset.bookPrinting = "true";
      // Pages print in their light look, whatever the app's theme; the app is hidden while printing.
      const theme = html.dataset.theme;
      if (theme === "dark") html.dataset.theme = "light";
      try {
        if (printing === "pdf") {
          const result = await desktop()?.savePdf?.({ fileName: cover, pageSize: size, pageNumbers: true });
          if (result?.saved) setSaved(true);
        } else {
          window.print();
        }
      } finally {
        if (theme === "dark") html.dataset.theme = theme;
        delete html.dataset.bookPrinting;
        if (live) setPrinting(null);
      }
    })();
    return () => { live = false; delete html.dataset.bookPrinting; };
  }, [printing, cover, size]);

  const span = start && end ? `${formatDay(start, ctx.locale, { year: "numeric", month: "long", day: "numeric" })} – ${formatDay(end, ctx.locale, { year: "numeric", month: "long", day: "numeric" })}` : "";
  const book = (all: boolean) => (
    <>
      <section className={styles.bookCover} style={all ? { minBlockSize: COVER[size] } : undefined}>
        <BookOpen size={28} aria-hidden="true" />
        <h1>{cover}</h1>
        <p>{span}</p>
        <p className={styles.muted}>{c(entryCount(pages.length), `${pages.length} 篇日记`, `${pages.length}件の日記`)}</p>
      </section>
      <BookPages ctx={ctx} config={config} entries={all ? pages : pages.slice(0, PREVIEW)} newPage={newPage} />
    </>
  );

  return (
    <section className={styles.section}>
      <div className={styles.sectionHead}>
        <h2 className={styles.dayTitle}>{block.label}</h2>
        <span className={styles.muted}>{c("Your entries in each page's own look, ready to print or keep as a PDF.", "按每页原本的样子排好，可以打印或存成 PDF。", "各ページの見た目のまま並べて、印刷や PDF 保存ができます。")}</span>
      </div>
      <div className={styles.bookOptions}>
        <fieldset className={styles.bookRange}>
          <legend>{c("Which days", "哪些日子", "期間")}</legend>
          <label><input type="radio" name="book-range" checked={range === "year"} onChange={() => setRange("year")} />{c("A year", "一整年", "1年分")}</label>
          <select value={year} disabled={range !== "year"} onChange={(e) => { setYear(e.target.value); setTitle(null); }} aria-label={c("Year", "年份", "年")}>
            {years.map((y) => (
              <option key={y.year} value={y.year}>{y.year} · {c(entryCount(y.entries), `${y.entries} 篇`, `${y.entries}件`)}</option>
            ))}
          </select>
          <label><input type="radio" name="book-range" checked={range === "custom"} onChange={() => setRange("custom")} />{c("From", "从", "開始")}</label>
          <input type="date" value={from} max={to} disabled={range !== "custom"} onChange={(e) => setFrom(e.target.value)} aria-label={c("From", "从", "開始")} />
          <span>{c("to", "到", "〜")}</span>
          <input type="date" value={to} min={from} max={today} disabled={range !== "custom"} onChange={(e) => setTo(e.target.value)} aria-label={c("To", "到", "終了")} />
        </fieldset>
        <label className={styles.bookField}>
          <span>{c("Title", "书名", "タイトル")}</span>
          <input type="text" value={cover} maxLength={80} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className={styles.bookField}>
          <span>{c("Paper", "纸张", "用紙")}</span>
          <select value={size} onChange={(e) => setSize(e.target.value as PageSize)}>
            <option value="A4">A4</option>
            <option value="A5">A5</option>
            <option value="Letter">Letter</option>
          </select>
        </label>
        {author && entries?.some((e) => e.data[author] === "alba") ? <label className={styles.bookCheck}><input type="checkbox" checked={withAlba} onChange={(e) => setWithAlba(e.target.checked)} />{c("Include Alba's entries and recaps you kept", "包括你保留的 Alba 日记和回顾", "残した Alba の日記とふりかえりも入れる")}</label> : null}
        <label className={styles.bookCheck}><input type="checkbox" checked={newPage} onChange={(e) => setNewPage(e.target.checked)} />{c("Start each day on a new page", "每天从新的一页开始", "1日ごとに改ページ")}</label>
      </div>
      <div className={styles.bookActions}>
        {pdf ? (
          <button type="button" className="om-button om-button-primary" disabled={!pages.length || Boolean(printing)} onClick={() => { setSaved(false); setPrinting("pdf"); }}>
            <FileDown size={15} aria-hidden="true" />{printing === "pdf" ? c("Making the PDF…", "正在生成 PDF…", "PDF を作成中…") : c("Save as PDF", "存为 PDF", "PDF で保存")}
          </button>
        ) : null}
        <button type="button" className={`om-button ${pdf ? "om-button-secondary" : "om-button-primary"}`} disabled={!pages.length || Boolean(printing)} onClick={() => setPrinting("print")}>
          <Printer size={15} aria-hidden="true" />{c("Print", "打印", "印刷")}
        </button>
        <span className={styles.muted} role="status">
          {entries === null ? c("Gathering your entries…", "正在整理日记…", "日記を集めています…")
            : saved ? c("Saved. Your book stays on this computer.", "已保存，这本书只在你的电脑上。", "保存しました。本はこのパソコンにだけあります。")
            : c(`${entryCount(pages.length)} and ${photos} ${photos === 1 ? "photo" : "photos"}. Private entries are included. The file stays on this computer until you share it.`,
              `${pages.length} 篇日记，${photos} 张照片。私密日记也会包括在内；除非你分享文件，否则不会离开这台电脑。`,
              `日記${pages.length}件、写真${photos}枚。非公開の日記も入ります。ファイルを共有しない限り、このパソコンから出ません。`)}
        </span>
      </div>
      {failed ? <p className={styles.error}>{c("Couldn't load your entries. Try again.", "无法载入日记，请重试。", "日記を読み込めませんでした。もう一度お試しください。")}</p> : null}
      {entries !== null && !pages.length && !failed ? <p className={styles.empty}>{c("No entries on these days yet.", "这些日子还没有日记。", "この期間の日記はまだありません。")}</p> : null}
      {pages.length ? (
        <div className={styles.bookPreview} aria-label={c("Preview", "预览", "プレビュー")}>
          {book(false)}
          {pages.length > PREVIEW ? <p className={styles.muted}>{c(`The preview shows the first ${PREVIEW} entries; the book has all ${pages.length}.`, `预览只显示前 ${PREVIEW} 篇，书里有全部 ${pages.length} 篇。`, `プレビューは最初の${PREVIEW}件です。本には${pages.length}件すべて入ります。`)}</p> : null}
        </div>
      ) : null}
      {printing ? createPortal(
        <div ref={printRoot} className={styles.printRoot} data-size={size} data-book-print="">
          {/* Page-wide print rules live here, not in the CSS module, which allows only rules on its own classes. */}
          <style>{`@page { size: ${size}; margin: 15mm 14mm 17mm; }
@media print {
  html[data-book-printing] body > *:not([data-book-print]) { display: none !important; }
  html[data-book-printing], html[data-book-printing] body { block-size: auto !important; min-block-size: 0 !important; overflow: visible !important; background: #fff !important; color-scheme: light; }
}`}</style>
          {book(true)}
        </div>, document.body) : null}
    </section>
  );
}
function BookPages({ ctx, config, entries, newPage }: { ctx: JournalCtx; config: JournalConfig; entries: Entry[]; newPage: boolean }) {
  return (
    <div className={styles.bookPages} data-new-page={newPage ? "true" : undefined}>
      {entries.map((e, index) => {
        const heading = e.date.slice(0, 7) !== entries[index - 1]?.date.slice(0, 7) ? <h2 key={`m-${e.date.slice(0, 7)}`} className={styles.bookMonth}>{formatDay(`${e.date.slice(0, 7)}-01`, ctx.locale, { year: "numeric", month: "long" })}</h2> : null;
        return [heading, <div key={e.id} className={styles.bookEntry}><EntryPage ctx={ctx} config={config} date={e.date} data={e.data} book /></div>];
      })}
    </div>
  );
}
