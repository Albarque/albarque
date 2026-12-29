"use client";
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
/** A year as 12 rows of small squares, coloured by mood. The arrow keys move over it, and a day opens. */
export function PixelsBlock({ block, ctx }: { block: Block<"pixels">; ctx: JournalCtx }) {
  const { copy, locale } = ctx;
  const config = configOf(ctx, block);
  const { open, dialog } = useDay(ctx, config);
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
  const { root, current, setCurrent, onKeyDown } = useDayGrid({ across: shiftDate, down: sameDay, first, last: last > today ? today : last });
  const stop = current?.startsWith(year) ? current : last > today ? today : first;
  const step = (by: 1 | -1, label: string, icon: React.ReactNode) => (
    <button type="button" className={styles.step} aria-label={label} title={label} disabled={by > 0 && year >= today.slice(0, 4)} onClick={() => ctx.setAt?.(`${Number(year) + by}-01-01`)}>{icon}</button>
  );
  const written = block.days.length;
  return (
    <section className={styles.year}>
      <header className={styles.dayHead}>
        <h2 className={styles.dayTitle}>{block.label}</h2>
        <div className={styles.steps}>
          {step(-1, copy("Previous year", "上一年", "前の年"), <ChevronLeft size={18} aria-hidden="true" />)}
          <strong aria-live="polite">{year}</strong>
          {step(1, copy("Next year", "下一年", "次の年"), <ChevronRight size={18} aria-hidden="true" />)}
        </div>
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
