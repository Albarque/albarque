"use client";
import Image from "next/image";
import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";
import type { JournalDay } from "@/lib/server/extensions/runtime";
import type { JournalCtx } from "./context";
import { focusNext } from "./Day";
import { formatDay, journalApi, localToday, markOptions, shiftDate, shiftMonth, type JournalConfig } from "./journal-client";
import styles from "./journal.module.css";

/** How far each key moves in a grid of days, in days or in months. */
const KEYS: Record<string, { days?: number; months?: number }> = { PageUp: { months: -1 }, PageDown: { months: 1 } };
/**
 * Arrow keys over a grid of days, which is one Tab stop. `across` and `down` are how far one step
 * goes, and `onLeave` handles a day outside the grid.
 */
export function useDayGrid({ across, down, first, last, onLeave }: { across: (date: string, by: number) => string; down: (date: string, by: number) => string; first: string; last: string; onLeave?: (date: string) => void }) {
  const root = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState<string | null>(null);
  // A key can move to a day that isn't drawn yet; the focus follows once it is.
  const pending = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!pending.current) return;
    const day = root.current?.querySelector<HTMLElement>(`[data-date="${pending.current}"]`);
    if (day) { pending.current = null; day.focus(); }
  });
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const from = (event.target as HTMLElement).dataset.date;
    if (!from || event.ctrlKey || event.metaKey || event.altKey) return;
    const to = event.key === "ArrowRight" ? across(from, 1) : event.key === "ArrowLeft" ? across(from, -1) : event.key === "ArrowDown" ? down(from, 1) : event.key === "ArrowUp" ? down(from, -1)
      : event.key === "Home" ? first : event.key === "End" ? last : KEYS[event.key]?.months && onLeave ? shiftMonth(from, KEYS[event.key].months!) : null;
    if (!to) return;
    event.preventDefault();
    if (to > localToday()) return;
    if (to < first || to > last) { if (onLeave) { pending.current = to; setCurrent(to); onLeave(to); } return; }
    setCurrent(to);
    root.current?.querySelector<HTMLElement>(`[data-date="${to}"]`)?.focus();
  };
  return { root, current, setCurrent, onKeyDown };
}
/** One month with each day's mood or photo. Choosing a day goes to it. `days` is missing while they aren't known. */
export function Calendar({ ctx, config, month, days, failed, selected, onMonth, onDay, onRetry }: { ctx: JournalCtx; config: JournalConfig; month: string; days?: JournalDay[]; failed: boolean; selected: string | null; onMonth: (month: string) => void; onDay: (date: string) => void; onRetry: () => void }) {
  const { copy, locale } = ctx;
  const marks = markOptions(config, locale);
  const byDate = new Map(days?.map((d) => [d.date, d]));
  const first = `${month}-01`;
  const last = shiftDate(shiftMonth(first, 1), -1);
  const today = localToday();
  const heading = useRef<HTMLHeadingElement>(null);
  const title = formatDay(first, locale, { year: "numeric", month: "long" });
  const { root, current, setCurrent, onKeyDown } = useDayGrid({ across: shiftDate, down: (date, by) => shiftDate(date, by * 7), first, last, onLeave: (date) => onMonth(date.slice(0, 7)) });
  const inMonth = (date: string | null) => (date && date.slice(0, 7) === month ? date : null);
  // The one day Tab lands on.
  const stop = inMonth(current) ?? inMonth(selected) ?? inMonth(today) ?? first;
  const blanks = new Date(`${first}T00:00:00Z`).getUTCDay();
  const cells: (string | null)[] = [...Array<null>(blanks).fill(null), ...Array.from({ length: Number(last.slice(8)) }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`)];
  const weeks = Array.from({ length: Math.ceil(cells.length / 7) }, (_, i) => cells.slice(i * 7, i * 7 + 7));
  // 1 February 2026 was a Sunday.
  const weekday = (i: number, weekday: "narrow" | "long") => new Intl.DateTimeFormat(locale, { weekday, timeZone: "UTC" }).format(new Date(Date.UTC(2026, 1, 1 + i)));
  const step = (months: number, label: string, icon: React.ReactNode) => {
    const to = shiftMonth(first, months).slice(0, 7);
    return <button type="button" className={styles.step} aria-label={label} title={label} disabled={to > today.slice(0, 7)} onClick={() => { onMonth(to); focusNext(() => heading.current); }}>{icon}</button>;
  };
  return (
    <div className={styles.calendar}>
      <div className={styles.calendarHead}>
        {step(-12, copy("Previous year", "上一年", "前の年"), <ChevronsLeft size={16} aria-hidden="true" />)}
        {step(-1, copy("Previous month", "上个月", "前の月"), <ChevronLeft size={16} aria-hidden="true" />)}
        <h2 ref={heading} tabIndex={-1} aria-live="polite">{title}</h2>
        {step(1, copy("Next month", "下个月", "次の月"), <ChevronRight size={16} aria-hidden="true" />)}
        {step(12, copy("Next year", "下一年", "次の年"), <ChevronsRight size={16} aria-hidden="true" />)}
      </div>
      <div ref={root} className={styles.grid} role="grid" aria-label={title} onKeyDown={onKeyDown}>
        <div role="row" className={styles.week}>{[0, 1, 2, 3, 4, 5, 6].map((i) => <span key={i} role="columnheader" aria-label={weekday(i, "long")} className={styles.weekday}>{weekday(i, "narrow")}</span>)}</div>
        {weeks.map((week, w) => (
          <div key={w} role="row" className={styles.week}>
            {week.map((date, i) => {
              if (!date) return <span key={`blank-${i}`} role="gridcell" />;
              const day = byDate.get(date);
              const mark = marks.find((m) => m.key === day?.mark);
              const label = [formatDay(date, locale), mark ? mark.label : day ? copy("written", "有日记", "日記あり") : days ? copy("no entry", "没有日记", "日記なし") : ""].filter(Boolean).join(", ");
              return (
                <span key={date} role="gridcell">
                  <button type="button" className={styles.cell} data-date={date} data-has={day ? "true" : undefined} data-today={date === today ? "true" : undefined} aria-pressed={selected === date} aria-label={label} title={mark?.label}
                    tabIndex={date === stop ? 0 : -1} disabled={date > today && !day} onFocus={() => setCurrent(date)} onClick={() => onDay(date)}>
                    {day?.media ? <Image unoptimized width={96} height={96} src={journalApi.mediaSrc(config.manifest.id, day.media)} alt="" loading="lazy" /> : null}
                    <span className={styles.cellNumber}>{Number(date.slice(8))}</span>
                    {mark ? <span className={styles.cellMood} aria-hidden="true">{mark.icon}</span> : day ? <span className={styles.cellDot} aria-hidden="true" /> : null}
                  </button>
                </span>
              );
            })}
          </div>
        ))}
      </div>
      {days ? null : failed ? (
        <p className={styles.note} role="alert" data-tone="bad">{copy("This month couldn't be loaded.", "无法加载这个月。", "この月を読み込めませんでした。")}
          <button type="button" className={styles.link} onClick={() => { onRetry(); focusNext(() => heading.current); }}>{copy("Try again", "重试", "もう一度試す")}</button></p>
      ) : <p className={styles.muted}>{copy("Loading…", "加载中…", "読み込み中…")}</p>}
      <div className={styles.calendarFoot}>
        {days ? <span className={styles.muted}>{copy(`${days.length} ${days.length === 1 ? "day" : "days"} written`, `写了 ${days.length} 天`, `${days.length}日分`)}</span> : null}
        {month !== today.slice(0, 7) ? <button type="button" className={styles.link} onClick={() => { onMonth(today.slice(0, 7)); focusNext(() => heading.current); }}>{copy("This month", "本月", "今月")}</button> : null}
      </div>
    </div>
  );
}
