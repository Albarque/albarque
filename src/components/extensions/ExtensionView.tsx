"use client";
import dynamic from "next/dynamic";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { Fragment, useState, type FormEvent } from "react";
import ReactMarkdown from "react-markdown";
import { MessageCircle, Trash2, Users } from "lucide-react";
import type { ExtensionCollection, ExtensionField, ExtensionManifest } from "@/lib/extensions/manifest";
import type { ResolvedBlock } from "@/lib/server/extensions/runtime";
import type { RecordData } from "@/lib/extensions/records";
import { categoryColor, currencyDigits } from "@/lib/extensions/ledger";
import { offeredOptions } from "@/lib/extensions/options";
import { announceExtensionsChanged, askAlbaHref, extensionsApi, useGo } from "./extensions-client";
import { text, type Copy } from "./copy";
import styles from "./extensions.module.css";
import { formatNumber, formatValue } from "./format";
import { ComposerBlock, MonthBlock, OnThisDayBlock, PixelsBlock } from "./journal/Journal";
import { CompanionBlock, CompanionSettingsBlock } from "./journal/Companion";
import { LockSettingsBlock } from "./Lock";
import { RecurringBills } from "./RecurringBills";
import { CurrencyInput, LimitWarnings, SetupCard, SourcesBlock, SplitPanel, SuggestSenders } from "./MoneyBlocks";
import { currentUndoScope, pendingBatches } from "./pending-writes";
import { OptionTips } from "./OptionTips";
// Only a diary shows these, and not on its first view.
const TrendsBlock = dynamic(() => import("./journal/Trends").then((m) => m.TrendsBlock));
const BookBlock = dynamic(() => import("./journal/Book").then((m) => m.BookBlock));
const MapBlock = dynamic(() => import("./journal/PlacesMap").then((m) => m.MapBlock));
type Ctx = { manifest: ExtensionManifest; locale: string; copy: Copy; reload: () => void; setAt?: (date: string) => void };
function collectionOf(manifest: ExtensionManifest, id: string) {
  return manifest.collections.find((c) => c.id === id)!;
}
function fieldOf(collection: ExtensionCollection, name: string) {
  return collection.fields.find((f) => f.name === name)!;
}
export function Blocks({ blocks, ctx }: { blocks: ResolvedBlock[]; ctx: Ctx }) {
  return <>{blocks.map((block, index) => <Block key={index} block={block} ctx={ctx} />)}</>;
}
function Block({ block, ctx }: { block: ResolvedBlock; ctx: Ctx }) {
  switch (block.type) {
    case "bills": return <RecurringBills view={block.overview} {...ctx} />;
    case "row": return <div className={styles.row}>{block.blocks.map((b, i) => <Block key={i} block={b} ctx={ctx} />)}</div>;
    case "stat": return <Stat block={block} ctx={ctx} />;
    case "ring": return <Ring block={block} ctx={ctx} />;
    case "chart": return <Chart block={block} ctx={ctx} />;
    case "list": return <List block={block} ctx={ctx} />;
    case "form": return <Form block={block} ctx={ctx} />;
    case "markdown": return <div className={`${styles.panel} ${styles.markdown}`}><ReactMarkdown>{block.text}</ReactMarkdown></div>;
    case "prompts": return <Prompts block={block} ctx={ctx} />;
    case "callout": return <p className={styles.callout} data-tone={block.tone}>{block.text}</p>;
    case "quick": return <Quick block={block} ctx={ctx} />;
    case "repeat": return <Repeat block={block} ctx={ctx} />;
    case "add": return <Add block={block} ctx={ctx} />;
    case "targetReason": return <details className={styles.detailDisclosure}>
      <summary>{ctx.copy("Why this target?", "目标如何计算？", "この目標の根拠")}</summary>
      <p>{block.activity} · {block.weight} kg</p>
      <p>{ctx.copy(`Last 30 days · Meals logged on ${block.logged} complete days, weigh-ins on ${block.weighDays} days.`,
        `近 30 天 · 有饮食记录的完整日期为 ${block.logged} 天，称重 ${block.weighDays} 天。`,
        `過去30日間 · 食事の記録がある完了日 ${block.logged}日、体重記録 ${block.weighDays}日。`)}</p>
      <p>{block.adaptive ? ctx.copy("Includes your intake and weight trend.", "已结合饮食和体重趋势。", "食事と体重の変化を反映しています。")
        : ctx.copy("Based on your profile. Missing days do not count as zero intake.", "根据个人资料估算，未记录的日期不计为零摄入。", "プロフィールに基づく推定です。未記録日は摂取ゼロとして扱いません。")}</p>
    </details>;
    case "conversion": return <Conversion block={block} ctx={ctx} />;
    case "breakdown": return <Breakdown block={block} ctx={ctx} />;
    case "options": return <Options block={block} ctx={ctx} />;
    case "optionTips": return <OptionTips block={block} ctx={ctx} />;
    case "mail": return <MailPanel block={block} ctx={ctx} />;
    case "import": return <ImportPanel block={block} ctx={ctx} />;
    case "suggestSenders": return <SuggestSenders block={block} ctx={ctx} />;
    case "sources": return <SourcesBlock block={block} ctx={ctx} />;
    case "limits": return <LimitWarnings block={block} ctx={ctx} />;
    case "setup": return <SetupCard block={block} ctx={ctx} />;
    case "composer": return <ComposerBlock block={block} ctx={ctx} />;
    case "month": return <MonthBlock block={block} ctx={ctx} />;
    case "pixels": return <PixelsBlock block={block} ctx={ctx} />;
    case "trends": return <TrendsBlock block={block} ctx={ctx} />;
    case "book": return <BookBlock block={block} ctx={ctx} />;
    case "map": return <MapBlock block={block} ctx={ctx} />;
    case "onthisday": return <OnThisDayBlock block={block} ctx={ctx} />;
    case "companion": return <CompanionBlock block={block} ctx={ctx} />;
    case "companionSettings": return <CompanionSettingsBlock block={block} ctx={ctx} />;
    case "lockSettings": return <LockSettingsBlock block={block} ctx={ctx} />;
    case "top": return (
      <section className={styles.panel}>
        <h3 className={styles.panelTitle}>{block.label}</h3>
        {block.rows.length ? (
          <ol className={styles.top}>
            {block.rows.map((r) => <li key={r.value}><span>{r.label}</span><span className={styles.muted}>{ctx.copy(`${r.count}×`, `${r.count} 次`, `${r.count} 回`)}</span></li>)}
          </ol>
        ) : <p className={styles.empty}>{block.empty ?? ctx.copy("Nothing in this period yet.", "这段时间还没有记录。", "この期間の記録はまだありません。")}</p>}
      </section>
    );
  }
}
function Stat({ block, ctx }: { block: Extract<ResolvedBlock, { type: "stat" }>; ctx: Ctx }) {
  return (
    <div className={styles.stat}>
      <span className={styles.statLabel}>{block.label}</span>
      <span className={styles.statValue}>{block.value === null ? "—" : formatNumber(block.value, ctx.locale, block.decimals, block.signed)}{block.value !== null && block.of !== undefined && block.of !== null ? <small> / {formatNumber(block.of, ctx.locale, 0)}</small> : null}{block.value !== null && block.to !== undefined && block.to !== null ? <>–{formatNumber(block.to, ctx.locale, block.decimals)}</> : null}{block.value !== null && block.unit ? <small> {block.unit}</small> : null}</span>
      {block.caption ? <span className={styles.statCaption}>{block.caption}</span> : null}
    </div>
  );
}
function Ring({ block, ctx }: { block: Extract<ResolvedBlock, { type: "ring" }>; ctx: Ctx }) {
  const value = block.value ?? 0;
  const { target, goal } = block;
  const low = goal === "range" ? block.low ?? null : null, high = goal === "range" ? block.high ?? null : null;
  // The circle is the target, or for a range its top, so the band is the last stretch before full.
  const scale = (goal === "range" && high !== null && high > 0 ? high : target) || 0;
  const share = scale ? value / scale : 0;
  const percent = target ? Math.round((value / target) * 100) : null;
  const n = (v: number) => formatNumber(v, ctx.locale, block.decimals);
  const unit = block.unit ? ` ${block.unit}` : "";
  const state: "none" | "under" | "good" | "over" = !target ? "none"
    : goal === "range" && low !== null && high !== null ? (value < low ? "under" : value > high ? "over" : "good")
    : goal === "min" ? (value >= target ? "good" : "under")
    : goal === "max" ? (value > target ? "over" : "under")
    : value > target * 1.05 ? "over" : "under";
  const r = 34, c = 2 * Math.PI * r, band = 41;
  const arc = (from: number, to: number) => {
    const a = (t: number) => (Math.min(t, 0.999) * 2 * Math.PI) - Math.PI / 2;
    const [x1, y1, x2, y2] = [42 + band * Math.cos(a(from)), 42 + band * Math.sin(a(from)), 42 + band * Math.cos(a(to)), 42 + band * Math.sin(a(to))];
    return `M ${x1} ${y1} A ${band} ${band} 0 ${Math.min(to, 0.999) - from > 0.5 ? 1 : 0} 1 ${x2} ${y2}`;
  };
  const aim = !target ? ""
    : goal === "range" && low !== null && high !== null ? ctx.copy(`Aim ${n(low)}–${n(high)}`, `目标 ${n(low)}–${n(high)}`, `目安 ${n(low)}–${n(high)}`)
    : goal === "min" ? ctx.copy(`At least ${n(target)}`, `至少 ${n(target)}`, `${n(target)} 以上`)
    : goal === "max" ? ctx.copy(`At most ${n(target)}`, `最多 ${n(target)}`, `${n(target)} まで`)
    : ctx.copy(`Target ${n(target)}`, `目标 ${n(target)}`, `目標 ${n(target)}`);
  const gap = (v: number) => `${n(Math.abs(v))}${unit}`;
  const status = !target ? ""
    : goal === "range" && low !== null && high !== null
      ? (state === "good" ? ctx.copy("In range", "在范围内", "範囲内") : state === "over" ? ctx.copy(`${gap(value - high)} over`, `超出 ${gap(value - high)}`, `${gap(value - high)} 超過`) : ctx.copy(`${gap(low - value)} to go`, `还差 ${gap(low - value)}`, `あと ${gap(low - value)}`))
    : goal === "min" ? (state === "good" ? ctx.copy("Reached", "已达标", "達成") : ctx.copy(`${gap(target - value)} to go`, `还差 ${gap(target - value)}`, `あと ${gap(target - value)}`))
    : goal === "max" ? (state === "over" ? ctx.copy(`${gap(value - target)} over the limit`, `超出上限 ${gap(value - target)}`, `上限を ${gap(value - target)} 超過`) : ctx.copy(`${gap(target - value)} left`, `还剩 ${gap(target - value)}`, `残り ${gap(target - value)}`))
    : value <= target ? ctx.copy(`${gap(target - value)} left`, `还剩 ${gap(target - value)}`, `残り ${gap(target - value)}`) : ctx.copy(`${gap(value - target)} over`, `超出 ${gap(value - target)}`, `${gap(value - target)} 超過`);
  return (
    <div className={styles.ring} data-state={state}>
      <svg viewBox="0 0 84 84" width="84" height="84" role="img" aria-label={`${block.label}: ${n(value)}${unit}. ${aim ? `${aim}. ` : ""}${status}`}>
        <circle cx="42" cy="42" r={r} className={styles.ringTrack} />
        {scale && low !== null && high !== null ? <path d={arc(low / scale, high / scale)} className={styles.ringBand} /> : null}
        {scale && goal === "max" ? <path d={arc(0.985, 1)} className={styles.ringLimit} /> : null}
        {scale ? <circle cx="42" cy="42" r={r} className={state === "over" ? styles.ringOver : state === "good" ? styles.ringGood : styles.ringFill} strokeDasharray={`${Math.min(share, 1) * c} ${c}`} transform="rotate(-90 42 42)" /> : null}
        <text x="42" y="46" textAnchor="middle" className={styles.ringText}>{percent !== null ? `${percent}%` : "—"}</text>
      </svg>
      <div className={styles.ringCaption}>
        <span className={styles.statLabel}>{block.label}</span>
        <span className={styles.ringNumbers}>{n(value)}{unit ? <small>{unit}</small> : null}</span>
        {aim ? <span className={styles.ringAim}>{aim}</span> : null}
        <span className={`${styles.ringStatus} ${state === "over" ? styles.over : state === "good" ? styles.good : styles.muted}`}>{status}</span>
      </div>
    </div>
  );
}
/** Round axis steps (1, 2, 2.5 or 5 times a power of ten) covering lo..hi. */
function niceTicks(lo: number, hi: number, count = 4) {
  const span = Math.max(hi - lo, 1e-9);
  const raw = span / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? raw;
  const start = Math.floor(lo / step) * step, end = Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  for (let v = start; v <= end + step / 2 && ticks.length < 12; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
  return ticks;
}
function Chart({ block, ctx }: { block: Extract<ResolvedBlock, { type: "chart" }>; ctx: Ctx }) {
  const W = 640, H = 200, L = 44, R = 16, T = 10, B = 28;
  const points = block.points;
  const day = (d: string) => Date.parse(`${d}T00:00:00Z`) / 864e5;
  const values = points.map((p) => p.value);
  const days = Math.max(1, day(block.to) - day(block.from) + 1);
  // Bars sit in day slots; a line runs from the first day to the last.
  const slot = (W - L - R) / days;
  const barW = Math.max(3, Math.min(18, slot * 0.68));
  const X = (d: string) => block.chart === "bar" ? L + (day(d) - day(block.from) + 0.5) * slot : L + ((day(d) - day(block.from)) / Math.max(1, days - 1)) * (W - L - R);
  const ref = block.reference?.value;
  const dataLo = Math.min(...values, ...(ref !== undefined ? [ref] : [])), dataHi = Math.max(...values, ...(ref !== undefined ? [ref] : []), 0.0001);
  const ticks = block.chart === "bar" ? niceTicks(0, dataHi || 1) : niceTicks(dataLo - (dataHi - dataLo || 1) * 0.15, dataHi + (dataHi - dataLo || 1) * 0.15);
  const lo = ticks[0], hi = ticks[ticks.length - 1];
  const Y = (v: number) => T + (1 - (v - lo) / (hi - lo || 1)) * (H - T - B);
  const fmtDate = (d: string) => new Intl.DateTimeFormat(ctx.locale, { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
  const decimals = hi - lo < 5 ? 1 : 0;
  const label = (p: { date: string; value: number }) => `${fmtDate(p.date)}: ${formatNumber(p.value, ctx.locale, currencyDigits(block.unit))}${block.unit ? ` ${block.unit}` : ""}`;
  return (
    <figure className={styles.panel}>
      <figcaption className={styles.chartHead}>
        <span className={styles.panelTitle}>{block.label}{block.unit ? <span className={styles.muted}> · {block.unit}</span> : null}</span>
        {block.reference && points.length ? <span className={styles.legend}><span className={styles.legendSwatch} aria-hidden="true" />{`${block.reference.label} ${formatNumber(block.reference.value, ctx.locale)}${block.unit ? ` ${block.unit}` : ""}`}</span> : null}
      </figcaption>
      {points.length === 0 ? <p className={styles.empty}>{ctx.copy("No entries in this period yet.", "这段时间还没有记录。", "この期間の記録はまだありません。")}</p> : (
        <svg viewBox={`0 0 ${W} ${H}`} className={styles.chart} role="img" aria-label={`${block.label}. ${points.slice(-1).map(label).join("")}`}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={L} x2={W - R} y1={Y(t)} y2={Y(t)} className={styles.gridLine} />
              <text x={L - 8} y={Y(t) + 4} textAnchor="end" className={styles.axis}>{formatNumber(t, ctx.locale, decimals)}</text>
            </g>
          ))}
          <text x={L} y={H - 6} className={styles.axis}>{fmtDate(block.from)}</text>
          <text x={W - R} y={H - 6} textAnchor="end" className={styles.axis}>{fmtDate(block.to)}</text>
          {block.chart === "line" ? (
            <>
              <polyline points={points.map((p) => `${X(p.date)},${Y(p.value)}`).join(" ")} className={styles.line} />
              {points.map((p) => <circle key={p.date} cx={X(p.date)} cy={Y(p.value)} r={points.length > 40 ? 2 : 3} className={styles.dot}><title>{label(p)}</title></circle>)}
            </>
          ) : points.map((p) => (
            <rect key={p.date} x={X(p.date) - barW / 2} y={Y(p.value)} width={barW} height={Math.max(0, Y(lo) - Y(p.value))} rx="2" className={styles.bar}>
              <title>{label(p)}</title>
            </rect>
          ))}
          {block.reference ? <line x1={L} x2={W - R} y1={Y(block.reference.value)} y2={Y(block.reference.value)} className={styles.reference} /> : null}
        </svg>
      )}
    </figure>
  );
}
function List({ block, ctx }: { block: Extract<ResolvedBlock, { type: "list" }>; ctx: Ctx }) {
  const collection = collectionOf(ctx.manifest, block.collection);
  const remove = async (id: string) => {
    await extensionsApi.deleteRecord(ctx.manifest.id, block.collection, id).catch(() => undefined);
    announceExtensionsChanged();
    ctx.reload();
  };
  const [changeFailed, setChangeFailed] = useState<string | null>(null);
  const change = async (id: string, field: string, value: string | boolean) => {
    setChangeFailed(null);
    try {
      await extensionsApi.updateRecord(ctx.manifest.id, block.collection, id, { [field]: value });
    } catch {
      setChangeFailed(id);
      return;
    }
    announceExtensionsChanged();
    ctx.reload();
  };
  const [splitting, setSplitting] = useState<string | null>(null);
  return (
    <section className={styles.panel}>
      <h3 className={styles.panelTitle}>{block.label}</h3>
      {block.rows.length === 0 ? <p className={styles.empty}>{block.empty ?? ctx.copy("Nothing here yet.", "这里还没有内容。", "まだ何もありません。")}</p> : (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead><tr>{block.columns.map((c) => {
              const field = fieldOf(collection, c);
              return <th key={c} className={field.type === "number" || field.type === "integer" ? styles.num : undefined}>{text(field.label, ctx.locale)}</th>;
            })}<th aria-label={ctx.copy("Actions", "操作", "操作")} /></tr></thead>
            <tbody>{block.rows.map((row) => (
              <Fragment key={row.id}>
              <tr>
                {block.columns.map((c) => {
                  const field = fieldOf(collection, c);
                  if (block.edit?.includes(c) && field.type === "boolean") {
                    return (
                      <td key={c}>
                        <input type="checkbox" checked={row.data[c] === true} aria-label={text(field.label, ctx.locale)} onChange={(e) => change(row.id, c, e.target.checked)} />
                      </td>
                    );
                  }
                  if (c === "income_source" && row.data.kind !== "income") return <td key={c}>—</td>;
                  if (block.edit?.includes(c)) {
                    const current = typeof row.data[c] === "string" ? String(row.data[c]) : field.custom?.fallback ?? (c === "kind" && block.collection === "expenses" ? "spend" : "");
                    const choices = offeredOptions(field);
                    return (
                      <td key={c}>
                        {block.colors && field.custom && <span className={styles.categoryMark} style={{ backgroundColor: categoryColor(current, block.colors[current]) }} />}
                        <select className={styles.cellSelect} value={current} aria-label={text(field.label, ctx.locale)} onChange={(e) => change(row.id, c, e.target.value)}>
                          {current && !choices.includes(current) ? <option value={current}>{formatValue(field, current, ctx.locale)}</option> : null}
                          {choices.map((o) => <option key={o} value={o}>{text(field.optionLabels?.[o], ctx.locale) || o}</option>)}
                        </select>
                      </td>
                    );
                  }
                  return <td key={c} className={field.type === "number" || field.type === "integer" ? styles.num : undefined}>{block.collection === "expenses" && typeof row.data[c] === "number" ? formatNumber(Number(row.data[c]), ctx.locale, 2) : formatValue(field, row.data[c], ctx.locale)}</td>;
                })}
                <td className={styles.rowActions}>
                  {block.split && row.data.kind !== "income" && row.data.kind !== "transfer" ? (
                    <button type="button" className={styles.iconButton} data-active={typeof row.data[ctx.manifest.split?.paid ?? ""] === "number" || undefined} aria-expanded={splitting === row.id}
                      onClick={() => setSplitting(splitting === row.id ? null : row.id)} aria-label={ctx.copy("Split with others", "与他人分摊", "割り勘")} title={ctx.copy("Split with others", "与他人分摊", "割り勘")}><Users size={14} /></button>
                  ) : null}
                  <button type="button" className={styles.iconButton} onClick={() => remove(row.id)} aria-label={ctx.copy("Delete", "删除", "削除")} title={ctx.copy("Delete", "删除", "削除")}><Trash2 size={14} /></button>
                </td>
              </tr>
              {splitting === row.id ? (
                <tr className={styles.splitRow}><td colSpan={block.columns.length + 1}><SplitPanel row={row} ctx={ctx} collection={block.collection} onDone={() => setSplitting(null)} /></td></tr>
              ) : null}
              {changeFailed === row.id ? (
                <tr><td colSpan={block.columns.length + 1}><p className={styles.error} role="alert">{ctx.copy("Couldn't save that change. Try again.", "无法保存这项更改，请重试。", "変更を保存できませんでした。もう一度お試しください。")}</p></td></tr>
              ) : null}
              </Fragment>
            ))}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}
function Form({ block, ctx }: { block: Extract<ResolvedBlock, { type: "form" }>; ctx: Ctx }) {
  const collection = collectionOf(ctx.manifest, block.collection);
  const blank = () => Object.fromEntries(block.fields.map((f) => {
    const field = fieldOf(collection, f);
    const v = block.initial?.[f] ?? (block.collection === "expenses" && f === "kind" ? "spend" : undefined);
    if (field.type === "boolean") return [f, String(v === null || v === undefined ? field.defaultValue ?? false : v)];
    return [f, v === null || v === undefined ? "" : String(v)];
  }));
  const [values, setValues] = useState<Record<string, string>>(blank);
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const [problems, setProblems] = useState<string[]>([]);
  const visibleFields = block.fields.filter(f => {
    if (block.collection !== "expenses") return true;
    if (f === "income_source") return values.kind === "income";
    if (f === "category" || f === "tag") return values.kind !== "income" && values.kind !== "transfer";
    return true;
  });
  const [open, setOpen] = useState(block.single && !block.initial);
  if (useInputsChanged(block.initial)) { setValues(blank()); }
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setState("saving"); setProblems([]);
    const data: Record<string, unknown> = block.single ? { ...(block.initial ?? {}) } : {};
    for (const name of visibleFields) {
      const field = fieldOf(collection, name);
      const raw = values[name];
      data[name] = raw === "" ? null : field.type === "number" || field.type === "integer" ? Number(raw) : field.type === "boolean" ? raw === "true" : raw;
    }
    try {
      await extensionsApi.addRecord(ctx.manifest.id, block.collection, data);
      setState("saved");
      if (!block.single) setValues(blank());
      announceExtensionsChanged();
      ctx.reload();
      setTimeout(() => setState("idle"), 1800);
    } catch (error) {
      setState("idle");
      const body = (error as { body?: { problems?: string[] } }).body;
      setProblems(body?.problems?.length ? body.problems : [ctx.copy("It could not be saved. Check the values and try again.", "保存失败，请检查后重试。", "保存できませんでした。値を確認してもう一度お試しください。")]);
    }
  };
  const fields = (
    <form className={styles.form} onSubmit={submit}>
      <div className={styles.formGrid}>
        {visibleFields.map((name) => {
          const field = fieldOf(collection, name);
          const id = `${block.collection}-${name}`;
          const label = `${text(field.label, ctx.locale)}${field.unit ? ` (${field.unit})` : ""}`;
          return (
            <label key={name} htmlFor={id} className={field.type === "text" ? styles.wide : undefined}>
              <span>{label}{field.required ? <span aria-hidden="true"> *</span> : null}</span>
              {field.type === "boolean" ? (
                <input id={id} type="checkbox" className={styles.checkbox} checked={values[name] === "true"} onChange={(e) => setValues({ ...values, [name]: String(e.target.checked) })} />
              ) : field.format === "currency" ? (
                <CurrencyInput id={id} value={values[name]} required={field.required} onChange={(v) => setValues({ ...values, [name]: v })} />
              ) : field.type === "enum" ? (
                <select id={id} value={values[name]} required={field.required} onChange={(e) => setValues({ ...values, [name]: e.target.value })}>
                  <option value="">{ctx.copy("Choose…", "请选择…", "選択…")}</option>
                  {offeredOptions(field).map((o) => <option key={o} value={o}>{text(field.optionLabels?.[o], ctx.locale) || o}</option>)}
                </select>
              ) : (
                <input id={id} value={values[name]} required={field.required && !(field.type === "date" && !block.single)}
                  type={field.format === "time" ? "time" : field.type === "number" || field.type === "integer" ? "number" : field.type === "date" ? "date" : "text"}
                  step={field.type === "integer" ? 1 : field.type === "number" ? "any" : undefined}
                  min={field.min} max={field.max} maxLength={field.maxLength}
                  onChange={(e) => setValues({ ...values, [name]: e.target.value })} />
              )}
            </label>
          );
        })}
      </div>
      <div className={styles.formActions}>
        <button type="submit" className="om-button om-button-primary" disabled={state === "saving"}>{block.submit ?? ctx.copy("Save", "保存", "保存")}</button>
        {state === "saved" ? <span className={styles.saved} role="status">{ctx.copy("Saved", "已保存", "保存しました")}</span> : null}
      </div>
      {problems.length ? <ul className={styles.error} role="alert">{problems.map((p) => <li key={p}>{p}</li>)}</ul> : null}
    </form>
  );
  return (
    <section className={styles.panel}>
      {block.single ? <h3 className={styles.panelTitle}>{block.label}</h3> : (
        <button type="button" className={styles.disclosure} aria-expanded={open} onClick={() => setOpen(!open)}>{block.label}</button>
      )}
      {block.single || open ? fields : null}
    </section>
  );
}
function defaultChoice(field: ExtensionField) {
  // Meals default by the time of day; other choices start empty.
  if (field.name === "meal" && field.options?.includes("breakfast")) {
    const hour = new Date().getHours();
    return hour < 11 ? "breakfast" : hour < 15 ? "lunch" : hour < 21 ? "dinner" : "snack";
  }
  return field.options?.[0] ?? "";
}
function Quick({ block, ctx }: { block: Extract<ResolvedBlock, { type: "quick" }>; ctx: Ctx }) {
  const from = collectionOf(ctx.manifest, block.from), into = collectionOf(ctx.manifest, block.into);
  const [picked, setPicked] = useState<string | null>(null);
  const [servings, setServings] = useState("1");
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const batch = useBatchWrite(ctx, `quick:${block.from}:${block.into}`);
  // With a group, records sharing its value (the foods of one saved meal) are one button.
  const entries = (() => {
    if (!block.group) return block.items.map((i) => ({ id: i.id, title: String(i.data[block.title] ?? ""), records: [i.data] }));
    const groups = new Map<string, { id: string; title: string; records: RecordData[] }>();
    for (const i of block.items) {
      const name = String(i.data[block.group] ?? "").trim();
      if (!name) continue;
      const g = groups.get(name) ?? { id: `group:${name}`, title: name, records: [] };
      g.records.push(i.data);
      groups.set(name, g);
    }
    return [...groups.values()].slice(0, 24);
  })();
  const entry = entries.find((i) => i.id === picked);
  const shownField = block.scale[0] ? block.map[block.scale[0]] : undefined;
  const open = (id: string) => {
    setPicked(id === picked ? null : id);
    setServings("1");
    setChoices(Object.fromEntries(block.choose.map((f) => [f, defaultChoice(fieldOf(into, f))])));
  };
  const log = async () => {
    if (!entry || busy) return;
    const factor = Number(servings) > 0 ? Number(servings) : 1;
    setBusy(true);
    const items = entry.records.map((record) => {
      const data: Record<string, unknown> = { ...choices };
      for (const [target, source] of Object.entries(block.map)) {
        const v = record[source];
        data[target] = typeof v === "number" && block.scale.includes(target) ? Math.round(v * factor * 10) / 10 : v;
      }
      if (into.fields.some((f) => f.name === "source" && f.options?.includes("saved"))) data.source = "saved";
      return data;
    });
    const ok = await batch.write(block.into, items, JSON.stringify([entry.id, choices, factor]));
    setBusy(false);
    if (ok !== false) {
      setSaved(entry.title);
      setPicked(null);
      setTimeout(() => setSaved(null), 2500);
    }
    announceExtensionsChanged();
    ctx.reload();
  };
  const total = (records: RecordData[]) => shownField ? records.map((r) => r[shownField]).filter((v): v is number => typeof v === "number").reduce((a, b) => a + b, 0) : null;
  return (
    <section className={styles.panel}>
      <h3 className={styles.panelTitle}>{block.label}</h3>
      {entries.length === 0 ? <p className={styles.muted}>{block.empty}</p> : (
        <div className={styles.quickItems}>
          {entries.map((i) => {
            const sum = total(i.records);
            return (
              <button key={i.id} type="button" className={styles.quickItem} aria-expanded={picked === i.id} onClick={() => open(i.id)}>
                <span>{i.title}</span>
                {shownField && sum !== null && i.records.some((r) => typeof r[shownField] === "number") ? <small>{formatValue(fieldOf(from, shownField), Math.round(sum * 10) / 10, ctx.locale)}{block.group ? ` · ${ctx.copy(i.records.length === 1 ? "1 food" : `${i.records.length} foods`, `${i.records.length} 种`, `${i.records.length}品`)}` : ""}</small> : null}
              </button>
            );
          })}
        </div>
      )}
      {entry ? (
        <div className={styles.quickPanel}>
          {block.group ? <p className={`${styles.muted} ${styles.quickNote}`}>{entry.records.map((r) => String(r[block.title] ?? "")).filter(Boolean).join(", ")}</p> : null}
          {block.choose.map((name) => {
            const field = fieldOf(into, name);
            return (
              <label key={name}><span>{text(field.label, ctx.locale)}</span>
                <select value={choices[name] ?? ""} onChange={(e) => setChoices({ ...choices, [name]: e.target.value })}>
                  {offeredOptions(field).map((o) => <option key={o} value={o}>{text(field.optionLabels?.[o], ctx.locale) || o}</option>)}
                </select>
              </label>
            );
          })}
          {block.scale.length ? (
            <label><span>{ctx.copy("Servings", "份数", "人前")}</span>
              <input type="number" min="0.25" max="20" step="0.25" value={servings} onChange={(e) => setServings(e.target.value)} />
            </label>
          ) : null}
          <button type="button" className="om-button om-button-primary" disabled={busy} onClick={log}>{ctx.copy("Log it", "记录", "記録する")}</button>
        </div>
      ) : null}
      {saved ? <p className={styles.saved} role="status">{ctx.copy(`Logged ${saved}`, `已记录 ${saved}`, `${saved}を記録しました`)}</p> : null}
      {batch.problem ? <p className={styles.error} role="alert">{batch.problem}</p> : null}
    </section>
  );
}
/**
 * Writes a group of records (the foods of a meal) as one batch. The batch id is kept until the write
 * succeeds, even across the reload that follows a failure, so trying again adds only what is missing;
 * a different choice starts a new batch.
 */
function useBatchWrite(ctx: Ctx, slot: string) {
  const where = `${ctx.manifest.id}:${slot}`;
  const [problem, setProblem] = useState<string | null>(() => pendingBatches.get(where)?.problem ?? null);
  /** Resolves to how many records the batch held, or false when it failed. */
  const write = async (collection: string, items: Record<string, unknown>[], key: string): Promise<number | false> => {
    const pending = pendingBatches.get(where);
    // A retry sends the very items of the first try: the server keys each write by its place in the
    // batch, and after a partial write the reloaded source (today's meal) may already hold some of them.
    const batch = pending?.key === key ? pending : { key, id: crypto.randomUUID(), items, problem: null };
    pendingBatches.set(where, batch);
    setProblem(null);
    try {
      await extensionsApi.addRecords(ctx.manifest.id, collection, batch.items, batch.id);
      // Only this request's own entry: a newer write in the same place keeps its batch.
      if (pendingBatches.get(where)?.id === batch.id) pendingBatches.delete(where);
      return batch.items.length;
    } catch (error) {
      const { body } = error as { body?: { problems?: string[]; nothingSaved?: boolean } };
      const rejected = body?.nothingSaved === true;
      // Nothing was written, so the items are let go (a corrected try sends its own), but the message
      // is kept for the reload that follows. An empty key never matches, so the next try starts afresh.
      const message = body?.problems?.length ? body.problems.join(" ") : ctx.copy("Not everything was saved. Try again; nothing will be added twice.", "没有全部保存。请重试，不会重复添加。", "すべては保存できませんでした。もう一度お試しください。二重には追加されません。");
      // Only an entry this request still owns is changed, so another request's message is never overwritten.
      if (pendingBatches.get(where) === batch) {
        if (rejected) pendingBatches.set(where, { key: "", id: "", items: [], problem: message });
        else batch.problem = message;
      }
      setProblem(message);
      return false;
    }
  };
  return { write, problem };
}
/** Log a past group again (yesterday's lunch), or keep it as a saved group (a saved meal). */
function Repeat({ block, ctx }: { block: Extract<ResolvedBlock, { type: "repeat" }>; ctx: Ctx }) {
  const collection = collectionOf(ctx.manifest, block.collection);
  const by = fieldOf(collection, block.by);
  const keyOf = (g: { date: string; key: string }) => `${g.date}:${g.key}`;
  const yesterday = (() => { const d = new Date(`${block.today}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); })();
  // Start on the same meal yesterday when there is one, else the newest earlier meal.
  const initial = () => {
    const now = defaultChoice(by);
    return block.groups.find((g) => g.date === yesterday && g.key === now) ?? block.groups.find((g) => g.date < block.today) ?? block.groups[0];
  };
  const [picked, setPicked] = useState<string>(() => { const g = initial(); return g ? keyOf(g) : ""; });
  const [as, setAs] = useState(() => defaultChoice(by));
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const batch = useBatchWrite(ctx, `repeat:${block.collection}`);
  const group = block.groups.find((g) => keyOf(g) === picked);
  const dayName = (date: string) => date === block.today ? ctx.copy("Today", "今天", "今日") : date === yesterday ? ctx.copy("Yesterday", "昨天", "昨日")
    : new Intl.DateTimeFormat(ctx.locale, { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
  const keyLabel = (key: string) => text(by.optionLabels?.[key], ctx.locale) || key;
  const sumField = block.sum ? fieldOf(collection, block.sum) : undefined;
  const finish = (ok: boolean, message: string) => {
    if (ok) { setDone(message); setTimeout(() => setDone(null), 2500); }
    announceExtensionsChanged();
    ctx.reload();
  };
  const logAgain = async () => {
    if (!group || busy) return;
    setBusy(true);
    const items = group.items.map((item) => {
      const data: Record<string, unknown> = { [block.by]: as };
      for (const f of block.copy) if (item.data[f] !== undefined && item.data[f] !== null) data[f] = item.data[f];
      return data;
    });
    const count = await batch.write(block.collection, items, JSON.stringify(["again", keyOf(group), as]));
    setBusy(false);
    finish(count !== false, ctx.copy(`Logged ${count === 1 ? "1 item" : `${count} items`} for today`, `已为今天记录 ${count} 项`, `今日の分として${count}件記録しました`));
  };
  const save = async () => {
    const title = name.trim();
    if (!group || !block.save || !title || busy) return;
    const target = block.save;
    setBusy(true);
    const items = group.items.map((item) => {
      const data: Record<string, unknown> = { [target.name]: title };
      for (const [to, from] of Object.entries(target.map)) if (item.data[from] !== undefined && item.data[from] !== null) data[to] = item.data[from];
      return data;
    });
    const ok = await batch.write(target.collection, items, JSON.stringify(["save", keyOf(group), title]));
    setBusy(false);
    if (ok !== false) setName("");
    finish(ok !== false, ctx.copy(`Saved "${title}"`, `已保存「${title}」`, `「${title}」を保存しました`));
  };
  return (
    <section className={styles.panel}>
      <h3 className={styles.panelTitle}>{block.label}</h3>
      {!block.groups.length ? <p className={styles.muted}>{block.empty}</p> : (
        <div className={styles.repeat}>
          <label className={styles.repeatPick}><span className={styles.visuallyHidden}>{block.label}</span>
            <select value={picked} onChange={(e) => setPicked(e.target.value)}>
              {block.groups.map((g) => (
                <option key={keyOf(g)} value={keyOf(g)}>
                  {`${dayName(g.date)} · ${keyLabel(g.key)}`}{g.total !== null && sumField ? ` · ${formatValue(sumField, g.total, ctx.locale)}` : ""}
                </option>
              ))}
            </select>
          </label>
          {group ? <p className={styles.muted}>{group.items.map((i) => String(i.data[block.title] ?? "")).filter(Boolean).join(", ")}</p> : null}
          <div className={styles.quickPanel}>
            <label><span>{ctx.copy("Log again today as", "今天再记一次，作为", "今日の分として記録")}</span>
              <select value={as} onChange={(e) => setAs(e.target.value)}>
                {offeredOptions(by).map((o) => <option key={o} value={o}>{keyLabel(o)}</option>)}
              </select>
            </label>
            <button type="button" className="om-button om-button-primary" disabled={!group || busy} onClick={logAgain}>{ctx.copy("Log again", "再记一次", "もう一度記録")}</button>
          </div>
          {block.save ? (
            <form className={styles.quickPanel} onSubmit={(e) => { e.preventDefault(); void save(); }}>
              <label><span>{ctx.copy("Or save it as a meal named", "或保存为套餐，名称", "またはセットとして保存（名前）")}</span>
                <input className={styles.nameInput} value={name} maxLength={120} placeholder={ctx.copy("My usual breakfast", "我的固定早餐", "いつもの朝ごはん")} onChange={(e) => setName(e.target.value)} />
              </label>
              <button type="submit" className="om-button" disabled={!group || !name.trim() || busy}>{ctx.copy("Save meal", "保存套餐", "セットを保存")}</button>
            </form>
          ) : null}
        </div>
      )}
      {done ? <p className={styles.saved} role="status">{done}</p> : null}
      {batch.problem ? <p className={styles.error} role="alert">{batch.problem}</p> : null}
    </section>
  );
}
/** Buttons that each add a fixed amount for today (a glass of water), with undo for the last one. */
function Add({ block, ctx }: { block: Extract<ResolvedBlock, { type: "add" }>; ctx: Ctx }) {
  const collection = collectionOf(ctx.manifest, block.collection);
  const slot = `${ctx.manifest.id}:${block.collection}:${block.field}`;
  const undoScope = currentUndoScope();
  const [undoState, setUndoState] = useState(() => ({ scope: undoScope, entry: undoScope?.get(slot) ?? null }));
  const last = undoState.scope === undoScope ? undoState.entry : null;
  const [busy, setBusy] = useState(false);
  const unit = block.unit ?? fieldOf(collection, block.field).unit ?? "";
  const n = (v: number) => `${formatNumber(v, ctx.locale, 0)}${unit ? ` ${unit}` : ""}`;
  const add = async (amount: number) => {
    if (!undoScope || undoScope !== currentUndoScope()) return;
    setBusy(true);
    try {
      const { record } = await extensionsApi.addRecord(ctx.manifest.id, block.collection, { [block.field]: amount });
      if (undoScope !== currentUndoScope()) return;
      const entry = { id: String((record as { id?: unknown })?.id ?? ""), amount };
      undoScope.set(slot, entry);
      setUndoState({ scope: undoScope, entry });
      announceExtensionsChanged();
      ctx.reload();
    } catch { /* try again */ } finally { setBusy(false); }
  };
  const undo = async () => {
    if (!last?.id || !undoScope || undoScope !== currentUndoScope()) return;
    setBusy(true);
    try {
      await extensionsApi.deleteRecord(ctx.manifest.id, block.collection, last.id);
      if (undoScope !== currentUndoScope()) return;
      if (undoScope.get(slot) === last) undoScope.delete(slot);
      setUndoState({ scope: undoScope, entry: null });
      announceExtensionsChanged();
      ctx.reload();
    } catch { /* try again */ } finally { setBusy(false); }
  };
  return (
    <section className={styles.panel}>
      <h3 className={styles.panelTitle}>{block.label} <span className={styles.muted}>{ctx.copy(`${n(block.total)} today`, `今天 ${n(block.total)}`, `今日 ${n(block.total)}`)}</span></h3>
      <div className={styles.quickItems}>
        {block.amounts.map((a) => <button key={a} type="button" className={styles.quickItem} disabled={busy} onClick={() => add(a)}><span>+{n(a)}</span></button>)}
        {last ? <button type="button" className={styles.quickItem} disabled={busy} onClick={undo}><span>{ctx.copy(`Undo +${n(last.amount)}`, `撤销 +${n(last.amount)}`, `+${n(last.amount)} を取り消す`)}</span></button> : null}
      </div>
    </section>
  );
}
function Prompts({ block, ctx }: { block: Extract<ResolvedBlock, { type: "prompts" }>; ctx: Ctx }) {
  const go = useGo();
  return (
    <div className={styles.prompts}>
      {block.label ? <span className={styles.muted}>{block.label}</span> : null}
      {block.items.map((item) => (
        <a key={item.label} className={styles.prompt} href={askAlbaHref(item.ask)} onClick={(e) => { e.preventDefault(); go(askAlbaHref(item.ask)); }}>
          <MessageCircle size={14} aria-hidden="true" />{item.label}
        </a>
      ))}
    </div>
  );
}
/** "+12 EUR" in red when spending went up, green when down. */
function Change({ now, before, money }: { now: number; before: number; money: (v: number) => string }) {
  const diff = Math.round((now - before) * 100) / 100;
  if (diff === 0) return <span className={styles.muted}>±0</span>;
  return <span className={diff > 0 ? styles.over : styles.good}>{diff > 0 ? "+" : "\u2212"}{money(Math.abs(diff))}</span>;
}
/** The options of an enum the user can add to: rename, hide or show, delete their own. */
function Options({ block, ctx }: { block: Extract<ResolvedBlock, { type: "options" }>; ctx: Ctx }) {
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState("");
  const [editing, setEditing] = useState<{ key: string; name: string; color?: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const save = async (data: Record<string, unknown>) => {
    setBusy(true); setProblem(null);
    try { await extensionsApi.addRecord(ctx.manifest.id, block.store, data); announceExtensionsChanged(); ctx.reload(); }
    catch { setProblem(ctx.copy("That couldn't be saved.", "保存失败。", "保存できませんでした。")); }
    setBusy(false);
  };
  const remove = async (recordId: string) => {
    setBusy(true);
    await extensionsApi.deleteRecord(ctx.manifest.id, block.store, recordId).catch(() => undefined);
    announceExtensionsChanged(); ctx.reload(); setBusy(false);
  };
  const shown = block.rows.filter((r) => !r.hidden), hidden = block.rows.filter((r) => r.hidden);
  const row = (r: (typeof block.rows)[number]) => (
    <li key={r.key} className={styles.optionRow} data-hidden={r.hidden || undefined}>
      {editing?.key === r.key ? (
        <form className={styles.optionEdit} onSubmit={(e) => { e.preventDefault(); if (editing.name.trim()) void save({ key: r.key, name: r.builtIn && !r.renamed && editing.name.trim() === r.label ? "" : editing.name.trim(), hidden: r.hidden, color: editing.color }).then(() => setEditing(null)); }}>
          {editing.color && <input type="color" aria-label={ctx.copy("Category color", "类别颜色", "カテゴリの色")} value={editing.color} onChange={e => setEditing({ ...editing, color: e.target.value })} />}
          <input value={editing.name} maxLength={40} autoFocus onChange={(e) => setEditing({ key: r.key, name: e.target.value })} aria-label={ctx.copy("New name", "新名称", "新しい名前")} />
          <button type="submit" className="om-button om-button-primary" disabled={busy}>{ctx.copy("Save", "保存", "保存")}</button>
          <button type="button" className="om-button om-button-quiet" onClick={() => setEditing(null)}>{ctx.copy("Cancel", "取消", "キャンセル")}</button>
          {r.renamed && r.recordId ? <button type="button" className="om-button om-button-quiet" disabled={busy} onClick={() => { void save({ key: r.key, name: "", hidden: r.hidden }); setEditing(null); }}>{ctx.copy("Use the original name", "恢复原名", "元の名前に戻す")}</button> : null}
        </form>
      ) : (
        <>
          <span className={styles.optionName}>{r.color && <span className={styles.categoryMark} style={{ backgroundColor: r.color }} />}{r.label}{r.builtIn ? null : <small className={styles.optionTag}>{ctx.copy("yours", "自定义", "追加")}</small>}</span>
          <span className={styles.muted}>{r.count ? ctx.copy(`${r.count} in 90 days`, `近 90 天 ${r.count} 笔`, `90日で ${r.count} 件`) : ""}</span>
          <span className={styles.optionActions}>
            <button type="button" className="om-button om-button-quiet" disabled={busy} onClick={() => setEditing({ key: r.key, name: r.label, color: r.color })}>{r.color ? ctx.copy("Name and color", "名称和颜色", "名前と色") : ctx.copy("Rename", "重命名", "名前を変更")}</button>
            <button type="button" className="om-button om-button-quiet" disabled={busy || (!r.hidden && shown.length <= 1)} onClick={() => void save({ key: r.key, name: r.renamed || !r.builtIn ? r.label : "", hidden: !r.hidden, color: r.color })}>
              {r.hidden ? ctx.copy("Show", "显示", "表示") : ctx.copy("Hide", "隐藏", "隠す")}
            </button>
            {!r.builtIn && r.recordId ? <button type="button" className="om-button om-button-quiet" disabled={busy} onClick={() => remove(r.recordId!)}
              title={r.count ? ctx.copy("Its expenses move to Other", "其中的支出会移到“其他”", "その支出は「その他」に移ります") : undefined}>{ctx.copy("Delete", "删除", "削除")}</button> : null}
          </span>
        </>
      )}
    </li>
  );
  return (
    <section className={styles.panel}>
      <h3 className={styles.panelTitle}>{block.label}</h3>
      {block.empty ? <p className={styles.muted}>{block.empty}</p> : null}
      <ul className={styles.optionList}>{shown.map(row)}</ul>
      <form className={styles.optionEdit} onSubmit={(e) => { e.preventDefault(); const name = adding.trim(); if (name) void save({ name }).then(() => setAdding("")); }}>
        <input value={adding} maxLength={40} onChange={(e) => setAdding(e.target.value)} placeholder={ctx.copy("New category, such as Pets", "新类别，例如：宠物", "新しいカテゴリ（例：ペット）")} aria-label={ctx.copy("New category", "新类别", "新しいカテゴリ")} />
        <button type="submit" className="om-button om-button-secondary" disabled={busy || !adding.trim()}>{ctx.copy("Add", "添加", "追加")}</button>
      </form>
      {hidden.length ? (
        <details className={styles.optionHidden}>
          <summary>{ctx.copy(`Hidden (${hidden.length})`, `已隐藏（${hidden.length}）`, `非表示（${hidden.length}）`)}</summary>
          <ul className={styles.optionList}>{hidden.map(row)}</ul>
        </details>
      ) : null}
      {problem ? <p className={styles.error} role="alert">{problem}</p> : null}
    </section>
  );
}
function Conversion({ block, ctx }: { block: Extract<ResolvedBlock, { type: "conversion" }>; ctx: Ctx }) {
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const c = ctx.copy;
  return <section className={styles.panel}>
    <h3 className={styles.panelTitle}>{c("Awaiting conversion", "等待换算", "換算待ち")}</h3>
    <p className={styles.muted}>{c("Excluded from totals. Confirm the amount in your home currency.", "暂不计入合计。请确认本币金额。", "合計から除外しています。基準通貨での金額を確認してください。")}</p>
    {block.rows.map(r => <form className={styles.convert} key={r.id} onSubmit={async event => {
      event.preventDefault();
      const amount = Number(new FormData(event.currentTarget).get("amount"));
      setBusy(true); setError(false);
      try {
        await extensionsApi.updateRecord(ctx.manifest.id, "expenses", r.id, { amount, currency: block.home, original_currency: r.currency, original_amount: r.amount });
        announceExtensionsChanged(); ctx.reload();
      } catch { setError(true); } finally { setBusy(false); }
    }}>
      <span>{r.date} · {r.merchant} · {r.amount} {r.currency}</span>
      <label>{block.home} <input name="amount" required type="number" min={r.amount >= 0 ? 0 : undefined} max={r.amount < 0 ? 0 : undefined} step="0.01" /></label>
      <button type="submit" disabled={busy} className="om-button om-button-secondary">{c("Confirm", "确认", "確定")}</button>
    </form>)}
    <details className={styles.detailDisclosure}>
      <summary>{c("Edit or delete pending transactions", "编辑或删除待换算交易", "換算待ちの取引を編集・削除")}</summary>
      <List ctx={ctx} block={{ type: "list", label: c("Original amounts", "原始金额", "元の金額"), collection: "expenses",
        rows: block.rows.map(r => ({ id: r.id, data: { ...r.data, currency: r.currency } })),
        columns: ["date", "merchant", "kind", "currency", "amount"], edit: ["kind"], split: true }} />
    </details>
    {error && <p role="alert">{c("Could not save. Check the amount and retry.", "无法保存，请检查金额并重试。", "保存できません。金額を確認してやり直してください。")}</p>}
  </section>;
}
function Breakdown({ block: base, ctx }: { block: Extract<ResolvedBlock, { type: "breakdown" }>; ctx: Ctx }) {
  const [open, setOpen] = useState<string | null>(null);
  const [selected, select] = useState(0);
  const block = base.alternatives?.[selected - 1] ?? base;
  const rows = block.rows.filter((r) => r.value !== 0 || r.entries?.length || r.limit !== null || (r.before ?? 0) !== 0);
  const mixed = !!block.refunds || rows.some(r => r.value < 0);
  const scale = Math.max(1, ...rows.map((r) => Math.max(Math.abs(r.value), r.limit ?? 0)));
  const money = (v: number) => `${formatNumber(v, ctx.locale, currencyDigits(base.unit) ?? 2)}${base.unit ? ` ${base.unit}` : ""}`;
  return (
    <section className={styles.panel}>
      {base.alternatives && <div className={styles.periodSwitch} role="group" aria-label={ctx.copy("Transaction type", "交易类型", "取引の種類")}>
        {[ctx.copy("Spending", "支出", "支出"), ...base.alternatives.map(a => a.label)].map((name, i) =>
          <button type="button" key={name} aria-pressed={selected === i} onClick={() => { select(i); setOpen(null); }}>{name}</button>)}
      </div>}
      <div className={styles.chartHead}>
        <h3 className={styles.panelTitle}>{block.label}</h3>
        {rows.length ? <span className={styles.muted}>{block.refunds ? ctx.copy("Net", "净额", "差引") : ctx.copy("Total", "合计", "合計")} <strong className={styles.breakdownTotal}>{money(block.total)}</strong>
          {block.totalBefore !== undefined ? <> · {ctx.copy("before", "之前", "前回")} {money(block.totalBefore)} <Change now={block.total} before={block.totalBefore} money={money} /></> : null}</span> : null}
      </div>
      {block.refunds != null && block.gross != null && <p className={styles.muted}>
        {ctx.copy("Purchases", "消费", "購入")} {money(block.gross)} · {ctx.copy("Refunds", "退款", "返金")} {money(block.refunds)}
      </p>}
      {rows.length === 0 ? <p className={styles.empty}>{block.empty ?? ctx.copy("Nothing in this period yet.", "这段时间还没有记录。", "この期間の記録はまだありません。")}</p> : (
        <ul className={styles.breakdown}>
          {rows.map((r) => {
            const over = r.limit !== null && r.value > r.limit;
            const share = block.total > 0 ? Math.round((r.value / block.total) * 100) : 0;
            return (
              <li key={r.key} data-over={over || undefined}>
                {r.subs || r.entries ? (
                  <button type="button" className={`${styles.breakdownLabel} ${styles.breakdownToggle}`} aria-expanded={open === r.key} onClick={() => setOpen(open === r.key ? null : r.key)}>{r.color && <span className={styles.categoryMark} style={{ backgroundColor: r.color }} />}{r.label}</button>
                ) : <span className={styles.breakdownLabel}>{r.label}</span>}
                <span className={styles.breakdownTrack} aria-hidden="true">
                  <span className={styles.breakdownBar} style={{ backgroundColor: r.color, inlineSize: `${Math.abs(r.value / scale) * (mixed ? 50 : 100)}%`, insetInlineStart: mixed ? `${50 + Math.min(0, r.value / scale * 50)}%` : 0 }} />
                  {mixed && <span className={styles.breakdownLimit} style={{ insetInlineStart: "50%" }} />}
                  {r.limit !== null ? <span className={styles.breakdownLimit} style={{ insetInlineStart: `${(mixed ? 50 : 0) + (r.limit / scale) * (mixed ? 50 : 100)}%` }} /> : null}
                </span>
                <span className={styles.breakdownValue}>
                  {money(r.value)}
                  <small>{r.before !== undefined ? <Change now={r.value} before={r.before} money={money} />
                    : r.limit !== null
                    ? (over ? ctx.copy(`${money(r.value - r.limit)} over`, `超出 ${money(r.value - r.limit)}`, `${money(r.value - r.limit)} 超過`) : ctx.copy(`of ${money(r.limit)}`, `上限 ${money(r.limit)}`, `上限 ${money(r.limit)}`))
                    : mixed ? (r.value < 0 ? ctx.copy("Net refund", "净退款", "差引返金") : "") : `${share}%`}</small>
                </span>
                {open === r.key && (r.subs || r.entries) ? (
                  <ul className={styles.breakdownSubs}>
                    {r.subs?.map((t) => <li key={t.label || "-"}><span>{t.label || ctx.copy("No tag", "无标签", "タグなし")}</span><span>{money(t.value)}</span></li>)}
                    {r.entries?.length === 20 && <li>{ctx.copy("Showing the latest 20 entries", "显示最近 20 条", "最新の20件を表示")}</li>}
                    {r.entries?.map((t, i) => <li key={i}><span>{t.date} · {t.title}</span><span>{money(t.amount)}</span></li>)}
                  </ul>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
/** Card websites export CSV in UTF-8, or in Shift_JIS in Japan; try UTF-8 first. */
export function decodeStatementFile(bytes: ArrayBuffer) {
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { /* not UTF-8 */ }
  try { return new TextDecoder("shift_jis").decode(bytes); } catch { /* decoder missing */ }
  return new TextDecoder("utf-8").decode(bytes);
}
function ImportPanel({ block, ctx }: { block: Extract<ResolvedBlock, { type: "import" }>; ctx: Ctx }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const choose = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > 1_000_000) { setMessage(ctx.copy("That file is too big. Export a shorter period (up to a few months).", "文件太大，请导出较短的时间段（几个月以内）。", "ファイルが大きすぎます。短い期間（数か月まで）で書き出してください。")); return; }
    setBusy(true); setMessage(null);
    try {
      const result = await extensionsApi.importFile(ctx.manifest.id, file.name, decodeStatementFile(await file.arrayBuffer()));
      if (result.error === "ai_unavailable") setMessage(ctx.copy("Connect an AI provider in Settings to read files.", "请先在设置中连接 AI 服务，才能读取文件。", "ファイルを読むには、設定で AI プロバイダーを接続してください。"));
      else {
        const parts = [
          ctx.copy(`Added ${result.imported} from ${result.rows} rows.`, `从 ${result.rows} 行中添加了 ${result.imported} 笔。`, `${result.rows} 行から ${result.imported} 件を追加しました。`),
          result.skipped ? ctx.copy(`${result.skipped} were already here and were skipped.`, `${result.skipped} 笔已存在，已跳过。`, `${result.skipped} 件はすでにあったので省きました。`) : "",
          result.truncated ? ctx.copy("Only the first 2,000 rows were read.", "只读取了前 2000 行。", "最初の 2,000 行だけを読みました。") : "",
          result.error ? ctx.copy("Part of the file couldn't be read; import it again to retry.", "文件有一部分读取失败，再导入一次即可重试。", "一部を読めませんでした。もう一度取り込むと再試行します。") : "",
        ];
        setMessage(parts.filter(Boolean).join(" "));
      }
      ctx.reload();
    } catch { setMessage(ctx.copy("Couldn't read that file. Use a CSV export.", "无法读取这个文件，请使用 CSV 导出文件。", "このファイルを読めませんでした。CSV で書き出したファイルを使ってください。")); }
    setBusy(false);
  };
  return (
    <section className={styles.panel}>
      <h3 className={styles.panelTitle}>{block.label}</h3>
      <p className={styles.muted}>{ctx.copy(
        "Most card websites can download your recent charges as a CSV file (look for Download or Export on the statement page). Choose it here and each row becomes an expense. Importing the same file again adds nothing new, and charges already logged are skipped. The file is read by your AI provider, with long numbers cut to their last four digits.",
        "大多数信用卡网站都能把近期消费下载成 CSV 文件（在账单页面找“下载”或“导出”）。在这里选择它，每一行都会变成一条支出。再次导入同一个文件不会重复添加，已有的消费会被跳过。文件由你的 AI 服务读取，长数字只保留后四位。",
        "多くのカード会社のサイトでは、最近の利用を CSV ファイルでダウンロードできます（明細ページの「ダウンロード」や「CSV」を探してください）。ここで選ぶと各行が支出になります。同じファイルをもう一度取り込んでも重複せず、記録済みの利用は省かれます。ファイルは AI プロバイダーが読み、長い数字は下4桁に切り詰められます。")}</p>
      <label className={`om-button om-button-secondary ${styles.fileButton}`} aria-disabled={busy}>
        <input type="file" accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain" onChange={choose} disabled={busy} />
        {busy ? ctx.copy("Reading…", "读取中…", "読み取り中…") : ctx.copy("Choose a CSV file", "选择 CSV 文件", "CSV ファイルを選ぶ")}
      </label>
      {message ? <p className={styles.muted} role="status">{message}</p> : null}
    </section>
  );
}
/** Asks once for the password that opens one sender's PDF statements. */
function StatementPassword({ sender, count, ctx }: { sender: string; count: number; ctx: Ctx }) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!password) return;
    setBusy(true); setMessage(null);
    try {
      const result = await extensionsApi.mailRun(ctx.manifest.id, { action: "password", sender, password });
      setPassword("");
      if (result.unlocked) { ctx.reload(); return; }
      setMessage(result.error === "ai_unavailable"
        ? ctx.copy("Saved. Connect an AI provider in Settings to read the statements.", "已保存。请在设置中连接 AI 服务以读取账单。", "保存しました。明細を読むには設定で AI プロバイダーを接続してください。")
        : ctx.copy("That password didn't open the statement. Check it and try again.", "这个密码打不开账单，请检查后重试。", "このパスワードでは明細を開けませんでした。確認してもう一度お試しください。"));
    } catch { setMessage(ctx.copy("Couldn't save the password.", "无法保存密码。", "パスワードを保存できませんでした。")); }
    setBusy(false);
  };
  return (
    <form className={styles.callout} data-tone="warn" onSubmit={save}>
      <p>{ctx.copy(
        `${count} ${count === 1 ? "statement" : "statements"} from ${sender} ${count === 1 ? "is" : "are"} a locked PDF. Card companies often use your birth date or the last digits of your phone number; the email usually says which. Albarque keeps the password encrypted on this computer and uses it only to open these statements.`,
        `来自 ${sender} 的 ${count} 份账单是加密的 PDF。发卡机构常用你的生日或手机号后几位作为密码，邮件里通常会写明。Albarque 会把密码加密保存在这台电脑上，只用来打开这些账单。`,
        `${sender} からの明細 ${count} 件はパスワード付きの PDF です。カード会社は生年月日や電話番号の下桁を使うことが多く、メールに書かれています。Albarque はパスワードをこのコンピューターに暗号化して保存し、これらの明細を開くためだけに使います。`)}</p>
      <div className={styles.formActions}>
        <input type="password" autoComplete="off" className={styles.passwordInput} value={password} onChange={(e) => setPassword(e.target.value)} aria-label={ctx.copy("Statement password", "账单密码", "明細のパスワード")} placeholder={ctx.copy("Statement password", "账单密码", "明細のパスワード")} disabled={busy} />
        <button type="submit" className="om-button om-button-primary" disabled={busy || !password}>{ctx.copy("Unlock", "解锁", "開く")}</button>
      </div>
      {message ? <p role="status">{message}</p> : null}
    </form>
  );
}
function MailPanel({ block, ctx }: { block: Extract<ResolvedBlock, { type: "mail" }>; ctx: Ctx }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [days, setDays] = useState(30);
  const [estimate, setEstimate] = useState<{ messages: number; tokens: number } | null>(null);
  const [progress, setProgress] = useState<{ read: number; imported: number } | null>(null);
  const failure = (error?: "ai_unavailable" | "failed" | "scope_changed") => error === "ai_unavailable"
    ? ctx.copy("Connect an AI provider in Settings to read card emails.", "请先在设置中连接 AI 服务，才能读取刷卡邮件。", "カードのメールを読むには、設定で AI プロバイダーを接続してください。")
    : ctx.copy("Some emails couldn't be read. They'll be tried again on the next check.", "部分邮件读取失败，下次检查时会重试。", "一部のメールを読めませんでした。次回の確認で再試行します。");
  const check = async () => {
    setBusy(true); setMessage(null);
    try {
      const result = await extensionsApi.mailRun(ctx.manifest.id, { action: "check" });
      setMessage(result.error ? failure(result.error) : result.imported
        ? ctx.copy(`Added ${result.imported} from ${result.read} new emails.`, `从 ${result.read} 封新邮件中添加了 ${result.imported} 笔。`, `新着メール ${result.read} 通から ${result.imported} 件を追加しました。`)
        : ctx.copy("No new card emails.", "没有新的刷卡邮件。", "新しいカードのメールはありません。"));
      ctx.reload();
    } catch { setMessage(failure()); }
    setBusy(false);
  };
  const preview = async (value: number) => {
    setDays(value); setEstimate(null); setProgress(null);
    try { setEstimate((await extensionsApi.mailEstimate(ctx.manifest.id, value)).estimate); } catch { setEstimate(null); }
  };
  const backfill = async () => {
    setBusy(true); setMessage(null);
    let after: string | undefined, read = 0, imported = 0;
    try {
      for (let i = 0; i < 40; i++) {
        const result = await extensionsApi.mailRun(ctx.manifest.id, { action: "backfill", days, after });
        read += result.read; imported += result.imported;
        setProgress({ read, imported });
        if (result.error) { setMessage(failure(result.error)); break; }
        if (!result.next) { setMessage(ctx.copy(`Done: ${imported} expenses from ${read} emails.`, `完成：从 ${read} 封邮件中添加了 ${imported} 笔支出。`, `完了：${read} 通のメールから ${imported} 件の支出を追加しました。`)); break; }
        after = result.next;
      }
    } catch { setMessage(failure()); }
    setEstimate(null); setBusy(false); ctx.reload();
  };
  const last = block.lastCheckedAt ? new Intl.DateTimeFormat(ctx.locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(block.lastCheckedAt)) : null;
  return (
    <section className={styles.panel}>
      <div className={styles.chartHead}>
        <h3 className={styles.panelTitle}>{block.label}</h3>
        <button type="button" className="om-button om-button-secondary" onClick={check} disabled={busy || block.senders === 0}>{ctx.copy("Check now", "立即检查", "今すぐ確認")}</button>
      </div>
      <p className={styles.muted}>{block.senders === 0
        ? ctx.copy("Add a sender below and new emails from it become expenses within a few minutes.", "在下方添加发件人后，新邮件会在几分钟内变成支出记录。", "下で送信元を追加すると、新しいメールが数分で支出として記録されます。")
        : ctx.copy(
          `Watching ${block.senders} ${block.senders === 1 ? "sender" : "senders"}. ${block.imported} expenses added from email so far.${last ? ` Last checked ${last}.` : ""}`,
          `正在关注 ${block.senders} 个发件人，已从邮件添加 ${block.imported} 笔支出。${last ? `上次检查：${last}。` : ""}`,
          `${block.senders} 件の送信元を確認中です。これまでにメールから ${block.imported} 件の支出を追加しました。${last ? `最終確認：${last}。` : ""}`)}</p>
      {block.error ? <p className={styles.callout} data-tone="warn">{failure(block.error === "ai_unavailable" ? "ai_unavailable" : "failed")}</p> : null}
      {block.locked.map((l) => <StatementPassword key={l.sender} sender={l.sender} count={l.count} ctx={ctx} />)}
      {block.passwords.length ? (
        <p className={styles.muted}>
          {ctx.copy("Statement passwords saved for: ", "已保存账单密码：", "明細のパスワードを保存済み：")}
          {block.passwords.map((sender) => (
            <span key={sender} className={styles.savedPassword}>
              {sender}
              <button type="button" className="om-button om-button-quiet" disabled={busy} onClick={async () => {
                setBusy(true);
                try { await extensionsApi.mailRun(ctx.manifest.id, { action: "password", sender, password: "" }); } catch { /* shown on reload */ }
                setBusy(false); ctx.reload();
              }}>{ctx.copy("Forget", "删除", "削除")}</button>
            </span>
          ))}
        </p>
      ) : null}
      {block.senders > 0 ? (
        <div className={styles.backfill}>
          <span className={styles.muted}>{ctx.copy("Import older emails:", "导入更早的邮件：", "過去のメールを取り込む：")}</span>
          {[7, 30, 90].map((d) => (
            <button key={d} type="button" className={styles.quickItem} aria-pressed={estimate !== null && days === d} disabled={busy} onClick={() => preview(d)}>
              {ctx.copy(`Last ${d} days`, `近 ${d} 天`, `過去${d}日`)}
            </button>
          ))}
        </div>
      ) : null}
      {estimate ? (
        <div className={styles.confirm}>
          <p>{estimate.messages === 0
            ? ctx.copy("No emails from these senders in that period.", "这段时间内没有来自这些发件人的邮件。", "この期間にこれらの送信元からのメールはありません。")
            : ctx.copy(
              `${estimate.messages} emails. Reading them sends about ${formatNumber(estimate.tokens, ctx.locale, 0)} tokens to your AI provider, which may cost a little on a paid plan.`,
              `共 ${estimate.messages} 封邮件。读取它们大约会向你的 AI 服务发送 ${formatNumber(estimate.tokens, ctx.locale, 0)} 个 token，付费方案可能会产生少量费用。`,
              `${estimate.messages} 通のメールです。読み取ると約 ${formatNumber(estimate.tokens, ctx.locale, 0)} トークンが AI プロバイダーに送られ、有料プランでは少し費用がかかる場合があります。`)}</p>
          {estimate.messages > 0 ? (
            <div className={styles.formActions}>
              <button type="button" className="om-button om-button-primary" onClick={backfill} disabled={busy}>{ctx.copy("Import", "导入", "取り込む")}</button>
              <button type="button" className="om-button om-button-quiet" onClick={() => setEstimate(null)} disabled={busy}>{ctx.copy("Cancel", "取消", "キャンセル")}</button>
            </div>
          ) : null}
        </div>
      ) : null}
      {busy && progress ? <p className={styles.muted} role="status">{ctx.copy(`Read ${progress.read} emails, added ${progress.imported}…`, `已读取 ${progress.read} 封，添加 ${progress.imported} 笔…`, `${progress.read} 通を読み、${progress.imported} 件を追加…`)}</p> : null}
      {message ? <p className={styles.muted} role="status">{message}</p> : null}
    </section>
  );
}
