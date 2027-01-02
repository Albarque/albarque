"use client";
import { useEffect } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { JournalDay } from "@/lib/server/extensions/runtime";
import { useDayGrid } from "./Calendar";
import { configOf, type Block, type JournalCtx } from "./context";
import { useDay } from "./Day";
import { formatDay, localToday, markOptions, shiftDate, shiftMonth } from "./journal-client";
import styles from "./journal.module.css";
/** The same day in a month next to it, or that month's last day when it is shorter. */
function sameDay(date: string, months: number) {
  const first = shiftMonth(date, months);
  const last = shiftDate(shiftMonth(first, 1), -1);
  const day = `${first.slice(0, 8)}${date.slice(8)}`;
  return day > last ? last : day;
}
/** In a narrow window the year is drawn with the months side by side, so the arrow keys turn with it. */
const upright = () => window.matchMedia?.("(max-width: 720px)").matches ?? false;
/** What had the keyboard when the year was read again, which draws it anew. */
let left: string | undefined;
/** A year as 12 rows of small squares, coloured by mood. The arrow keys move over it, and a day opens. */
export function PixelsBlock({ block, ctx }: { block: Block<"pixels">; ctx: JournalCtx }) {
  const { copy, locale } = ctx;
  const config = configOf(ctx, block);
  const { open, dialog } = useDay(ctx, config, { counts: true, onChanged: () => {
    const day = (document.activeElement as HTMLElement | null)?.dataset.date;
    left = day && `[data-date="${day}"]`;
    ctx.reload();
  } });
  const marks = markOptions(config, locale);
  const byDate = new Map(block.days.map((d) => [d.date, d]));
  const today = localToday();
  const { year } = block;
  const level = (index: number) => String(Math.round((index / Math.max(1, marks.length - 1)) * 4));
  const levelOf = (day: JournalDay | undefined) => {
    const index = marks.findIndex((m) => m.key === day?.mark);
    return index < 0 ? (day ? "text" : undefined) : level(index);
  };
  const first = `${year}-01-01`, last = `${year}-12-31`;
  const { root, current, setCurrent, onKeyDown } = useDayGrid({
    across: (date, by) => (upright() ? sameDay : shiftDate)(date, by), down: (date, by) => (upright() ? shiftDate : sameDay)(date, by),
    first, last: last > today ? today : last,
  });
  useEffect(() => {
    const year = left && document.activeElement === document.body ? root.current?.closest("section") : null;
    // The page may have been scrolled since, and Next can't be pressed in the current year.
    if (year) (year.querySelector<HTMLElement>(`${left}:not(:disabled)`) ?? year.querySelector<HTMLElement>("h2"))?.focus({ preventScroll: true });
    left = undefined;
  }, [root]);
  const stop = current?.startsWith(year) ? current : last > today ? today : first;
  const goTo = (to: number, from: string) => { left = from; ctx.setAt?.(`${to}-01-01`); };
  const step = (by: 1 | -1, label: string, icon: React.ReactNode) => (
    <button type="button" className={styles.step} data-step={by} aria-label={label} title={label} disabled={by > 0 && year >= today.slice(0, 4)} onClick={() => goTo(Number(year) + by, `[data-step="${by}"]`)}>{icon}</button>
  );
  const written = block.days.length;
  return (
    <section className={styles.year}>
      <header className={styles.dayHead}>
        <h2 tabIndex={-1} className={styles.dayTitle}>{block.label}</h2>
        <div className={styles.steps}>
          {step(-1, copy("Previous year", "上一年", "前の年"), <ChevronLeft size={18} aria-hidden="true" />)}
          <strong aria-live="polite">{year}</strong>
          {step(1, copy("Next year", "下一年", "次の年"), <ChevronRight size={18} aria-hidden="true" />)}
        </div>
        {year !== today.slice(0, 4) ? <button type="button" className={styles.link} onClick={() => goTo(Number(today.slice(0, 4)), "h2")}>{copy("This year", "今年", "今年")}</button> : null}
        <span className={styles.muted}>{copy(`${written} ${written === 1 ? "day" : "days"} written`, `写了 ${written} 天`, `${written}日分`)}</span>
      </header>
      <div ref={root} className={styles.pixels} role="grid" aria-label={copy(`Moods in ${year}`, `${year} 年的心情`, `${year}年の気分`)} onKeyDown={onKeyDown}>
        <div role="row" className={styles.pixelRow} aria-hidden="true"><span />{Array.from({ length: 31 }, (_, d) => <span key={d} className={styles.pixelHead}>{(d + 1) % 5 === 0 || d === 0 ? d + 1 : ""}</span>)}</div>
        {Array.from({ length: 12 }, (_, m) => {
          const month = `${year}-${String(m + 1).padStart(2, "0")}`;
          const length = new Date(Date.UTC(Number(year), m + 1, 0)).getUTCDate();
          return (
            <div key={month} role="row" className={styles.pixelRow}>
              <span role="rowheader" className={styles.pixelMonth}>{formatDay(`${month}-01`, locale, { month: "short" })}</span>
              {Array.from({ length }, (_, d) => {
                const date = `${month}-${String(d + 1).padStart(2, "0")}`;
                const day = byDate.get(date);
                const mark = marks.find((x) => x.key === day?.mark);
                return (
                  <span key={date} role="gridcell">
                    <button type="button" className={styles.pixel} data-date={date} data-level={levelOf(day)} disabled={date > today} tabIndex={date === stop ? 0 : -1} onFocus={() => setCurrent(date)} onClick={() => open(date)}
                      aria-label={`${formatDay(date, locale)}, ${mark ? mark.label : day ? copy("no mood", "未选心情", "気分なし") : copy("no entry", "没有日记", "日記なし")}`}
                      title={`${formatDay(date, locale, { month: "short", day: "numeric" })}${mark ? ` ${mark.icon} ${mark.label}` : ""}`} />
                  </span>
                );
              })}
            </div>
          );
        })}
      </div>
      <ul className={styles.legend}>
        {marks.map((m, i) => <li key={m.key}><span className={styles.pixel} data-level={level(i)} aria-hidden="true" />{m.icon} {m.label} <span className={styles.muted}>{block.days.filter((d) => d.mark === m.key).length}</span></li>)}
        <li><span className={styles.pixel} data-level="text" aria-hidden="true" />{copy("No mood", "未选心情", "気分なし")}</li>
      </ul>
      {dialog}
    </section>
  );
}
