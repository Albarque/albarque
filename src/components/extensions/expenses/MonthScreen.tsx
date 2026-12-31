"use client";
import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Search, X } from "lucide-react";
import { groupKey, kindOf, summarise, type EntryKind } from "@/lib/extensions/expense-book";
import { monthEnd, monthStart } from "@/lib/extensions/records";
import type { MonthData } from "@/lib/server/extensions/expense-book";
import { ExtensionAgent } from "../ExtensionAgent";
import { useReveal, useScreen, type Ctx } from "./client";
import { Coming } from "./Coming";
import { EntryList } from "./EntryList";
import { Found } from "./Found";
import { money, monthName, monthOnly, sentence } from "./format";
import { QuickAdd } from "./QuickAdd";
import { Status } from "./Status";
import { Unconverted } from "./Unconverted";
import { Where, type Part } from "./Where";
import styles from "./expenses.module.css";

export function Stepper({ label, previous, next, back, onPrevious, onNext, busy, names }: {
  label: string; previous: boolean; next: boolean; back?: { label: string; onClick: () => void }; onPrevious: () => void; onNext: () => void; busy: boolean; names: [string, string];
}) {
  return <div className={styles.stepper}>
    <button type="button" aria-label={names[0]} disabled={!previous} onClick={onPrevious}><ChevronLeft size={18} aria-hidden="true" /></button>
    <h2 aria-live="polite" aria-busy={busy}>{label}</h2>
    <button type="button" aria-label={names[1]} disabled={!next} onClick={onNext}><ChevronRight size={18} aria-hidden="true" /></button>
    {back ? <button type="button" className={styles.link} onClick={back.onClick}>{back.label}</button> : null}
  </div>;
}

export function Stale({ copy, retry }: { copy: Ctx["copy"]; retry: () => void }) {
  return <p role="alert" className={styles.stale}>{copy("This couldn't be refreshed, so it may be out of date.", "无法刷新，显示的内容可能不是最新的。", "更新できませんでした。表示が古い可能性があります。")} <button type="button" className={styles.link} onClick={retry}>{copy("Try again", "重试", "再試行")}</button></p>;
}

const sameMonth = (data: MonthData) => data.month === monthStart(data.today) ? undefined : data.month;

