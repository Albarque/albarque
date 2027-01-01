"use client";
import { useCallback, useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Plus, Trash2, Undo2, CalendarDays, X } from "lucide-react";
import { useBrowserState, useInputsChanged } from "@/lib/use-render-inputs";
import type { JournalEntry } from "@/lib/server/extensions/runtime";
import type { JournalCtx } from "./context";
import { Dialog } from "./Dialog";
import { draftChanges, settleDays, UNDO_TIME } from "./drafts";
import { Adding, EntryEditor, useDraft, type Privacy } from "./Editor";
import { EntryPage } from "./EntryPage";
import { dayItems, newItem, useShown, type Item } from "./items";
import { formatDay, journalApi, localToday, shiftDate, type JournalConfig } from "./journal-client";
import { removeEntry, undoRemoval, useRemovals } from "./removals";
import styles from "./journal.module.css";
/** One day of the diary: its entries to read, change and add to, on the Today page and in a sheet over the other views. */

const LONG_DATE: Intl.DateTimeFormatOptions = { weekday: "long", year: "numeric", month: "long", day: "numeric" };
/** A date with its year, unless that is this year. */
export const dayName = (date: string, locale: string) => formatDay(date, locale, date.slice(0, 4) === localToday().slice(0, 4) ? undefined : LONG_DATE);

/** What was pressed is gone, so the keyboard carries on from `next`, unless something else took the focus first. */
export function focusNext(next: () => HTMLElement | null | undefined) {
  setTimeout(() => { if (!document.activeElement || document.activeElement === document.body) next()?.focus(); }, 20);
}
export const editButton = (root: ParentNode | null | undefined, id: string | null) => root?.querySelector<HTMLElement>(`[data-edit="${id ?? ""}"]`);
/**
 * Where an entry went after it was moved, with a way to follow it. `list` is what the page shows:
 * once that is without the entry, the keyboard goes here. `onOver` is called when it has been up long enough.
 */
