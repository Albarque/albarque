"use client";
import { useEffect, useRef, useState } from "react";
import { roundMoney, sumMoney } from "@/lib/extensions/expense-book";
import { monthEnd, monthStart } from "@/lib/extensions/records";
import type { YearData } from "@/lib/server/extensions/expense-book";
import { useScreen, type Ctx } from "./client";
import { Found, type Query } from "./Found";
import { money, monthName, monthShort, sentence, shortDay } from "./format";
import { Stale, Stepper } from "./MonthScreen";
import { Bars, partLabel } from "./Where";
import styles from "./expenses.module.css";

type Pick = { group: "category" | "shop"; key: string; label: string };
const thatYear = (data: YearData) => data.year === data.today.slice(0, 4) ? undefined : `${data.year}-01-01`;

export function YearScreen({ initial, ctx }: { initial: YearData; ctx: Ctx }) {
  const { copy, locale } = ctx;
  const { data, loading, failed, load } = useScreen<YearData>(ctx, initial, thatYear);
  const [month, setMonth] = useState<string | null>(null);
  const [pick, setPick] = useState<Pick | null>(null);
  const [all, setAll] = useState(false);
  const { home, digits, today, year, months, categories, before } = data;
  const thisYear = today.slice(0, 4);
  const show = (value: number) => money(value, home, locale);
  const asked = useRef(year);
  useEffect(() => { if (!loading) asked.current = year; }, [loading, year]);
  const step = (by: number) => { const to = Number(asked.current) + by; if (to >= Number(data.first) && to <= Number(data.last)) go(to); };
  const go = (to: number) => { asked.current = String(to); setMonth(null); setPick(null); setAll(false); void load(String(to) === thisYear ? null : `${to}-01-01`); };

  const category = pick?.group === "category" ? pick : null;
  const values = months.map((m, i) => category ? data.byCategory[category.key]?.[i] ?? 0 : m.spent);
  const scale = Math.max(1e-9, ...values);
  const index = month ? months.findIndex(m => m.month === month) : -1;
  const label = (key: string) => partLabel("category", { key, name: key }, categories, copy);
  const empty = !months.some(m => m.entries);
  const parts = Object.entries(data.byCategory).map(([key, totals]) => ({ key, label: label(key), color: categories.find(o => o.key === key)?.color,
    total: index < 0 ? sumMoney(totals, digits) : totals[index], before: index < 0 ? before?.categories[key] : undefined }))
    .filter(p => p.total !== 0).sort((a, b) => b.total - a.total);
  const shown = all || parts.length <= 11 ? parts : parts.slice(0, 10);
  // Months that are over and had entries. A month still running would pull the average down.
  const whole = months.filter(m => m.entries && m.month < monthStart(today));
  const average = whole.length ? roundMoney(sumMoney(whole.map(m => m.spent), digits) / whole.length, digits) : null;
  const difference = before ? roundMoney(data.spent - before.spent, digits) : 0;
  const choices = { categories, incomes: data.incomes, cards: data.cards, tags: data.tags, home };
  const query: Query | null = !month && !pick ? null : {
    from: month ?? `${year}-01-01`, to: month ? monthEnd(month) : year === thisYear ? today : `${year}-12-31`, ...(pick ? { group: pick.group, key: pick.key } : {}),
  };
  const title = [month ? sentence(monthName(month, locale)) : pick ? year : "", pick?.label].filter(Boolean).join(" · ");
  return <div className={styles.screen}>
    <div className={styles.toolbar}>
      <Stepper label={year} busy={loading} previous={year > data.first} next={year < data.last} names={[copy("Previous year", "上一年", "前の年"), copy("Next year", "下一年", "次の年")]}
        onPrevious={() => step(-1)} onNext={() => step(1)} back={year === thisYear ? undefined : { label: copy("Back to this year", "回到今年", "今年に戻る"), onClick: () => go(Number(thisYear)) }} />
    </div>
    {failed ? <Stale copy={copy} retry={() => void load()} /> : null}
    <section className={styles.panel} data-tour="expense-year">
      <header><h2>{copy("Spent", "已支出", "支出")}</h2>{data.unconverted ? <span>{copy(`${data.unconverted} not converted, not counted`, `${data.unconverted} 条未换算，未计入`, `未換算の ${data.unconverted} 件は含みません`)}</span> : null}</header>
      <p className={styles.hero}>{show(data.spent)}</p>
      <dl className={styles.facts} data-row="true">
        {before ? <div><dt>{year === thisYear ? copy(`Compared with ${Number(year) - 1} up to ${shortDay(before.to, locale)}`, `与 ${Number(year) - 1} 年截至 ${shortDay(before.to, locale)} 相比`, `${Number(year) - 1}年の${shortDay(before.to, locale)}までと比べて`) : copy(`Compared with ${Number(year) - 1}`, `与 ${Number(year) - 1} 年相比`, `${Number(year) - 1}年と比べて`)}</dt>
          <dd>{difference === 0 ? copy("The same", "相同", "同じ") : difference > 0 ? copy(`${show(difference)} more`, `多 ${show(difference)}`, `${show(difference)} 多い`) : copy(`${show(-difference)} less`, `少 ${show(-difference)}`, `${show(-difference)} 少ない`)}</dd></div> : null}
        {average !== null ? <div><dt>{copy("Average full month", "整月平均", "1か月の平均")}</dt><dd>{show(average)}</dd></div> : null}
        {data.income ? <><div><dt>{copy("Income", "收入", "収入")}</dt><dd>{show(data.income)}</dd></div>
          <div><dt>{copy("Income minus spending", "收入减支出", "収入 − 支出")}</dt><dd>{show(roundMoney(data.income - data.spent, digits))}</dd></div></> : null}
      </dl>
      {empty ? <p className={styles.none}>{copy(`Nothing recorded in ${year}. Each month appears here once it has an entry.`, `${year} 年还没有记录。有记录的月份会显示在这里。`, `${year}年の記録はありません。記録のある月がここに表示されます。`)}</p> : null}
    </section>
    {empty ? null : <><section className={styles.panel}>
      <header><h2>{category ? copy(`${category.label} by month`, `${category.label}（按月）`, `${category.label}（月別）`) : copy("Month by month", "逐月支出", "月ごとの支出")}</h2>
        <span>{copy("Choose a month to see what it is made of", "选择月份查看明细", "月を選ぶと内訳を表示します")}</span></header>
      <ol className={styles.months}>{months.map((m, i) => <li key={m.month}>
        <button type="button" aria-pressed={month === m.month} disabled={!m.entries} onClick={() => { setMonth(month === m.month ? null : m.month); setAll(false); }}
          aria-label={`${sentence(monthName(m.month, locale))}: ${show(values[i])}`} title={`${sentence(monthName(m.month, locale))}: ${show(values[i])}`}>
          <span className={styles.monthName}>{monthShort(m.month, locale)}</span>
          <span className={styles.monthTrack} aria-hidden="true"><i style={{ "--share": `${Math.max(0, values[i] / scale) * 100}%` } as React.CSSProperties} /></span>
          <span className={styles.monthSum}>{m.entries ? show(values[i]) : ""}</span>
        </button></li>)}</ol>
    </section>
    <div className={styles.columns} data-loading={loading || undefined}>
      <div className={styles.column}><section className={styles.panel}>
        <header><h2>{month ? copy(`Categories in ${sentence(monthName(month, locale))}`, `${monthName(month, locale)}的类别`, `${monthName(month, locale)}のカテゴリ`) : copy("Categories", "类别", "カテゴリ")}</h2></header>
        {parts.length ? <Bars rows={shown} total={parts.reduce((sum, p) => sum + Math.max(0, p.total), 0)} home={home} locale={locale} copy={copy} chosen={category?.key ?? null}
          choose={row => setPick(row && { group: "category", key: row.key, label: row.label })} /> : <p className={styles.none}>{copy("Nothing spent yet.", "还没有支出。", "まだ支出がありません。")}</p>}
        {shown.length < parts.length ? <button type="button" className={styles.link} onClick={() => setAll(true)}>{copy(`Show ${parts.length - shown.length} more`, `再显示 ${parts.length - shown.length} 项`, `ほか ${parts.length - shown.length} 件を表示`)}</button> : null}
      </section></div>
      <div className={styles.column}>
        {query ? <Found query={query} reveal={JSON.stringify(query)} title={title} clear={() => { setMonth(null); setPick(null); }} clearLabel={copy("Close", "关闭", "閉じる")} today={today} ctx={ctx} choices={choices} shops={data.known} years={!month} /> : null}
        {!month && data.shops.length ? <section className={styles.panel}>
          <header><h2>{copy("Where you spent most", "支出最多的商家", "支出の多い店")}</h2></header>
          <Bars rows={data.shops.map(s => ({ key: s.key, label: s.name, total: s.total }))} total={data.spent} home={home} locale={locale} copy={copy} chosen={pick?.group === "shop" ? pick.key : null}
            choose={row => setPick(row && { group: "shop", key: row.key, label: row.label })} /></section> : null}
      </div>
    </div></>}
  </div>;
}
