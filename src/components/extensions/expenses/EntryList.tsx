"use client";
import { useState } from "react";
import { useOptionalToast } from "@/components/primitives/Toast";
import { amountOf, filled, isOwed, kindOf, sumMoney, type EntryRow, type Shop } from "@/lib/extensions/expense-book";
import { needsConversion, transactionCurrency } from "@/lib/extensions/ledger";
import { announceExtensionsChanged } from "../extensions-client";
import { book, type Ctx } from "./client";
import { Dot, optionOf, type Choices } from "./EntryFields";
import { EntryEditor } from "./EntryEditor";
import { dayAndWeekday, fullDay, money } from "./format";
import styles from "./expenses.module.css";

/** Deletes at once and offers Undo, which puts the entry back exactly as it was. */
export function useDelete(ctx: Ctx) {
  const { toast } = useOptionalToast();
  const { copy } = ctx;
  const offer = (undo: string, body: string) => {
    const failed = () => toast({ tone: "error", body: copy("That couldn't be undone. Try again from this message.", "无法撤销，请在此消息中重试。", "元に戻せませんでした。このメッセージからもう一度お試しください。"),
      durationMs: 20_000, actions: [{ label: copy("Undo", "撤销", "元に戻す"), onClick: () => void restore() }] });
    const restore = () => book.restore(ctx, undo).then(announceExtensionsChanged, failed);
    toast({ body, durationMs: 10_000, actions: [{ label: copy("Undo", "撤销", "元に戻す"), onClick: () => void restore() }] });
  };
  const remove = async (row: EntryRow) => {
    const { undo } = await book.remove(ctx, [row.id]);
    announceExtensionsChanged();
    offer(undo, copy(`${row.data.merchant} deleted.`, `已删除 ${row.data.merchant}。`, `${row.data.merchant} を削除しました。`));
  };
  return { remove, offer };
}

/** The first `limit` rows and the rest of the last day among them, so every day shown has its whole total. */
export function wholeDays(rows: readonly EntryRow[], limit: number) {
  if (rows.length <= limit) return rows;
  const last = rows[limit - 1].data.date;
  const end = rows.findIndex((row, i) => i >= limit && row.data.date !== last);
  return end < 0 ? rows : rows.slice(0, end);
}

/** Entries by day, newest first. Each opens in place for reading and changing. */
export function EntryList({ rows, today, ctx, choices, shops, digits, limit = Infinity, years = false }: {
  rows: readonly EntryRow[]; today: string; ctx: Ctx; choices: Choices; shops: Shop[]; digits: number; limit?: number; years?: boolean;
}) {
  const { copy, locale } = ctx;
  const { home } = choices;
  const { remove } = useDelete(ctx);
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const shown = all ? rows : wholeDays(rows, limit);
  const days = new Map<string, EntryRow[]>();
  for (const row of shown) days.set(String(row.data.date), [...(days.get(String(row.data.date)) ?? []), row]);
  const names = shops.map(s => s.name);
  const close = (id: string) => {
    setOpen(null);
    // Focus goes back to the row the editor belonged to.
    requestAnimationFrame(() => document.getElementById(`entry-${id}`)?.focus());
  };
  return <>
    {[...days].map(([date, entries]) => {
      const spent = sumMoney(entries.filter(({ data }) => kindOf(data) === "spend" && !needsConversion(data, home)).map(({ data }) => amountOf(data)), digits);
      return <section key={date} className={styles.day}>
        <h3><span>{years ? fullDay(date, locale) : dayAndWeekday(date, locale)}{date > today ? <em>{copy("Planned", "计划中", "予定")}</em> : null}</span>{spent ? <span>{money(spent, home, locale)}</span> : null}</h3>
        <ul>{entries.map(row => <li key={row.id}>
          <Entry row={row} open={open === row.id} toggle={() => setOpen(open === row.id ? null : row.id)} ctx={ctx} choices={choices} />
          {open === row.id ? <EntryEditor row={row} ctx={ctx} choices={choices} shops={names} onClose={() => close(row.id)} onDelete={async entry => { await remove(entry); setOpen(null); }} /> : null}
        </li>)}</ul>
      </section>;
    })}
    {rows.length > shown.length ? <button type="button" className="om-button" onClick={() => setAll(true)}>
      {copy(rows.length - shown.length === 1 ? "Show 1 more entry" : `Show the other ${rows.length - shown.length} entries`, `显示其余 ${rows.length - shown.length} 条`, `残り ${rows.length - shown.length} 件を表示`)}
    </button> : null}
  </>;
}

function Entry({ row, open, toggle, ctx, choices }: { row: EntryRow; open: boolean; toggle: () => void; ctx: Ctx; choices: Choices }) {
  const { copy, locale } = ctx;
  const { data } = row;
  const { home } = choices;
  const kind = kindOf(data), amount = amountOf(data), foreign = needsConversion(data, home);
  const option = optionOf(data, choices);
  const unit = transactionCurrency(data) || home;
  const label = kind === "transfer" ? copy("Transfer", "转账", "振替") : kind === "income" ? option?.label ?? copy("Income", "收入", "収入")
    : filled(data.category) ? option?.label : copy("No category", "未分类", "カテゴリなし");
  const details = [data.item, data.tag, data.note].filter(filled);
  const marks = [
    amount < 0 && kind === "spend" && copy("Refund", "退款", "返金"),
    isOwed(data) && copy(`Paid ${money(Number(data.paid ?? 0), unit, locale)} for several people`, `共付 ${money(Number(data.paid ?? 0), unit, locale)}`, `合計 ${money(Number(data.paid ?? 0), unit, locale)} を立て替え`),
    foreign && copy("Not in totals yet", "尚未计入合计", "合計には未反映"),
  ].filter(Boolean);
  return <button type="button" id={`entry-${row.id}`} className={styles.entry} aria-expanded={open} onClick={toggle} onKeyDown={e => { if (open && e.key === "Escape") toggle(); }} data-kind={kind} data-foreign={foreign || undefined}>
    <Dot color={kind === "transfer" ? "var(--line-strong)" : option?.color ?? "var(--line-strong)"} />
    <span className={styles.entryName}><b>{String(data.merchant)}</b><small>{[...details, ...marks].join(" · ")}</small></span>
    <span className={styles.entryCategory}>{label}</span>
    <span className={styles.entryAmount}>{kind === "income" ? "+" : ""}{money(amount, unit, locale)}</span>
  </button>;
}
