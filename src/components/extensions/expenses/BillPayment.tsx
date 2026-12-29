"use client";
import { useId, useRef, useState, type FormEvent } from "react";
import type { BillOverview, BillRow } from "@/lib/extensions/bills";
import { digitsOf, parseAmount } from "@/lib/extensions/expense-book";
import { matchText } from "@/lib/extensions/records";
import { extensionsApi } from "../extensions-client";
import { book, newKey, type Ctx } from "./client";
import { useSaved } from "./Coming";
import { problemText } from "./EntryFields";
import { fullDay, money } from "./format";
import styles from "./expenses.module.css";

/** Records a payment of this bill as a purchase, so the bill and the totals stay in step. */
export function BillPayment({ bill, today, home, ctx }: { bill: BillRow; today: string; home: string | null; ctx: Ctx }) {
  const { copy, locale } = ctx;
  const id = useId();
  const saved = useSaved(ctx);
  const key = useRef("");
  const currency = typeof bill.data.currency === "string" && bill.data.currency ? bill.data.currency : home;
  const foreign = currency !== home;
  const [text, setText] = useState(typeof bill.data.amount === "number" && !foreign ? String(bill.data.amount) : "");
  const [day, setDay] = useState(today);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const digits = digitsOf(home), typed = parseAmount(text, digits);
    if (!typed.ok || typed.value <= 0) { setProblem(problemText({ field: "amount", problem: typed.ok ? "zero" : typed.problem }, { currency: home, digits }, copy)); return; }
    if (!day) { setProblem(copy("Choose a date.", "请选择日期。", "日付を選んでください。")); return; }
    setBusy(true); setProblem("");
    key.current ||= newKey();
    const service = String(bill.data.service);
    if (await saved(async () => {
      const { entry } = await book.add(ctx, key.current, { date: day, amount: typed.value, merchant: service, bill_id: bill.id });
      return () => book.remove(ctx, [entry.id]);
    }, copy(`${service}, ${money(typed.value, home, locale)}, recorded as paid.`, `已记录支付：${service} ${money(typed.value, home, locale)}。`, `${service}（${money(typed.value, home, locale)}）を支払い済みとして記録しました。`))) key.current = "";
    setBusy(false);
  };
  return <form className={`${styles.screen} ${styles.payment}`} onSubmit={submit}>
    <div className={styles.field}><label htmlFor={`${id}-amount`}>{foreign ? copy(`What it cost in ${home}`, `折合 ${home} 金额`, `${home} での金額`) : copy("Amount paid", "实付金额", "支払った金額")}</label>
      <span className={styles.amountInput}><input id={`${id}-amount`} inputMode="decimal" autoComplete="off" value={text} aria-invalid={Boolean(problem) || undefined} onChange={e => { setText(e.target.value); setProblem(""); }} /><span aria-hidden="true">{home}</span></span></div>
    <div className={styles.field}><label htmlFor={`${id}-day`}>{copy("Paid on", "付款日期", "支払日")}</label><input id={`${id}-day`} type="date" max={today} value={day} onChange={e => setDay(e.target.value)} /></div>
    <button type="submit" className="om-button om-button-primary" disabled={busy}>{copy("Record payment", "记录付款", "支払いを記録")}</button>
    {problem ? <p role="alert" className={styles.problem}>{problem}</p> : null}
  </form>;
}

const LISTED = 8;
/** Finds a payment that was already recorded. Likely ones come first and typing narrows the rest. */
export function LinkPayment({ bill, charges, home, ctx }: { bill: BillRow; charges: BillOverview["charges"]; home: string | null; ctx: Ctx }) {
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
    setBusy(true);
    await saved(async () => {
      await extensionsApi.updateRecord(ctx.manifest.id, "expenses", charge.id, { bill_id: bill.id });
      return () => extensionsApi.updateRecord(ctx.manifest.id, "expenses", charge.id, { bill_id: null });
    }, copy(`${charge.title} linked to ${bill.data.service}.`, `已将 ${charge.title} 关联到 ${bill.data.service}。`, `${charge.title} を ${bill.data.service} に関連付けました。`));
    setBusy(false);
  };
  if (!free.length) return null;
  return <details className={`${styles.screen} ${styles.fold}`}><summary>{copy("Already recorded? Link the entry", "已经记录过？关联该记录", "すでに記録済みなら関連付ける")}</summary>
    <div className={styles.field}><label htmlFor={id}>{copy("Find the entry", "查找记录", "記録を探す")}</label><input id={id} type="search" autoComplete="off" value={text} placeholder={copy("Shop, date or amount", "商家、日期或金额", "店名・日付・金額")} onChange={e => setText(e.target.value)} /></div>
    <ul className={styles.coming}>{found.slice(0, LISTED).map(charge => <li key={charge.id}><span className={styles.when}>{fullDay(charge.date, locale)}</span><span className={styles.what}><b>{charge.title}</b></span><span className={styles.sum}>{money(charge.amount, home, locale)}</span>
      <span className={styles.rowActions}><button type="button" className="om-button om-button-quiet" disabled={busy} aria-label={copy(`Link ${charge.title}, ${fullDay(charge.date, locale)}`, `关联 ${charge.title}，${fullDay(charge.date, locale)}`, `${charge.title}（${fullDay(charge.date, locale)}）を関連付ける`)} onClick={() => void link(charge)}>{copy("Link", "关联", "関連付ける")}</button></span></li>)}</ul>
    <p className={styles.hint}>{found.length > LISTED ? copy(`${found.length - LISTED} more. Type part of the name to narrow them down.`, `还有 ${found.length - LISTED} 条，输入部分名称可缩小范围。`, `ほかに ${found.length - LISTED} 件あります。名前の一部を入力すると絞り込めます。`) : !found.length ? copy("No entry matches.", "没有匹配的记录。", "一致する記録はありません。") : ""}</p>
  </details>;
}
