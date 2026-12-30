"use client";
import { useId, useRef, useState, type FormEvent } from "react";
import { settledDate, type BillDates, type BillOverview, type BillRow } from "@/lib/extensions/bills";
import { digitsOf, parseAmount } from "@/lib/extensions/expense-book";
import { matchText } from "@/lib/extensions/records";
import { extensionsApi } from "../extensions-client";
import { book, newKey, type Ctx } from "./client";
import { useSaved } from "./Coming";
import type { DraftProblem } from "./draft";
import { NumberProblem } from "./EntryFields";
import { fullDay, money } from "./format";
import styles from "./expenses.module.css";

/** Records a payment of this bill as a purchase, so the bill and the totals stay in step. `waiting` is the date it would settle: one that has passed, or the next. */
export function BillPayment({ bill, dates, waiting, today, home, ctx }: { bill: BillRow; dates: BillDates | undefined; waiting: string | null; today: string; home: string | null; ctx: Ctx }) {
  const { copy, locale } = ctx;
  const id = useId();
  const saved = useSaved(ctx);
  // Sent again after a lost reply, the same payment is saved once. Another day is another payment.
  const key = useRef(""), sentFor = useRef("");
  const currency = typeof bill.data.currency === "string" && bill.data.currency ? bill.data.currency : home;
  const foreign = currency !== home;
  const [text, setText] = useState(typeof bill.data.amount === "number" && !foreign ? String(bill.data.amount) : "");
  const [day, setDay] = useState(waiting && waiting < today ? waiting : today);
  const [problem, setProblem] = useState<DraftProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const digits = digitsOf(home);
  const counts = day ? settledDate(bill.data, day, dates) : null;
  const settled = counts !== null && dates?.paid.includes(counts);
  const left = waiting && waiting !== counts ? copy(` The payment due ${fullDay(waiting, locale)} stays open.`, `${fullDay(waiting, locale)} 到期的付款仍未处理。`, `${fullDay(waiting, locale)}が期日の分は未払いのままです。`) : "";
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const typed = parseAmount(text, digits, home);
    if (!typed.ok) { setProblem({ field: "amount", ...typed }); return; }
    if (typed.value <= 0) { setProblem({ field: "amount", problem: "zero" }); return; }
    if (!day) { setProblem({ field: "date", problem: "missing" }); return; }
    setBusy(true); setProblem(null);
    if (sentFor.current !== day) key.current = "";
    key.current ||= newKey();
    sentFor.current = day;
    const service = String(bill.data.service);
    if (await saved(async () => {
      const { entry } = await book.add(ctx, key.current, { date: day, amount: typed.value, merchant: service, bill_id: bill.id, ...(counts ? { bill_due: counts } : {}) });
      return () => book.remove(ctx, [entry.id]);
    }, copy(`${service}, ${money(typed.value, home, locale)}, recorded as paid.`, `已记录支付：${service} ${money(typed.value, home, locale)}。`, `${service}（${money(typed.value, home, locale)}）を支払い済みとして記録しました。`))) key.current = "";
    setBusy(false);
  };
  return <form className={`${styles.screen} ${styles.payment}`} onSubmit={submit}>
    <div className={styles.field}><label htmlFor={`${id}-amount`}>{foreign ? copy(`What it cost in ${home}`, `折合 ${home} 金额`, `${home} での金額`) : copy("Amount paid", "实付金额", "支払った金額")}</label>
      <span className={styles.amountInput}><input id={`${id}-amount`} inputMode="decimal" autoComplete="off" value={text} aria-invalid={problem?.field === "amount" || undefined} onChange={e => { setText(e.target.value); setProblem(null); }} /><span aria-hidden="true">{home}</span></span></div>
    <div className={styles.field}><label htmlFor={`${id}-day`}>{copy("Paid on", "付款日期", "支払日")}</label><input id={`${id}-day`} type="date" max={today} value={day} aria-describedby={`${id}-counts`} onChange={e => setDay(e.target.value)} /></div>
    <button type="submit" className="om-button om-button-primary" disabled={busy} onClick={e => { if (e.detail > 1) e.preventDefault(); }}>{copy("Record payment", "记录付款", "支払いを記録")}</button>
    <p id={`${id}-counts`} className={styles.hint} aria-live="polite">{!day ? "" : `${counts === null ? copy("This day is too early to count for a scheduled payment.", "这一天太早，不会计入任何一期付款。", "この日付は早すぎるため、予定の支払いには数えられません。")
      : settled ? copy(`Counts for the payment due ${fullDay(counts, locale)}, which is already paid.`, `计入 ${fullDay(counts, locale)} 到期的付款，但该期已付。`, `${fullDay(counts, locale)}が期日の分に数えられますが、すでに支払い済みです。`)
      : copy(`Counts for the payment due ${fullDay(counts, locale)}.`, `计入 ${fullDay(counts, locale)} 到期的付款。`, `${fullDay(counts, locale)}が期日の分に数えられます。`)}${left}`}</p>
    {problem ? <NumberProblem problem={problem} unit={{ currency: home, digits }} copy={copy} locale={locale} choose={next => { setText(next); setProblem(null); document.getElementById(`${id}-amount`)?.focus(); }} /> : null}
  </form>;
}

