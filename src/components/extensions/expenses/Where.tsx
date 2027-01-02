"use client";
import { useState } from "react";
import { breakdown, NO_CARD, type EntryRow, type Group, type Option } from "@/lib/extensions/expense-book";
import type { Ctx } from "./client";
import { Dot } from "./EntryFields";
import { money } from "./format";
import styles from "./expenses.module.css";

export type Part = { group: Group; key: string; label: string };
const SHOWN = 8;

export function partLabel(group: Group, part: { key: string; name: string }, categories: Option[], copy: Ctx["copy"]) {
  if (group === "category") {
    const label = categories.find(o => o.key === part.key)?.label ?? part.key;
    // Entries without a category are counted here, so the line says so.
    return part.key === "other" ? copy(`${label} or no category`, `${label}或未分类`, `${label}・カテゴリなし`) : label;
  }
  return group === "card" && part.key === NO_CARD ? copy("No card noted", "未注明支付方式", "支払い方法の記載なし") : part.name;
}

/** Spending split up three ways. Each line opens the entries it is made of. */
export function Where({ rows, home, today, categories, limits = {}, before, comparedWith, chosen, choose, ctx }: {
  rows: EntryRow[]; home: string | null; today: string; categories: Option[]; limits?: Record<string, number>; before?: Record<string, number>; comparedWith?: string;
  chosen: Part | null; choose: (part: Part | null) => void; ctx: Ctx;
}) {
  const { copy, locale } = ctx;
  const [group, setGroup] = useState<Group>("category");
  const [all, setAll] = useState(false);
  const known = new Set(categories.map(o => o.key));
  const parts = breakdown(rows, group, home, today, known);
  const total = parts.reduce((sum, p) => sum + Math.max(0, p.total), 0);
  const shown = all || parts.length <= SHOWN + 1 ? parts : parts.slice(0, SHOWN);
  const names: Record<Group, string> = { category: copy("Category", "类别", "カテゴリ"), shop: copy("Shop", "商家", "店舗"), card: copy("Card", "支付方式", "支払い方法") };
  return <section className={styles.panel} data-tour="expense-where">
    <header><h2>{copy("Where it went", "钱花在哪里", "お金の行き先")}</h2>
      <div className={styles.segments} role="group" aria-label={copy("Group by", "分组方式", "まとめ方")}>{(Object.keys(names) as Group[]).map(g =>
        <button key={g} type="button" aria-pressed={group === g} onClick={() => { setGroup(g); setAll(false); choose(null); }}>{names[g]}</button>)}</div></header>
    {parts.length ? <Bars total={total} home={home} locale={locale} copy={copy} chosen={chosen?.group === group ? chosen.key : null}
      rows={shown.map(part => {
        const label = partLabel(group, part, categories, copy);
        return { ...part, label, color: group === "category" ? categories.find(o => o.key === part.key)?.color : undefined,
          limit: group === "category" ? limits[part.key] : undefined, before: group === "category" ? before?.[part.key] : undefined };
      })} choose={row => choose(row && { group, key: row.key, label: row.label })} />
      : <p className={styles.none}>{copy("Nothing spent yet.", "还没有支出。", "まだ支出がありません。")}</p>}
    {parts.length && before && comparedWith && group === "category" ? <p className={styles.hint}>{comparedWith}</p> : null}
    {shown.length < parts.length ? <button type="button" className={styles.link} onClick={() => setAll(true)}>{copy(`Show ${parts.length - shown.length} more`, `再显示 ${parts.length - shown.length} 项`, `ほか ${parts.length - shown.length} 件を表示`)}</button> : null}
  </section>;
}

export type Bar = { key: string; label: string; total: number; count?: number; color?: string; limit?: number; before?: number };
export function Bars({ rows, total, home, locale, copy, chosen, choose }: {
  rows: Bar[]; total: number; home: string | null; locale: string; copy: Ctx["copy"]; chosen: string | null; choose: (row: Bar | null) => void;
}) {
  const scale = Math.max(1e-9, ...rows.map(r => Math.max(r.total, r.limit ?? 0)));
  return <ul className={styles.bars}>{rows.map(row => {
    const over = row.limit !== undefined && row.total > row.limit;
    const share = total > 0 && row.total > 0 ? row.total / total : 0;
    const change = row.before === undefined ? 0 : row.total - row.before;
    return <li key={row.key}><button type="button" aria-pressed={chosen === row.key} data-over={over || undefined} onClick={() => choose(chosen === row.key ? null : row)}>
      <span className={styles.barName}>{row.color ? <Dot color={row.color} /> : null}<span>{row.label}</span></span>
      <small className={styles.barNote}>{[
        share ? new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 }).format(share) : null,
        row.limit ? copy(`limit ${money(row.limit, home, locale)}`, `上限 ${money(row.limit, home, locale)}`, `上限 ${money(row.limit, home, locale)}`) : null,
        row.before !== undefined && change ? `${change > 0 ? "↑" : "↓"} ${money(Math.abs(change), home, locale)}` : null,
      ].filter(Boolean).join(" · ")}</small>
      <span className={styles.barSum}>{money(row.total, home, locale)}</span>
      <span className={styles.barTrack} aria-hidden="true"><i style={{ inlineSize: `${Math.max(0, row.total / scale) * 100}%` }} />{row.limit ? <b style={{ insetInlineStart: `${(row.limit / scale) * 100}%` }} /> : null}</span>
    </button></li>;
  })}</ul>;
}