export function MovedNote({ ctx, to, onGo, list, onOver }: { ctx: JournalCtx; to: string; onGo: (date: string) => void; list?: unknown; onOver?: () => void }) {
  const { copy, locale } = ctx;
  const go = useRef<HTMLButtonElement>(null);
  useEffect(() => focusNext(() => go.current), [to, list]);
  const over = useRef(onOver);
  useEffect(() => { over.current = onOver; });
  useEffect(() => {
    // Not while the keyboard is on it.
    const timer = setInterval(() => { if (document.activeElement !== go.current) over.current?.(); }, UNDO_TIME);
    return () => clearInterval(timer);
  }, [to]);
  return (
    <p className={styles.note}>{copy(`Moved to ${dayName(to, locale)}.`, `已移到${dayName(to, locale)}。`, `${dayName(to, locale)}に移しました。`)}
      <button type="button" ref={go} className={styles.link} onClick={() => onGo(to)}>{copy("Go to that day", "前往那天", "その日を開く")}</button></p>
  );
}
/** An entry to read, as it is now: what is written in it elsewhere shows here too. */
export function ReadEntry({ item, ...props }: { item: Item } & Omit<ComponentProps<typeof EntryPage>, "id" | "data" | "writtenAt" | "mentions">) {
  const { id, data, adding, note } = useDraft(item.draft);
  return <><EntryPage {...props} id={id} data={data} writtenAt={item.writtenAt} mentions={item.extras.mentions} />{adding ? <Adding copy={props.ctx.copy} /> : null}
    {note ? <p className={styles.note} role="alert" data-tone="bad">{note}</p> : null}</>;
}
/** "Entry deleted. Undo", for as long as it can still be brought back. `children` are other notes about what just happened. */
export function RemovalNotes({ ctx, onBack, children }: { ctx: JournalCtx; onBack?: (id: string) => boolean; children?: ReactNode }) {
  const { copy, locale } = ctx;
  const { waiting } = useRemovals();
  const mine = waiting.filter((r) => r.extensionId === ctx.manifest.id);
  const undo = useRef<HTMLButtonElement>(null);
  const latest = mine[mine.length - 1]?.id;
  // The button that was pressed is gone with its entry, so the keyboard carries on from here.
  useEffect(() => { if (latest && (!document.activeElement || document.activeElement === document.body)) undo.current?.focus(); }, [latest]);
  if (!mine.length && !children) return null;
  const bringBack = (id: string, from: Element) => {
    undoRemoval(id);
    const page = from.closest("dialog") ?? document;
    // Undo goes away once pressed, so the keyboard carries on from the entry.
    if (!onBack?.(id)) focusNext(() => editButton(page, id));
  };
  return (
    <div className={styles.notes} role="status">
      {children}
      {mine.map((r) => (
        <p key={r.id} className={styles.note} data-tone={r.failed ? "bad" : undefined}>
          {r.failed ? copy(`The entry for ${formatDay(r.date, locale)} couldn't be deleted.`, `无法删除${formatDay(r.date, locale)}的日记。`, `${formatDay(r.date, locale)}の日記を削除できませんでした。`)
            : copy(`Entry for ${formatDay(r.date, locale)} deleted.`, `已删除${formatDay(r.date, locale)}的日记。`, `${formatDay(r.date, locale)}の日記を削除しました。`)}
          {r.failed ? <button type="button" className={styles.link} onClick={() => removeEntry(r)}>{copy("Try again", "重试", "もう一度試す")}</button> : null}
          <button type="button" ref={r.id === latest ? undo : undefined} className={styles.link} onClick={(e) => bringBack(r.id, e.currentTarget)}>
            {r.failed ? copy("Keep it", "保留", "残す") : <><Undo2 size={14} aria-hidden="true" />{copy("Undo", "撤销", "元に戻す")}</>}
          </button>
        </p>
      ))}
    </div>
  );
}
/** Asked only when Alba learned something from the entry, because that is a second thing to decide. */
function ForgetDialog({ ctx, onDelete, onClose }: { ctx: JournalCtx; onDelete: (forget: boolean) => void; onClose: () => void }) {
  const { copy } = ctx;
  const [forget, setForget] = useState(false);
  return (
    <Dialog labelledBy="diary-delete-title" className={styles.small} onClose={onClose}>
      <h2 id="diary-delete-title" className={styles.smallTitle}>{copy("Delete this entry?", "删除这篇日记？", "この日記を削除しますか？")}</h2>
      <label className={styles.check}>
        <input type="checkbox" checked={forget} onChange={(e) => setForget(e.target.checked)} />
        {copy("Also forget what Alba learned from it", "同时忘掉 Alba 从中学到的内容", "Alba がここから覚えたことも忘れる")}
      </label>
      <div className={styles.actions}>
        <button type="button" className="om-button om-button-secondary" onClick={onClose}>{copy("Cancel", "取消", "キャンセル")}</button>
        <button type="button" className="om-button om-button-danger" onClick={() => onDelete(forget)}>{copy("Delete", "删除", "削除")}</button>
      </div>
    </Dialog>
  );
}
function MoveDialog({ ctx, date, onMove, onClose }: { ctx: JournalCtx; date: string; onMove: (date: string) => void; onClose: () => void }) {
  const { copy } = ctx;
  const [to, setTo] = useState(date);
  const today = localToday();
  const ready = /^\d{4}-\d{2}-\d{2}$/.test(to) && to <= today && to !== date;
  return (
    <Dialog labelledBy="diary-move-title" className={styles.small} onClose={onClose}>
      <form className={styles.smallForm} onSubmit={(e) => { e.preventDefault(); if (ready) onMove(to); }}>
        <h2 id="diary-move-title" className={styles.smallTitle}>{copy("Move to another day", "移到另一天", "別の日に移す")}</h2>
        <label className={styles.field}>{copy("Day", "日期", "日付")}<input type="date" value={to} max={today} required onChange={(e) => setTo(e.target.value)} autoFocus /></label>
        <div className={styles.actions}>
          <button type="button" className="om-button om-button-secondary" onClick={onClose}>{copy("Cancel", "取消", "キャンセル")}</button>
          <button type="submit" className="om-button om-button-primary" disabled={!ready}>{copy("Move", "移动", "移す")}</button>
        </div>
      </form>
    </Dialog>
  );
}
/** Deleting and moving an entry, wherever it is shown. */
export function useEntryActions({ ctx, config, onRemoved, onMoved }: { ctx: JournalCtx; config: JournalConfig; onRemoved?: (item: Item) => void; onMoved?: (item: Item, date: string) => void }) {
  const [asking, setAsking] = useState<{ item: Item; what: "move" | "forget" } | null>(null);
  const { copy } = ctx;
  const remove = (item: Item, forget: boolean) => {
    const { entryId: id, target } = item.draft;
    setAsking(null);
    if (!id) return;
    removeEntry({ extensionId: ctx.manifest.id, collection: config.collection, id, date: target.date, forget });
    onRemoved?.(item);
  };
  const askDelete = (item: Item) => { if (item.extras.mentions?.some((m) => m.kind === "fact")) setAsking({ item, what: "forget" }); else remove(item, false); };
  const askMove = (item: Item) => setAsking({ item, what: "move" });
  const dialog = !asking ? null : asking.what === "forget" ? <ForgetDialog ctx={ctx} onDelete={(forget) => remove(asking.item, forget)} onClose={() => setAsking(null)} />
    : <MoveDialog ctx={ctx} date={asking.item.draft.target.date} onClose={() => setAsking(null)} onMove={(date) => { setAsking(null); void asking.item.draft.move(date); onMoved?.(asking.item, date); }} />;
  const menu = (item: Item) => [
    { label: copy("Move to another day", "移到另一天", "別の日に移す"), icon: <CalendarDays size={15} aria-hidden="true" />, run: () => askMove(item) },
    { label: copy("Delete", "删除", "削除"), icon: <Trash2 size={15} aria-hidden="true" />, danger: true, run: () => askDelete(item) },
  ];
  return { askDelete, askMove, menu, dialog };
}
type DayProps = {
  ctx: JournalCtx; config: JournalConfig; date: string; companion?: Privacy;
  /** "write" opens on the page to write on. "read" shows what is there and writes only on an empty day. */
  start: "write" | "read"; autoFocus?: boolean; terms?: string[];
  onGo: (date: string) => void;
  /** The day has something to show: writing, or a problem reading it. */
  onFilled?: () => void;
};
export function DayPages({ ctx, config, date, entries, companion, start, autoFocus, terms, onGo, onFilled }: DayProps & { entries: JournalEntry[] }) {
  const { copy } = ctx;
  const { hidden } = useRemovals();
  const [first] = useState(() => {
    // An entry that was just deleted is still in the server's list, but there is nothing to write in it.
    const items = dayItems(config, date, entries), left = items.filter((i) => !(i.draft.entryId && hidden.has(i.draft.entryId)));
    const mine = start === "write" ? left.find((i) => i.draft.data[config.fields.author ?? "author"] !== "alba") : undefined;
    // Words and photos that haven't reached the diary are opened, so it is clear they are still here.
    const open = left.find((i) => i.draft.unsaved || i.draft.pending) ?? mine;
    const blank = open || (start === "read" && left.length) ? undefined : newItem(config, date, companion);
    return { items: blank ? [blank, ...items] : items, editing: (open ?? blank)?.key ?? null };
  });
  const [items, setItems] = useState(first.items);
  const [editing, setEditing] = useState(first.editing);
  const [focused, setFocused] = useState(autoFocus ? first.editing : null);
  const [moved, setMoved] = useState<string | null>(null);
  const [deleted, setDeleted] = useState<string | null>(null);
  const pages = useRef<HTMLDivElement>(null);
  const edit = (item: Item | null) => {
    if (item) setItems((list) => (list.includes(item) ? list : [item, ...list]));
    setEditing(item?.key ?? null);
    setFocused(item?.key ?? null);
    setMoved(null);
  };
  /** The page being written is gone from this day. */
  const after = () => { if (start === "write") edit(newItem(config, date, companion)); else setEditing(null); setFocused(null); };
  const actions = useEntryActions({ ctx, config, onRemoved: (item) => { setDeleted(item.key === editing ? item.key : null); if (item.key === editing) after(); }, onMoved: (item, to) => { if (item.key === editing) after(); setMoved(to); } });
  const shown = useShown(items, hidden, editing).filter((i) => i.draft.target.date === date);
  // Written for this day or moved to it in a sheet over this page, or found when the view was read again: it joins what is here.
  const joining = dayItems(config, date, useInputsChanged(entries) ? entries : []).filter((i) => !items.some((known) => known.draft === i.draft));
  if (joining.length) setItems((list) => [...list, ...joining]);
  const writing = shown.find((i) => i.key === editing);
  const filled = shown.some((i) => !i.draft.blank || i.draft.pending);
  useEffect(() => { if (filled) onFilled?.(); }, [filled, onFilled]);
  // Undo opens the page again if it was deleted while being written, unless another one has been started since.
  const reopen = (id: string) => {
    const item = items.find((i) => i.draft.entryId === id);
    if (!item || item.key !== deleted || (writing && !writing.draft.blank)) return false;
    edit(item);
    return true;
  };
  const done = (item: Item) => {
    edit(null);
    focusNext(() => editButton(pages.current, item.draft.entryId) ?? pages.current?.querySelector<HTMLElement>("[data-add]"));
  };
  const follow = (to: string) => {
    const title = pages.current?.closest("section, dialog")?.querySelector<HTMLElement>("h2");
    onGo(to);
    focusNext(() => title);
  };
  const canAdd = shown.length > 0 && shown.every((i) => i.draft.entryId) || !shown.length;
  return (
    <div ref={pages} className={styles.day}>
      {shown.map((item) => item === writing ? (
        <EntryEditor key={item.key} ctx={ctx} config={config} draft={item.draft} extras={item.extras} companion={companion} autoFocus={focused === item.key}
          onDelete={() => actions.askDelete(item)} onMove={() => actions.askMove(item)} onDone={start === "read" ? () => done(item) : undefined} onAnother={(more) => setItems((list) => [more, ...list])} />
      ) : (
        <ReadEntry key={item.key} item={item} ctx={ctx} config={config} date={date} terms={terms} hideDate onEdit={() => edit(item)} menu={actions.menu(item)} />
      ))}
      <RemovalNotes ctx={ctx} onBack={reopen}>{moved ? <MovedNote ctx={ctx} to={moved} onGo={follow} /> : null}</RemovalNotes>
      {!shown.length ? <p className={styles.muted}>{copy("Nothing is written on this day.", "这一天没有日记。", "この日の日記はありません。")}</p> : null}
      {canAdd ? (
        <button type="button" className={styles.add} data-add="" onClick={() => edit(newItem(config, date, companion))}><Plus size={15} aria-hidden="true" />
          {shown.length ? copy("Another entry for this day", "再写一篇", "この日にもう1つ書く") : copy("Write about this day", "写写这一天", "この日のことを書く")}</button>
      ) : null}
      {actions.dialog}
    </div>
  );
}
/** A day fetched when it is opened. */
export function LoadedDay(props: DayProps) {
  const { ctx, config, date, onFilled } = props;
  const { copy } = ctx;
  const [day, setDay] = useState<{ entries: JournalEntry[]; companion?: Privacy } | null>(null);
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  const id = config.manifest.id;
  const { reload } = ctx;
  useEffect(() => {
    const request = new AbortController();
    journalApi.page(id, { from: date, to: date, limit: 100 }, request.signal).then(setDay).catch((error: { status?: number }) => {
      if (request.signal.aborted) return;
      if (error.status === 423) reload(); else setFailed(true);
    });
    return () => request.abort();
  }, [id, date, tries, reload]);
  useEffect(() => { if (failed) onFilled?.(); }, [failed, onFilled]);
  if (day) return <DayPages {...props} entries={day.entries} companion={day.companion} />;
  if (failed) return (
    <p className={styles.note} role="alert" data-tone="bad">{copy("This day couldn't be opened.", "无法打开这一天。", "この日を開けませんでした。")}
      <button type="button" className={styles.link} onClick={() => { setFailed(false); setTries((n) => n + 1); }}>{copy("Try again", "重试", "もう一度試す")}</button></p>
  );
  return <p className={styles.loading}>{copy("Loading…", "加载中…", "読み込み中…")}</p>;
}
/** The day before and the day after. */
export function DaySteps({ ctx, date, last, onGo }: { ctx: JournalCtx; date: string; last: string; onGo: (date: string) => void }) {
  const { copy } = ctx;
  const steps = useRef<HTMLDivElement>(null);
  // Next stops at today, and a button that can't be pressed can't keep the focus.
  const next = () => { onGo(shiftDate(date, 1)); focusNext(() => steps.current?.querySelector<HTMLElement>("button")); };
  return (
    <div ref={steps} className={styles.steps}>
      <button type="button" className={styles.step} aria-label={copy("Previous day", "前一天", "前の日")} title={copy("Previous day", "前一天", "前の日")} onClick={() => onGo(shiftDate(date, -1))}><ChevronLeft size={18} aria-hidden="true" /></button>
      <button type="button" className={styles.step} aria-label={copy("Next day", "后一天", "次の日")} title={copy("Next day", "后一天", "次の日")} disabled={date >= last} onClick={next}><ChevronRight size={18} aria-hidden="true" /></button>
    </div>
  );
}
function DaySheet({ ctx, config, date, terms, onGo, onClose }: { ctx: JournalCtx; config: JournalConfig; date: string; terms?: string[]; onGo: (date: string) => void; onClose: () => void }) {
  const { copy, locale } = ctx;
  const today = localToday();
  return (
    <Dialog labelledBy="diary-day-title" className={styles.sheet} onClose={onClose}>
      <header className={styles.dayHead}>
        <h2 id="diary-day-title" tabIndex={-1} className={styles.dayTitle} aria-live="polite">{formatDay(date, locale, LONG_DATE)}</h2>
        <DaySteps ctx={ctx} date={date} last={today} onGo={onGo} />
        <span className={styles.space} />
        <button type="button" className={styles.step} aria-label={copy("Close", "关闭", "閉じる")} onClick={onClose}><X size={18} aria-hidden="true" /></button>
      </header>
      {date > today ? <p className={styles.muted}>{copy("This day hasn't happened yet.", "这一天还没到。", "この日はまだ来ていません。")}</p>
        : <LoadedDay key={date} ctx={ctx} config={config} date={date} start="read" terms={terms} onGo={onGo} />}
    </Dialog>
  );
}
/** Sheets that are open, over any part of a view. Reading the view again would close them, so that waits until there is none. */
let sheets = 0;
const waiting = new Set<() => void>();
function useSheet(open: boolean) {
  useEffect(() => {
    if (!open) return;
    sheets++;
    return () => {
      sheets--;
      setTimeout(() => {
        if (sheets) return;
        const due = [...waiting];
        waiting.clear();
        for (const go of due) go();
      }, 0);
    };
  }, [open]);
}
/**
 * Opens a day in a sheet over the view. `?date=` in the address opens one too, so Calendar can link here, unless `address` is false.
 * Once the sheet is closed and something was changed, the view behind is read again, by `onChanged` if it has its own way.
 * `counts`: the view counts entries, so it is also read again when a deleted one is gone for good.
 */