export function MonthScreen({ initial, ctx }: { initial: MonthData; ctx: Ctx }) {
  const { copy, locale } = ctx;
  const { data, loading, failed, load } = useScreen<MonthData>(ctx, initial, sameMonth);
  const [search, setSearch] = useState("");
  const [part, setPart] = useState<Part | null>(null);
  const [kind, setKind] = useState<EntryKind | "">("");
  const { month, today, home, digits, categories, incomes, cards, tags, shops } = data;
  const current = monthStart(today);
  const asked = useRef(month);
  useEffect(() => { if (!loading) asked.current = month; }, [loading, month]);
  const go = (to: string) => { asked.current = to; setPart(null); setKind(""); void load(to === current ? null : to); };
  // One month past the last entry, so bills due next month can be looked up.
  const latest = [data.last, monthStart(current, 1)].sort()[1];
  /** Steps from the month last asked for, so pressing an arrow three times goes three months. */
  const step = (by: number) => { const to = monthStart(asked.current, by); if (to >= data.first && to <= latest) go(to); };
  const entries = useReveal(part ? `${part.group}:${part.key}` : undefined);
  const choices = { categories, incomes, cards, tags, home };
  const known = new Set(categories.map(o => o.key));
  const rows = data.rows.filter(({ data: entry }) => (!kind || kindOf(entry) === kind) && (!part || (kindOf(entry) === "spend" && groupKey(entry, part.group, known) === part.key)));
  const shown = summarise(rows, home, today, month, monthEnd(month));
  const kinds = new Set(data.rows.map(r => kindOf(r.data)));
  const empty = !data.rows.length;
  const compared = ({ before, month }: MonthData) => {
    const name = sentence(monthOnly(before!.from, locale));
    return month === current ? copy(`Arrows compare with ${name} by this day.`, `箭头表示与${name}同期相比的变化。`, `矢印は${name}の同じ日までと比べた増減です。`) : copy(`Arrows compare with ${name}.`, `箭头表示与${name}相比的变化。`, `矢印は${name}と比べた増減です。`);
  };
  return <div className={styles.screen}>
    <div className={styles.toolbar}>
      <Stepper label={sentence(monthName(month, locale))} busy={loading} previous={month > data.first} next={month < latest}
        names={[copy("Previous month", "上个月", "前の月"), copy("Next month", "下个月", "次の月")]}
        onPrevious={() => step(-1)} onNext={() => step(1)}
        back={month === current ? undefined : { label: copy("Back to this month", "回到本月", "今月に戻る"), onClick: () => go(current) }} />
      <label className={styles.search}><Search size={15} aria-hidden="true" />
        <input type="search" value={search} placeholder={copy("Search every entry", "搜索所有记录", "すべての記録を検索")} aria-label={copy("Search every entry", "搜索所有记录", "すべての記録を検索")}
          onChange={e => setSearch(e.target.value)} onKeyDown={e => { if (e.key === "Escape") setSearch(""); }} />
        {search ? <button type="button" aria-label={copy("Clear search", "清除搜索", "検索をクリア")} onClick={() => setSearch("")}><X size={14} aria-hidden="true" /></button> : null}</label>
    </div>
    {failed ? <Stale copy={copy} retry={() => void load()} /> : null}
    <ExtensionAgent manifest={ctx.manifest} locale={locale} copy={copy} reload={ctx.reload}><QuickAdd ctx={ctx} choices={choices} shops={shops} today={today} month={month} /></ExtensionAgent>
    {search.trim() ? <Found query={{ q: search.trim() }} title={copy("Search results", "搜索结果", "検索結果")} clear={() => setSearch("")} clearLabel={copy("Close search", "关闭搜索", "検索を閉じる")} today={today} ctx={ctx} choices={choices} shops={shops} years />
      : <>
        {home && data.unconverted.length ? <Unconverted rows={data.unconverted} home={home} ctx={ctx} /> : null}
        <div className={styles.columns} data-loading={loading || undefined}>
          <div className={styles.column}>
            <Status data={data} ctx={ctx} />
            <Where rows={data.rows} home={home} today={today} categories={categories} limits={data.limits} before={data.before?.categories} comparedWith={data.before ? compared(data) : undefined} chosen={part} choose={next => { setPart(next); setKind(""); }} ctx={ctx} />
          </div>
          <div className={styles.column}>
            <Coming data={data} ctx={ctx} />
            <section ref={entries} className={styles.panel} data-tour="expense-entries">
              <header><h2>{part ? part.label : copy("Entries", "记录", "記録")}</h2>
                {part ? <button type="button" className={styles.link} onClick={() => setPart(null)}>{copy("Show all entries", "显示全部记录", "すべての記録を表示")}</button>
                  : kinds.size > 1 ? <select aria-label={copy("Show", "显示", "表示")} value={kind} onChange={e => setKind(e.target.value as EntryKind | "")}>
                    <option value="">{copy("Everything", "全部", "すべて")}</option>
                    {kinds.has("spend") || kind === "spend" ? <option value="spend">{copy("Spending", "支出", "支出")}</option> : null}
                    {kinds.has("income") || kind === "income" ? <option value="income">{copy("Income", "收入", "収入")}</option> : null}
                    {kinds.has("transfer") || kind === "transfer" ? <option value="transfer">{copy("Transfers", "转账", "振替")}</option> : null}
                  </select> : null}</header>
              {rows.length ? <p className={styles.sumLine} role="status">{[
                copy(rows.length === 1 ? "1 entry" : `${rows.length} entries`, `${rows.length} 条记录`, `${rows.length} 件`),
                shown.spent && kind !== "income" && kind !== "transfer" ? copy(`${money(shown.spent, home, locale)} spent`, `支出 ${money(shown.spent, home, locale)}`, `支出 ${money(shown.spent, home, locale)}`) : null,
                shown.income ? copy(`${money(shown.income, home, locale)} income`, `收入 ${money(shown.income, home, locale)}`, `収入 ${money(shown.income, home, locale)}`) : null,
              ].filter(Boolean).join(" · ")}</p>
                : <p className={styles.none}>{empty ? copy("No entries this month. Type an amount and a shop above, or bring in a statement from the Import tab.", "本月还没有记录。在上方输入金额和商家，或在「导入」中导入账单。", "今月の記録はありません。上の欄に金額と店名を入力するか、「取り込み」から明細を読み込んでください。") : copy("No entries here.", "没有相应的记录。", "該当する記録はありません。")}</p>}
              {rows.length ? <EntryList key={`${month}:${kind}:${part?.group}:${part?.key}`} rows={rows} today={today} ctx={ctx} choices={choices} shops={shops} digits={digits} limit={part || kind ? undefined : 30} /> : null}
            </section>
          </div>
        </div>
      </>}
  </div>;
}
