"use client";
import { useState, type KeyboardEvent, type PointerEvent } from "react";
import { addDays } from "@/lib/extensions/records";
import { momentOf, type Reading } from "@/lib/extensions/nutrition/measures";
import { formats, type Screen } from "./fields";
import styles from "./nutrition.module.css";
/** Round numbers around the values, three to six of them, for the lines behind a chart. */
export function ticks(min: number, max: number) {
  const span = max - min || Math.abs(max) * 0.1 || 1, rough = span / 3;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((n) => n * power).find((n) => n >= rough) ?? 10 * power;
  const from = Math.floor(min / step), to = Math.ceil(max / step);
  return Array.from({ length: Math.max(2, to - from + 1) }, (_, i) => Number(((from + i) * step).toPrecision(12)));
}
/**
 * Readings over time, one line for each value of a reading. A target is a band, or a dashed line when
 * it has one end. The arrow keys and the pointer go to the nearest reading; the list below has them all.
 */
export function TrendChart({ screen, readings, names, show, today, from, low = null, high = null, goal = null, label }: {
  screen: Screen; readings: Reading[]; names: string[];
  /** A reading's values in words, with their unit. */
  show: (values: number[]) => string;
  today: string; from: string; low?: number | null; high?: number | null;
  goal?: { value: number; name: string } | null; label: string;
}) {
  const { locale } = screen;
  const f = formats(locale);
  const [shown, setShown] = useState<number | null>(null);
  // Without readings that far back the line would only be squeezed to one side.
  const start = momentOf([from, [readings[0].date, addDays(today, -13)].sort()[0]].sort()[1], "00:00"), end = momentOf(today, "23:59");
  const values = [...readings.flatMap((r) => r.values), ...[low, high, goal?.value ?? null].filter((v): v is number => v !== null)];
  const marks = ticks(Math.min(...values), Math.max(...values));
  const [bottom, top] = [marks[0], marks[marks.length - 1]];
  const x = (r: Reading) => ((r.at - start) / (end - start)) * 100;
  const y = (value: number) => ((top - value) / (top - bottom)) * 100;
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect(), at = ((event.clientX - box.left) / box.width) * 100;
    setShown(readings.reduce((best, r, i) => (Math.abs(x(r) - at) < Math.abs(x(readings[best]) - at) ? i : best), 0));
  };
  const key = (event: KeyboardEvent) => {
    const at = shown ?? readings.length - 1;
    const next = event.key === "ArrowLeft" ? at - 1 : event.key === "ArrowRight" ? at + 1 : event.key === "Home" ? 0 : event.key === "End" ? readings.length - 1 : null;
    if (next === null) return;
    event.preventDefault();
    setShown(Math.min(readings.length - 1, Math.max(0, next)));
  };
  const at = shown === null ? undefined : readings[shown];
  const moment = (r: Reading) => [f.day(r.date), r.time].filter(Boolean).join(", ");
  const last = readings.length - 1;
  return (
    <figure className={styles.chart}>
      {names.length > 1 ? <figcaption className={styles.lineKeys}>{names.map((name, i) => <span key={name} data-line={i}>{name}</span>)}</figcaption> : null}
      <div className={styles.trend} data-lines={names.length} role="group" tabIndex={0} aria-label={label} onPointerMove={move} onPointerLeave={() => setShown(null)} onKeyDown={key} onFocus={() => setShown((n) => n ?? last)} onBlur={() => setShown(null)}>
        {marks.map((value) => <span key={value} className={styles.gridLine} style={{ insetBlockStart: `${y(value)}%` }}><span aria-hidden="true">{f.number(value, 2)}</span></span>)}
        {low !== null && high !== null ? <span className={styles.plotBand} style={{ insetBlockStart: `${y(high)}%`, blockSize: `${y(low) - y(high)}%` }} /> : null}
        {(low === null) !== (high === null) ? <span className={styles.goalLine} style={{ insetBlockStart: `${y((low ?? high)!)}%` }} /> : null}
        {goal ? <span className={styles.goalLine} style={{ insetBlockStart: `${y(goal.value)}%` }}><span>{goal.name}</span></span> : null}
        {at ? <span className={styles.crosshair} style={{ insetInlineStart: `${x(at)}%` }} /> : null}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">{names.map((name, i) => <polyline key={name} data-line={i} points={readings.map((r) => `${x(r)},${y(r.values[i])}`).join(" ")} vectorEffect="non-scaling-stroke" />)}</svg>
        {names.map((name, i) => readings.map((r, n) => (readings.length <= 30 || n === shown || n === last
          ? <span key={`${name}${r.id}`} className={styles.point} data-line={i} data-shown={n === shown || undefined} style={{ insetInlineStart: `${x(r)}%`, insetBlockStart: `${y(r.values[i])}%` }} /> : null)))}
        {at ? <span className={styles.tip} data-side={x(at) > 55 ? "before" : undefined} style={{ insetInlineStart: `${x(at)}%` }}><strong>{show(at.values)}</strong><span>{moment(at)}</span></span> : null}
        <span className={styles.spoken} aria-live="polite">{at ? `${show(at.values)}, ${moment(at)}` : ""}</span>
      </div>
      <div className={styles.axis} aria-hidden="true"><span>{f.shortDay(new Date(start * 864e5).toISOString().slice(0, 10))}</span><span>{f.shortDay(today)}</span></div>
    </figure>
  );
}