export function useDay(ctx: JournalCtx, config: JournalConfig, { address = true, terms, onChanged, counts }: { address?: boolean; terms?: string[]; onChanged?: () => void; counts?: boolean } = {}) {
  const [day, setDay] = useBrowserState<string | null>(null, () => {
    const requested = address ? new URLSearchParams(window.location.search).get("date") : null;
    return requested && /^\d{4}-\d{2}-\d{2}$/.test(requested) ? requested : null;
  });
  const { reload, manifest } = ctx;
  const { finished } = useRemovals();
  const refresh = onChanged ?? reload;
  const latest = useRef(refresh);
  /** The days that were in the sheet, with how many changes had been made to each. Changes to other days, such as the one being written behind the sheet, are not its business. */
  const visited = useRef(new Map<string, number>());
  useEffect(() => { latest.current = refresh; });
  useSheet(day !== null);
  const here = useRef(false);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const catchUp = useCallback(function again() {
    if (!here.current) return;
    if (sheets) { waiting.add(again); return; }
    latest.current();
  }, []);
  const known = useRef(finished);
  useEffect(() => {
    if (known.current === finished) return;
    known.current = finished;
    if (counts) catchUp();
  }, [finished, counts, catchUp]);
  useEffect(() => {
    if (day) { if (!visited.current.has(day)) visited.current.set(day, draftChanges(day)); return; }
    if (!visited.current.size) return;
    // The page that was in the sheet is left a moment after it is closed. What was written last, and
    // photos still on their way, are saved before the view behind is read again.
    const timer = setTimeout(() => {
      const days = visited.current;
      visited.current = new Map();
      if ([...days].some(([date, count]) => draftChanges(date) !== count)) void settleDays(manifest.id, new Set(days.keys())).then(catchUp);
    }, 0);
    return () => clearTimeout(timer);
  }, [day, manifest.id, catchUp]);
  const close = useCallback(() => {
    setDay(null);
    const params = new URLSearchParams(window.location.search);
    if (params.has("date")) { params.delete("date"); window.history.replaceState(window.history.state, "", `${window.location.pathname}${params.size ? `?${params}` : ""}`); }
  }, [setDay]);
  const dialog = day ? <DaySheet ctx={ctx} config={config} date={day} terms={terms} onGo={setDay} onClose={close} /> : null;
  return { open: setDay, dialog };
}
