"use client";
import { useClock } from "@/lib/use-render-inputs";
import { useEffect, useMemo, useState } from "react";
import { BookOpen, FileText, Archive, ArchiveRestore, FolderPlus, LayoutGrid, List, NotebookPen, Pin, PinOff, Search } from "lucide-react";
import { usePathname } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { initialLibraryState, isLibraryNote, type LibraryAction, type LibraryResult, type LibraryState } from "@/lib/knowledge-library";
import { navigateClient } from "@/lib/client-navigation";
import type { KnowledgeFile } from "@/lib/knowledge-files";
import { useProductTransport } from "@/lib/product-transport/context";
import type { Note } from "@/lib/types";
import { useCreationList } from "./useCreationList";
import type { CreationSummary } from "@/lib/creations";
import "./knowledge-library.css";
type LibraryItem = {
  id: string;
  library: LibraryState;
  kind: "note" | "pdf" | "docx" | "creation";
  work?: CreationSummary;
  title: string;
  folder?: string | null;
  body?: string;
  author?: Note["createdBy"];
  created?: number;
  modified?: number;
  query: string;
};
const sorts = ["newest", "oldest", "modified", "relevant", "name", "type"] as const;
type Sort = typeof sorts[number];
function timestamp(value?: string) {
  const time = value ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? time : undefined;
}
// References only. Files supply metadata through the existing account-scoped list.
function libraryItems(notes: Note[], files: KnowledgeFile[], creations: CreationSummary[]): LibraryItem[] {
  const items: LibraryItem[] = [];
  for (const note of notes) {
    if (!isLibraryNote(note)) continue;
    items.push({
      id: note.id, library: note.library ?? initialLibraryState,
      kind: "note", title: note.title, folder: note.folderPath, body: note.bodyMd,
      author: note.createdBy, created: timestamp(note.createdAt), modified: timestamp(note.updatedAt),
      query: "view=notes&note=" + encodeURIComponent(note.id),
    });
  }
  for (const file of files) {
    items.push({
      id: file.id, library: file.library ?? initialLibraryState, author: file.createdBy,
      kind: file.kind, title: file.title, folder: file.folder, created: timestamp(file.created_at),
      query: "view=files&file=" + encodeURIComponent(file.id),
    });
  }
  for (const work of creations) {
    items.push({ kind: "creation", work, id: work.id, title: work.title, library: work.library, author: work.author,
      created: timestamp(work.created), modified: timestamp(work.modified),
      query: "view=creations&creation=" + encodeURIComponent(work.id) });
  }
  return items;
}
function compareDates(a: number | undefined, b: number | undefined, ascending: boolean) {
  // Keep undated items last in both directions.
  if (a === undefined || b === undefined) return Number(a === undefined) - Number(b === undefined);
  return ascending ? a - b : b - a;
}
const noFiles: KnowledgeFile[] = [];
function useFileList(enabled: boolean) {
  const api = useProductTransport().knowledgeFiles;
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ api: typeof api; attempt: number; files?: KnowledgeFile[] }>();
  useEffect(() => {
    if (!api || !enabled) return;
    const controller = new AbortController();
    const { signal } = controller;
    void api.list(signal, true).then(({ files }) => {
      if (!signal.aborted) setResult({ api, attempt, files });
    }).catch(() => {
      if (!signal.aborted) setResult({ api, attempt });
    });
    return () => controller.abort();
  }, [api, attempt, enabled]);

  const current = result && result.api === api && result.attempt === attempt ? result : undefined;
  return {
    files: current?.files ?? noFiles,
    loading: Boolean(enabled && api && !current),
    failed: Boolean(current && !current.files),
    organize: api?.organize,
    updateFile(id: string, library: LibraryState) {
      setResult(old => old?.files ? { ...old, files: old.files.map(file => file.id === id ? { ...file, library } : file) } : old);
    },
    retry: () => setAttempt(n => n + 1),
  };
}
export function KnowledgeLibrary({ notes, managerName, onNoteChange, creationsOnly = false }: {
  creationsOnly?: boolean;
  notes: Note[];
  managerName: string;
  onNoteChange?: (id: string, result: LibraryResult) => void;
}) {
  const t = useTranslations("knowledgeLibrary");
  const locale = useLocale();
  const pathname = usePathname();
  const works = useCreationList();
  const ct = useTranslations("creations");
  const fileList = useFileList(!creationsOnly);
  const { files, organize, updateFile } = fileList;
  const loading = fileList.loading || works.loading;
  const failed = (!creationsOnly && fileList.failed) || works.failed;
  function retry() { fileList.retry(); works.retry(); }
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("all");
  const [author, setAuthor] = useState("anyone");
  const [sort, setSort] = useState<Sort>("newest");
  const [layout, setLayout] = useState<"grid" | "list">("grid");
  const items = useMemo(() => libraryItems(creationsOnly ? [] : notes, creationsOnly ? [] : files, works.items),
    [creationsOnly, notes, files, works.items]);
  const dates = useMemo(() => new Intl.DateTimeFormat(locale, { dateStyle: "medium" }), [locale]);

  const [view, setView] = useState("allItems");
  const [collection, setCollection] = useState("");
  const [open, setOpen] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [undo, setUndo] = useState("");
  const undoItem = items.find(item => item.query === undo && item.library.archived);
  const collections = useMemo(() => [...new Set(items.flatMap(item => item.library.collections))]
    .sort((a, b) => a.localeCompare(b, locale)), [items, locale]);
  const filter = collections.includes(collection) ? collection : "";

  async function change(item: LibraryItem, action: LibraryAction) {
    if (!organize || busy) return;
    setBusy(true);
    setError(false);
    try {
      const kind = item.kind === "creation" || item.kind === "note" ? item.kind : "file";
      const result = await organize({ ...action, kind, id: item.id, revision: item.library.revision });
      if (kind === "note") onNoteChange?.(item.id, result);
      else if (kind === "creation") works.update(item.id, result.library);
      else updateFile(item.id, result.library);
      setUndo(action.action === "archive" ? item.query : "");
      if (action.action === "archive" || action.action === "restore") setOpen("");
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  const now = useClock(60_000, view === "recent");
  const results = useMemo(() => {
    const terms = query.trim().toLocaleLowerCase(locale).split(/\s+/).filter(Boolean);
    const names = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
    const cutoff = now - 30 * 86400000;
    return items.filter(item => {
      if (item.library.archived !== (view === "archived")) return false;
      if (view === "pinned" && !item.library.pinned) return false;
      if (view === "recent" && Math.max(item.created ?? 0, item.modified ?? 0) < cutoff) return false;
      if (filter && !item.library.collections.includes(filter)) return false;
      if (kind !== "all" && kind !== item.kind) return false;
      if (author !== "anyone" && author !== item.author) return false;
      if (!terms.length) return true;
      const text = [item.title, item.folder, ...item.library.collections, item.body].join(" ").toLocaleLowerCase(locale);
      return terms.every(term => text.includes(term));
    }).sort((a, b) => {
      const primary = sort === "type" ? names.compare(a.kind, b.kind)
        : sort === "name" ? 0
        : sort === "relevant" ? compareDates(timestamp(a.library.relevantDate), timestamp(b.library.relevantDate), false)
        : sort === "modified" ? compareDates(a.modified, b.modified, false)
        : compareDates(a.created, b.created, sort === "oldest");
      return primary || names.compare(a.title, b.title) || a.query.localeCompare(b.query);
    });
  }, [author, items, kind, locale, query, sort, view, filter, now]);

  const managerLabel = t("manager", { name: managerName });
  return <section className="om-library" aria-label={creationsOnly ? ct("title") : t("title")}>
    <div className="om-library-views">
      {creationsOnly && works.supported && <button type="button" className="om-button om-button-primary"
        onClick={() => navigateClient(pathname + "?view=creations&creation=new")}>+ {ct("new")}</button>}
      {(["allItems", "recent", "pinned", "archived"] as const).map(key =>
        <button type="button" key={key} aria-pressed={view === key} onClick={() => setView(key)}>{t(key)}</button>)}
      {collections.length > 0 && <select className="om-input" aria-label={t("collections")} value={filter}
        onChange={event => setCollection(event.target.value)}>
        <option value="">{t("allCollections")}</option>
        {collections.map(name => <option key={name} value={name}>{name}</option>)}
      </select>}
    </div>
    <div className="om-library-tools">
      <label className="om-library-search">
        <Search size={16} aria-hidden />
        <input className="om-input" type="search" value={query} onChange={e => setQuery(e.target.value)}
          aria-label={t("search")} placeholder={t("search")} />
      </label>
      {!creationsOnly && <select className="om-input" aria-label={t("type")} value={kind} onChange={e => setKind(e.target.value)}>
        <option value="all">{t("all")}</option>
        <option value="note">{t("notes")}</option>
        <option value="pdf">PDF</option>
        <option value="docx">DOCX</option>
        {works.supported && <option value="creation">{ct("title")}</option>}
      </select>}
      <select className="om-input" aria-label={t("creator")} value={author} onChange={e => setAuthor(e.target.value)}>
        <option value="anyone">{t("anyone")}</option>
        <option value="agent">{managerLabel}</option>
        <option value="user">{t("mine")}</option>
      </select>
      <select className="om-input" aria-label={t("sort")} value={sort} onChange={e => setSort(e.target.value as Sort)}>
        {sorts.map(value => <option key={value} value={value}>{t(value)}</option>)}
      </select>
      <div className="om-library-layout">
        {(["grid", "list"] as const).map(mode =>
          <button key={mode} type="button" title={t(mode)} aria-label={t(mode)} aria-pressed={layout === mode}
            onClick={() => setLayout(mode)}>
            {mode === "grid" ? <LayoutGrid size={16} aria-hidden /> : <List size={16} aria-hidden />}
          </button>)}
      </div>
    </div>
    <div className="om-library-status" role="status">
      {loading ? t("loading") : t("count", { count: results.length })}
      {undoItem && <span>{t("archivedItem")} <button type="button" disabled={busy}
        onClick={() => void change(undoItem, { action: "restore" })}>{t("undo")}</button></span>}
      {failed && <span>{t("error")} <button type="button" onClick={retry}>{t("retry")}</button></span>}
    </div>
    {error && <p role="alert">{t("failed")}</p>}
    {!results.length && !loading && <p>{items.length || failed ? t("noMatch") : creationsOnly ? ct("empty") : t("empty")}</p>}
    <ul className="om-library-results" data-layout={layout}>
      {results.map(item => {
        const href = pathname + "?" + item.query;
        const modified = sort === "modified";
        const time = modified ? item.modified : item.created;
        const isNote = item.kind === "note";
        const { pinned, archived, relevantDate } = item.library;
        const PinIcon = pinned ? PinOff : Pin;
        const ArchiveIcon = archived ? ArchiveRestore : Archive;
        return <li key={item.query}>
          <a href={archived ? undefined : href} onClick={event => {
            if (archived || event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
            event.preventDefault();
            navigateClient(href);
          }}>
            <span className="om-library-kind">
              {item.work ? <BookOpen size={16} aria-hidden /> : isNote ? <NotebookPen size={16} aria-hidden /> : <FileText size={16} aria-hidden />}
              {item.work ? ct(item.work.layout) + " · v" + item.work.revision : isNote ? t("note") : item.kind.toUpperCase()}
            </span>
            <strong>{item.title}</strong>
            {layout === "grid" && item.body && <span className="om-library-excerpt">{item.body.slice(0, 240)}</span>}
            <span className="om-library-meta">
              {item.folder && <span>{item.folder}</span>}
              {item.author === "agent" && <span>{managerLabel}</span>}
              {item.author === "user" && <span>{t("mine")}</span>}
              {item.library.collections.map(name => <span className="om-library-tag" key={name}>{name}</span>)}
              {relevantDate && <time dateTime={relevantDate}>{t("relevantDate", { date: relevantDate })}</time>}
              {time !== undefined && <time dateTime={new Date(time).toISOString()}>
                {t(modified ? "editedDate" : "createdDate", { date: dates.format(time) })}
              </time>}
            </span>
          </a>
          {organize && (!isNote || onNoteChange) && <>
            <div className="om-library-actions">
              {!archived && <>
                <button type="button" disabled={busy} aria-pressed={pinned} onClick={() => void change(item, { action: pinned ? "unpin" : "pin" })}>
                  <PinIcon size={15} aria-hidden />{t(pinned ? "unpin" : "pin")}
                </button>
                <button type="button" aria-expanded={open === item.query} onClick={() => setOpen(open === item.query ? "" : item.query)}>
                  <FolderPlus size={15} aria-hidden />{t("organize")}
                </button>
              </>}
              <button type="button" disabled={busy} onClick={() => void change(item, { action: archived ? "restore" : "archive" })}>
                <ArchiveIcon size={15} aria-hidden />{t(archived ? "restore" : "archive")}
              </button>
            </div>
            {!archived && open === item.query && <LibraryDetails key={item.library.revision}
              item={item.library} collections={collections} busy={busy} change={action => void change(item, action)} />}
          </>}
        </li>;
      })}
    </ul>
  </section>;
}
function LibraryDetails({ item, collections, busy, change }: {
  item: LibraryState; collections: string[]; busy: boolean; change: (action: LibraryAction) => void;
}) {
  const t = useTranslations("knowledgeLibrary");
  const [name, setName] = useState("");
  const [date, setDate] = useState(item.relevantDate ?? "");
  return <div className="om-library-details">
    {item.collections.map(value => <button key={value} type="button" disabled={busy}
      aria-label={t("remove", { name: value })} onClick={() => change({ action: "remove", value })}>{value} ×</button>)}
    <form onSubmit={e => { e.preventDefault(); if (name.trim()) change({ action: "add", value: name.trim() }); }}>
      <input className="om-input" list="om-library-names" value={name} maxLength={80} aria-label={t("collectionName")}
        placeholder={t("collectionName")} onChange={event => setName(event.target.value)} />
      <datalist id="om-library-names">{collections.map(value => <option key={value} value={value} />)}</datalist>
      <button type="submit" disabled={busy || !name.trim() || item.collections.includes(name.trim())}>{t("add")}</button>
    </form>
    <label>{t("relevant")}<input className="om-input" type="date" value={date} onChange={event => setDate(event.target.value)} /></label>
    <button type="button" disabled={busy || date === (item.relevantDate ?? "")} onClick={() => change({ action: "date", value: date })}>{t("saveDate")}</button>
  </div>;
}