const LISTED = 8;
/** Finds a payment that was already recorded. Likely ones come first and typing narrows the rest. */
export function LinkPayment({ bill, dates, charges, home, ctx }: { bill: BillRow; dates: BillDates | undefined; charges: BillOverview["charges"]; home: string | null; ctx: Ctx }) {
  const { copy, locale } = ctx;
  const id = useId();
  const saved = useSaved(ctx);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const names = [matchText(bill.data.service), matchText(bill.data.biller)].filter(n => n.length > 2);
  const free = charges.filter(c => !c.billId);
  const likely = (c: (typeof charges)[number]) => names.some(n => matchText(c.title).includes(n) || n.includes(matchText(c.title) || "\0")) || c.amount === bill.data.amount;
  const query = matchText(text);
  const found = query ? free.filter(c => matchText(`${c.title} ${c.date} ${c.amount}`).includes(query)) : [...free.filter(likely), ...free.filter(c => !likely(c))];
  const link = async (charge: (typeof charges)[number]) => {
    if (busy) return;
    const due = settledDate(bill.data, charge.date, dates);
    setBusy(true);
    await saved(async () => {
      await extensionsApi.updateRecord(ctx.manifest.id, "expenses", charge.id, { bill_id: bill.id, ...(due ? { bill_due: due } : {}) });
      return () => extensionsApi.updateRecord(ctx.manifest.id, "expenses", charge.id, { bill_id: null, bill_due: null });
    }, due ? copy(`${charge.title} linked to ${bill.data.service} for ${fullDay(due, locale)}.`, `已将 ${charge.title} 关联到 ${bill.data.service}（${fullDay(due, locale)}）。`, `${charge.title} を ${bill.data.service}（${fullDay(due, locale)}の分）に関連付けました。`)
      : copy(`${charge.title} linked to ${bill.data.service}.`, `已将 ${charge.title} 关联到 ${bill.data.service}。`, `${charge.title} を ${bill.data.service} に関連付けました。`));
    setBusy(false);
  };
  if (!free.length) return null;
  return <details className={`${styles.screen} ${styles.fold}`}><summary>{copy("Already recorded? Link the entry", "已经记录过？关联该记录", "すでに記録済みなら関連付ける")}</summary>
    <div className={styles.field}><label htmlFor={id}>{copy("Find the entry", "查找记录", "記録を探す")}</label><input id={id} type="search" autoComplete="off" value={text} placeholder={copy("Shop, date or amount", "商家、日期或金额", "店名・日付・金額")} onChange={e => setText(e.target.value)} /></div>
    <ul className={styles.coming}>{found.slice(0, LISTED).map(charge => ({ ...charge, due: settledDate(bill.data, charge.date, dates) })).map(charge => <li key={charge.id}><span className={styles.when}>{fullDay(charge.date, locale)}</span><span className={styles.what}><b>{charge.title}</b><small>{charge.due ? copy(`For the payment due ${fullDay(charge.due, locale)}`, `计入 ${fullDay(charge.due, locale)} 到期的付款`, `${fullDay(charge.due, locale)}が期日の分`) : copy("Too early for a scheduled payment", "早于任何一期付款", "どの期日よりも前です")}</small></span><span className={styles.sum}>{money(charge.amount, home, locale)}</span>
      <span className={styles.rowActions}><button type="button" className="om-button om-button-quiet" disabled={busy} aria-label={copy(`Link ${charge.title}, ${fullDay(charge.date, locale)}`, `关联 ${charge.title}，${fullDay(charge.date, locale)}`, `${charge.title}（${fullDay(charge.date, locale)}）を関連付ける`)} onClick={() => void link(charge)}>{copy("Link", "关联", "関連付ける")}</button></span></li>)}</ul>
    <p className={styles.hint}>{found.length > LISTED ? copy(`${found.length - LISTED} more. Type part of the name to narrow them down.`, `还有 ${found.length - LISTED} 条，输入部分名称可缩小范围。`, `ほかに ${found.length - LISTED} 件あります。名前の一部を入力すると絞り込めます。`) : !found.length ? copy("No entry matches.", "没有匹配的记录。", "一致する記録はありません。") : ""}</p>
  </details>;
}
