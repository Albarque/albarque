"use client";
import { useState, type KeyboardEvent } from "react";
import { hasAssistant } from "@/lib/extensions/edition";
import type { ResolvedBlock } from "@/lib/server/extensions/runtime";
import type { Trends } from "@/lib/server/extensions/trends";
import { ASSISTANT_NAME } from "@/lib/assistant-name";
import type { Copy } from "../copy";
import viewStyles from "../extensions.module.css";
import styles from "./journal.module.css";
type Block = Extract<ResolvedBlock, { type: "trends" }>;
type Ctx = { locale: string; copy: Copy; manifest: { skill: string; collections: { id: string; fields: { name: string; optionIcons?: Record<string, string> }[] }[] } };
const W = 420, H = 170, L = 40, R = 12, T = 12, B = 26;
function weekLabel(start: string, locale: string) {
  return new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${start}T00:00:00Z`));
}
function weekdayName(day: number, locale: string, style: "short" | "long" = "short") {
  // 2024-01-01 was a Monday.
  return new Intl.DateTimeFormat(locale, { weekday: style, timeZone: "UTC" }).format(new Date(Date.UTC(2024, 0, 1 + day)));
}
/** One measure over 12 weeks: a line on a fixed scale, with a dot and a tooltip per week that has entries. */
function WeekChart({ title, weeks, value, lo, hi, ticks, tick, describe, locale, kind }: {
  title: string; weeks: Trends["weeks"]; value: (w: Trends["weeks"][number]) => number | null; lo: number; hi: number; ticks: number[];
  tick: (v: number) => string; describe: (w: Trends["weeks"][number], v: number) => string; locale: string; kind: "mood" | "energy";
}) {
  const [hover, setHover] = useState<number | null>(null);
  const slot = (W - L - R) / weeks.length;
  const X = (i: number) => L + (i + 0.5) * slot;
  const Y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const points = weeks.map((w, i) => ({ i, w, v: value(w) })).filter((p): p is { i: number; w: Trends["weeks"][number]; v: number } => p.v !== null);
  // Break the line where a week has no entries, rather than drawing across the gap.
  const runs: (typeof points)[] = [];
  for (const p of points) { const run = runs[runs.length - 1]; if (run && run[run.length - 1].i === p.i - 1) run.push(p); else runs.push([p]); }
  const shown = hover !== null ? points.find((p) => p.i === hover) : undefined;
  // One Tab stop; the arrow keys go from week to week.
  const onKey = (event: KeyboardEvent) => {
    const step = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
    if (!step || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    const next = points[points.findIndex((p) => p.i === hover) + step];
    if (next) setHover(next.i);
  };
  return (
    <figure className={viewStyles.panel}>
      <figcaption className={viewStyles.chartHead}><span className={viewStyles.panelTitle}>{title}</span></figcaption>
      <div className={styles.trendChart}>
        <svg viewBox={`0 0 ${W} ${H}`} className={viewStyles.chart} role="img" aria-label={`${title}. ${points.map((p) => describe(p.w, p.v)).join("; ")}`} tabIndex={0}
          onMouseLeave={() => setHover(null)} onFocus={() => setHover((h) => h ?? points[points.length - 1]?.i ?? null)} onBlur={() => setHover(null)} onKeyDown={onKey}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={L} x2={W - R} y1={Y(t)} y2={Y(t)} className={viewStyles.gridLine} />
              <text x={L - 8} y={Y(t) + 4} textAnchor="end" className={viewStyles.axis}>{tick(t)}</text>
            </g>
          ))}
          {weeks.map((w, i) => (i % 3 === 0 || i === weeks.length - 1 ? <text key={w.start} x={X(i)} y={H - 6} textAnchor="middle" className={viewStyles.axis}>{weekLabel(w.start, locale)}</text> : null))}
          {hover !== null ? <line x1={X(hover)} x2={X(hover)} y1={T} y2={H - B} className={styles.trendCrosshair} /> : null}
          {runs.map((run) => run.length > 1 ? <polyline key={run[0].i} points={run.map((p) => `${X(p.i)},${Y(p.v)}`).join(" ")} className={styles.trendLine} data-kind={kind} /> : null)}
          {points.map((p) => <circle key={p.i} cx={X(p.i)} cy={Y(p.v)} r={hover === p.i ? 5 : 4} className={styles.trendDot} data-kind={kind} />)}
          {weeks.map((w, i) => (
            <rect key={w.start} x={X(i) - slot / 2} y={T} width={slot} height={H - T - B} fill="transparent" onMouseEnter={() => setHover(i)} />
          ))}
        </svg>
        {shown ? <div className={styles.trendTip} style={{ left: `${(X(shown.i) / W) * 100}%` }} role="status">{describe(shown.w, shown.v)}</div> : null}
      </div>
    </figure>
  );
}
export function TrendsBlock({ block, ctx }: { block: Block; ctx: Ctx }) {
  const c = ctx.copy;
  const { trends } = block;
  const icons = ctx.manifest.collections.find((x) => x.id === block.collection)?.fields.find((f) => f.name === block.fields.mark)?.optionIcons ?? {};
  // The mood option nearest a score, for axis ticks and tooltips: 5 is the best option, 1 the worst.
  const nearest = (score: number) => [...trends.moodScale].sort((a, b) => Math.abs(a.score - score) - Math.abs(b.score - score))[0];
  const moodIcon = (score: number) => icons[nearest(score)?.key ?? ""] ?? "";
  const n = (v: number) => new Intl.NumberFormat(ctx.locale, { maximumFractionDigits: 1 }).format(v);
  const days = (count: number) => c(`${count} day${count === 1 ? "" : "s"}`, `${count} 天`, `${count}日`);
  const weekOf = (w: Trends["weeks"][number]) => c(`Week of ${weekLabel(w.start, ctx.locale)}`, `${weekLabel(w.start, ctx.locale)} 这周`, `${weekLabel(w.start, ctx.locale)}の週`);
  const rated = trends.weeks.filter((w) => w.mood !== null).length;
  const hasEnergy = trends.weeks.some((w) => w.energy !== null);

  const insight = (i: Trends["insights"][number]) => {
    switch (i.kind) {
      case "busy": return c(
        `On days with ${i.busyAt} or more meetings or events, your mood averages ${moodIcon(i.busyMood)} ${n(i.busyMood)}, against ${moodIcon(i.quietMood)} ${n(i.quietMood)} on quiet days (${i.busyDays} busy days, ${i.quietDays} quiet).`,
        `有 ${i.busyAt} 个或更多会议、日程的日子，平均心情 ${moodIcon(i.busyMood)} ${n(i.busyMood)}；清闲的日子为 ${moodIcon(i.quietMood)} ${n(i.quietMood)}（忙碌 ${i.busyDays} 天，清闲 ${i.quietDays} 天）。`,
        `会議や予定が${i.busyAt}件以上ある日の気分は平均 ${moodIcon(i.busyMood)} ${n(i.busyMood)}、少ない日は ${moodIcon(i.quietMood)} ${n(i.quietMood)}（忙しい日 ${i.busyDays}日、少ない日 ${i.quietDays}日）。`);
      case "weekday": return c(
        `${weekdayName(i.best, ctx.locale, "long")}s tend to be your best days (${moodIcon(i.bestMood)} ${n(i.bestMood)}), ${weekdayName(i.worst, ctx.locale, "long")}s the hardest (${moodIcon(i.worstMood)} ${n(i.worstMood)}).`,
        `${weekdayName(i.best, ctx.locale, "long")}通常是你心情最好的一天（${moodIcon(i.bestMood)} ${n(i.bestMood)}），${weekdayName(i.worst, ctx.locale, "long")}最难熬（${moodIcon(i.worstMood)} ${n(i.worstMood)}）。`,
        `${weekdayName(i.best, ctx.locale, "long")}がいちばん気分のよい日（${moodIcon(i.bestMood)} ${n(i.bestMood)}）、${weekdayName(i.worst, ctx.locale, "long")}がいちばんつらい日（${moodIcon(i.worstMood)} ${n(i.worstMood)}）になりがちです。`);
      case "energy": return c(
        `Your mood follows your energy: ${moodIcon(i.highMood)} ${n(i.highMood)} on high-energy days, ${moodIcon(i.lowMood)} ${n(i.lowMood)} on low ones.`,
        `心情随精力起伏：精力充沛时 ${moodIcon(i.highMood)} ${n(i.highMood)}，精力不足时 ${moodIcon(i.lowMood)} ${n(i.lowMood)}。`,
        `気分は元気と連動しています。元気な日は ${moodIcon(i.highMood)} ${n(i.highMood)}、元気がない日は ${moodIcon(i.lowMood)} ${n(i.lowMood)}。`);
    }
  };

  return (
    <section className={styles.section}>
      <div className={styles.sectionHead}>
        <h2 className={styles.dayTitle}>{block.label}</h2>
        <span className={styles.muted}>{c(`Last 12 weeks · written ${trends.written.thisMonth} of ${trends.written.daysSoFar} days so far this month`, `近 12 周 · 本月到今天 ${trends.written.daysSoFar} 天，写了 ${trends.written.thisMonth} 天`, `過去12週間 · 今月はここまで${trends.written.daysSoFar}日中${trends.written.thisMonth}日書きました`)}</span>
      </div>
      {rated < 2 ? (
        <p className={styles.empty}>{c("Pick a mood on a few more days and your trends will show here.", "再多记几天心情，这里就会显示趋势。", "あと何日か気分を記録すると、ここに傾向が表示されます。")}</p>
      ) : (
        <>
          {trends.insights.length ? (
            <ul className={styles.insights}>{trends.insights.map((i) => <li key={i.kind}>{insight(i)}</li>)}</ul>
          ) : null}
          <div className={styles.trendPair}>
          <WeekChart kind="mood" title={c("Mood by week", "每周心情", "週ごとの気分")} weeks={trends.weeks} value={(w) => w.mood} lo={1} hi={5} ticks={[1, 2, 3, 4, 5]} locale={ctx.locale}
            tick={(v) => moodIcon(v)} describe={(w, v) => `${weekOf(w)}: ${moodIcon(v)} ${n(v)} · ${days(w.days)}`} />
          {hasEnergy ? (
            <WeekChart kind="energy" title={c("Energy by week", "每周精力", "週ごとの元気")} weeks={trends.weeks} value={(w) => w.energy} lo={1} hi={5} ticks={[1, 3, 5]} locale={ctx.locale}
              tick={(v) => n(v)} describe={(w, v) => `${weekOf(w)}: ${c("energy", "精力", "元気")} ${n(v)}/5 · ${days(w.days)}`} />
          ) : null}
          </div>
          <figure className={viewStyles.panel}>
            <figcaption className={viewStyles.chartHead}><span className={viewStyles.panelTitle}>{c("Mood by weekday", "按星期看心情", "曜日ごとの気分")}</span></figcaption>
            <div className={styles.weekdays}>
              {trends.weekdays.map((d) => (
                <div key={d.day} className={styles.weekday} title={d.mood === null ? undefined : `${weekdayName(d.day, ctx.locale, "long")}: ${moodIcon(d.mood)} ${n(d.mood)} · ${days(d.days)}`}>
                  <span className={styles.weekdayBar}><span style={{ blockSize: d.mood === null ? 0 : `${((d.mood - 1) / 4) * 100}%` }} /></span>
                  <span aria-hidden="true">{d.mood === null ? "·" : moodIcon(d.mood)}</span>
                  <span className={styles.muted}>{weekdayName(d.day, ctx.locale)}</span>
                  <span className="om-sr-only">{d.mood === null ? c("no entries", "没有记录", "記録なし") : `${n(d.mood)} · ${days(d.days)}`}</span>
                </div>
              ))}
            </div>
          </figure>
          <details className={styles.trendTable}>
            <summary>{c("Show as a table", "以表格显示", "表で表示")}</summary>
            <table>
              <thead><tr><th scope="col">{c("Week", "周", "週")}</th><th scope="col">{c("Mood (1 to 5)", "心情（1–5）", "気分（1〜5）")}</th><th scope="col">{c("Energy (1 to 5)", "精力（1–5）", "元気（1〜5）")}</th><th scope="col">{c("Days written", "写了几天", "書いた日数")}</th></tr></thead>
              <tbody>{trends.weeks.map((w) => <tr key={w.start}><td>{weekLabel(w.start, ctx.locale)}</td><td>{w.mood === null ? "–" : n(w.mood)}</td><td>{w.energy === null ? "–" : n(w.energy)}</td><td>{w.days}</td></tr>)}</tbody>
            </table>
          </details>
        </>
      )}
      <p className={styles.muted}>{block.calendar
        ? c(`Worked out on this computer from your own entries and your calendar. Nothing is sent to an AI provider.`, `在这台电脑上根据你的日记和日历计算，不会发送给 AI 服务。`, `あなたの日記とカレンダーから、このパソコンで計算しています。AI プロバイダーには何も送りません。`)
        : !hasAssistant(ctx.manifest) ? c("Worked out on this computer from your own entries.", "在这台电脑上根据你的日记计算。", "あなたの日記から、このパソコンで計算しています。")
        : c(`Worked out on this computer from your own entries. Let ${ASSISTANT_NAME} help with your diary to also compare busy and quiet days on your calendar.`, `在这台电脑上根据你的日记计算。让 ${ASSISTANT_NAME} 帮你写日记后，还能对比日历上忙碌和清闲的日子。`, `あなたの日記から、このパソコンで計算しています。${ASSISTANT_NAME} に日記を手伝ってもらうと、カレンダーの忙しい日と少ない日も比べられます。`)}</p>
    </section>
  );
}
