"use client";
import { useEffect, useRef, useState } from "react";
import type { Shop } from "@/lib/extensions/expense-book";
import type { EntriesData } from "@/lib/server/extensions/expense-book";
import { onExtensionsChanged } from "../extensions-client";
import { book, useReveal, type Ctx } from "./client";
import type { Choices } from "./EntryFields";
import { EntryList } from "./EntryList";
import { money } from "./format";
import styles from "./expenses.module.css";

export type Query = { q?: string; from?: string; to?: string; group?: string; key?: string; kind?: string };
const NO_SHOPS: Shop[] = [];

/** The entries behind a search or a figure, whatever month they are in, with the sum of all of them. */
export function Found({ query, reveal, title, clear, clearLabel, today, ctx, choices, shops = NO_SHOPS, years = false }: {
  query: Query; /** Set while a figure is chosen, to bring what it is made of into view. */ reveal?: string; title: string; clear: () => void; clearLabel: string; today: string; ctx: Ctx; choices: Choices; shops?: Shop[]; years?: boolean;
}) {
  const { copy, locale } = ctx;
  const [found, setFound] = useState<{ key: string; data: EntriesData } | null>(null);
  const [failed, setFailed] = useState(false);
  const [again, setAgain] = useState(0);
  const key = JSON.stringify(query);
  const panel = useReveal(reveal);
  const current = useRef(ctx);
  const loaded = useRef(0), latest = useRef(found);
  useEffect(() => { current.current = ctx; latest.current = found; });
  useEffect(() => {
    const stop = new AbortController();
    const load = async (pages: number) => {
      setFailed(false);
      try {
        const query = JSON.parse(key) as Query;
        let data = await book.find(current.current, query, stop.signal);
        // A refresh keeps as many entries on screen as there were.
        while (data.rows.length < pages && data.rows.length < data.count) {
          const more = await book.find(current.current, { ...query, offset: String(data.rows.length) }, stop.signal);
          if (!more.rows.length) break;
          data = { ...data, rows: [...data.rows, ...more.rows] };
        }
        if (stop.signal.aborted) return;
        loaded.current = data.rows.length;
        setFound({ key, data }); setFailed(false);
      } catch (error) {
        if (stop.signal.aborted) return;
        if ((error as { status?: number }).status === 423) current.current.reload(); else setFailed(true);
      }
    };
    // Typing a word asks once, after a short pause.
    const timer = window.setTimeout(() => void load(0), 180);
    const off = onExtensionsChanged(() => void load(loaded.current));
    return () => { stop.abort(); window.clearTimeout(timer); off(); };
  }, [key, again]);
  const more = async () => {
    if (!found) return;
    try {
      const next = await book.find(ctx, { ...query, offset: String(found.data.rows.length) });
      // Another search may have been answered meanwhile. These rows aren't part of it.
      if (latest.current !== found) return;
      loaded.current = found.data.rows.length + next.rows.length;
      setFound({ key: found.key, data: { ...found.data, rows: [...found.data.rows, ...next.rows] } }); setFailed(false);
    } catch { if (latest.current === found) setFailed(true); }
  };
  const data = found?.data, fresh = found?.key === key;
  return <section ref={panel} className={styles.panel} aria-busy={!fresh && !failed}>
    <header><h2>{title}</h2><button type="button" className={styles.link} onClick={clear}>{clearLabel}</button></header>
    <p className={styles.sumLine} role="status">{!data || !fresh ? failed ? "" : copy("Looking…", "查找中…", "検索中…") : data.count === 0 ? copy("No entries found.", "没有找到记录。", "記録が見つかりません。")
      : [copy(data.count === 1 ? "1 entry" : `${data.count} entries`, `${data.count} 条记录`, `${data.count} 件`), data.spent ? copy(`${money(data.spent, data.home, locale)} spent`, `支出 ${money(data.spent, data.home, locale)}`, `支出 ${money(data.spent, data.home, locale)}`) : null,
        data.income ? copy(`${money(data.income, data.home, locale)} income`, `收入 ${money(data.income, data.home, locale)}`, `収入 ${money(data.income, data.home, locale)}`) : null,
        data.unconverted ? copy(`${data.unconverted} not converted yet`, `${data.unconverted} 条尚未换算`, `未換算 ${data.unconverted} 件`) : null].filter(Boolean).join(" · ")}</p>
    {failed ? <p role="alert" className={styles.problem}>{copy("The entries couldn't be loaded.", "无法加载记录。", "記録を読み込めませんでした。")} <button type="button" className={styles.link} onClick={() => setAgain(n => n + 1)}>{copy("Try again", "重试", "再試行")}</button></p> : null}
    {data?.rows.length && (fresh || !failed) ? <EntryList rows={data.rows} today={today} ctx={ctx} choices={choices} shops={shops} digits={data.digits} years={years} /> : null}
    {data && fresh && data.rows.length < data.count ? <button type="button" className="om-button om-button-secondary" onClick={() => void more()}>
      {copy(`Show more (${data.rows.length} of ${data.count} shown)`, `显示更多（已显示 ${data.rows.length}/${data.count}）`, `さらに表示（${data.count}件中${data.rows.length}件）`)}</button> : null}
  </section>;
}
