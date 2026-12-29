"use client";
import { useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useOptionalToast } from "@/components/primitives/Toast";
import { amountOf, digitsOf, kindOf, parseAmount, sumMoney, type EntryRow } from "@/lib/extensions/expense-book";
import { needsConversion } from "@/lib/extensions/ledger";
import { monthStart } from "@/lib/extensions/records";
import type { ComingBill, MonthData } from "@/lib/server/extensions/expense-book";
import { announceExtensionsChanged, extensionsApi, useGo } from "../extensions-client";
import { book, newKey, openView, type Ctx } from "./client";
import { fullDay, money, shortDay } from "./format";
import styles from "./expenses.module.css";

/** Every small change here is saved at once and can be taken back from its message. */
export function useSaved(ctx: Ctx) {
  const { toast } = useOptionalToast();
  const { copy } = ctx;
  const failed = () => toast({ tone: "error", body: copy("That couldn't be saved. Try again.", "保存失败，请重试。", "保存できませんでした。もう一度お試しください。") });
  return async (action: () => Promise<(() => Promise<unknown>) | undefined>, body: string) => {
    try {
      const undo = await action();
      announceExtensionsChanged();
      toast({ body, durationMs: 10_000, actions: undo ? [{ label: copy("Undo", "撤销", "元に戻す"), onClick: () => void undo().then(announceExtensionsChanged, failed) }] : [] });
      return true;
    } catch { failed(); return false; }
  };
}

export function Coming({ data, ctx }: { data: MonthData; ctx: Ctx }) {
  const { copy, locale } = ctx;
  const go = useGo();
  const saved = useSaved(ctx);
  const { home, digits, today } = data;
  const current = data.month === monthStart(today);
  const open = data.coming.filter(b => b.state === "open"), settled = data.coming.filter(b => b.state !== "open");
  const planned = data.rows.filter(r => String(r.data.date) > today);
  const first = new Set<string>();
  const known = sumMoney([...open.filter(b => b.amount !== null && b.currency === home && !b.maybe).map(b => b.amount!),
    ...planned.filter(r => kindOf(r.data) === "spend" && !needsConversion(r.data, home)).map(r => amountOf(r.data))], digits);
  // Bills whose amount varies or is in another currency can't be in the sum, so the line says how many there are.
  const uncounted = open.filter(b => !b.maybe && (b.amount === null || b.currency !== home)).length + planned.filter(r => kindOf(r.data) === "spend" && needsConversion(r.data, home)).length;
  const [allOwed, setAllOwed] = useState(false);
  const owed = current ? data.owed : [];
  const owedShown = allOwed || owed.length <= 4 ? owed : owed.slice(0, 3);
  const day = (date: string) => date.slice(0, 4) === today.slice(0, 4) ? shortDay(date, locale) : fullDay(date, locale);
  const owedTotal = sumMoney(owed.filter(r => !needsConversion(r.data, home)).map(r => Number(r.data.owed)), digits);
  const paidBack = (row: EntryRow) => saved(async () => {
    await extensionsApi.updateRecord(ctx.manifest.id, "expenses", row.id, { settled: true });
    return () => extensionsApi.updateRecord(ctx.manifest.id, "expenses", row.id, { settled: null });
  }, copy(`${row.data.merchant} marked as paid back.`, `已将 ${row.data.merchant} 标记为已还清。`, `${row.data.merchant} を精算済みにしました。`));
  return <section className={styles.panel} data-tour="expense-coming">
    <header><h2>{copy("What's coming", "接下来的支出", "これからの支払い")}</h2>{known ? <span>{uncounted
      ? copy(`${money(known, home, locale)} and ${uncounted} more still to pay`, `还需支付 ${money(known, home, locale)}，另有 ${uncounted} 笔`, `残り ${money(known, home, locale)}、ほか ${uncounted} 件`)
      : copy(`${money(known, home, locale)} still to pay`, `还需支付 ${money(known, home, locale)}`, `残り ${money(known, home, locale)}`)}</span> : null}</header>
    {open.length || planned.length ? <ul className={styles.coming}>
      {open.map(bill => {
        const next = !first.has(bill.bill);
        first.add(bill.bill);
        return <Bill key={`${bill.bill}:${bill.due}`} bill={bill} data={data} ctx={ctx} next={next} saved={saved} />;
      })}
      {planned.map(row => <li key={row.id}><span className={styles.when}>{shortDay(String(row.data.date), locale)}</span>
        <span className={styles.what}><b>{String(row.data.merchant)}</b><small>{copy("Planned entry", "计划中的记录", "予定の記録")}</small></span>
        <span className={styles.sum}>{money(amountOf(row.data), String(row.data.currency ?? "") || home, locale)}</span></li>)}
    </ul> : <p className={styles.none}>{data.coming.length ? copy("Everything due this month is dealt with.", "本月的账单都已处理。", "今月の支払いはすべて済んでいます。")
      : copy("No bills this month. Add rent, subscriptions and other repeating payments, and each one shows up here in the month it's due.", "本月没有账单。添加房租、订阅等定期付款后，会在到期的那个月显示在这里。", "今月の支払いはありません。家賃やサブスクなどを登録すると、期日の月にここへ表示されます。")}</p>}
    {settled.length ? <details className={styles.fold}><summary>{copy(`Done this month: ${settled.length}`, `本月已处理：${settled.length}`, `今月の処理済み：${settled.length}件`)}</summary>
      <ul className={styles.coming}>{settled.map(bill => <li key={`${bill.bill}:${bill.due}`}><span className={styles.when}>{shortDay(bill.due, locale)}</span>
        <span className={styles.what}><b>{bill.name}</b><small>{bill.state === "paid" ? copy("Paid", "已付", "支払い済み") : copy("Skipped", "已跳过", "見送り")}</small></span>
        <span className={styles.sum}>{bill.amount === null ? "" : money(bill.amount, bill.currency, locale)}</span></li>)}</ul></details> : null}
    <button type="button" className={styles.link} onClick={() => openView("bills", go)}>{copy("Manage recurring bills", "管理固定账单", "定期支払いを管理")}</button>
    {owed.length ? <div className={styles.owed}>
      <h3><span>{copy("Owed to you", "别人欠你", "立て替え中")}</span><span>{money(owedTotal, home, locale)}</span></h3>
      <ul className={styles.coming}>{owedShown.map(row => <li key={row.id}><span className={styles.when}>{day(String(row.data.date))}</span>
        <span className={styles.what}><b>{String(row.data.merchant)}</b></span>
        <span className={styles.sum}>{money(Number(row.data.owed), String(row.data.currency ?? "") || home, locale)}</span>
        <span className={styles.rowActions}><button type="button" className="om-button om-button-quiet" aria-label={copy(`${row.data.merchant}, paid back`, `${row.data.merchant} 已还清`, `${row.data.merchant} は精算済み`)} onClick={() => void paidBack(row)}>{copy("Paid back", "已还清", "精算済み")}</button></span></li>)}</ul>
      {owedShown.length < owed.length ? <button type="button" className={styles.link} onClick={() => setAllOwed(true)}>{copy(`Show ${owed.length - owedShown.length} more`, `再显示 ${owed.length - owedShown.length} 项`, `ほか ${owed.length - owedShown.length} 件を表示`)}</button> : null}
    </div> : null}
  </section>;
}

function Bill({ bill, data, ctx, next, saved }: { bill: ComingBill; data: MonthData; ctx: Ctx; next: boolean; saved: ReturnType<typeof useSaved> }) {
  const { copy, locale } = ctx;
  const { home, today } = data;
  const id = useId();
  const key = useRef("");
  const [asking, setAsking] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(false);
  const foreign = bill.currency !== home;
  const exact = bill.amount !== null && !bill.estimated && !foreign;
  const payable = next && bill.payable;
  const work = async (action: () => Promise<unknown>) => { if (busy) return; setBusy(true); try { await action(); } finally { setBusy(false); } };
  const pay = (amount: number) => work(async () => {
    key.current ||= newKey();
    const done = await saved(async () => {
      const { entry } = await book.add(ctx, key.current, { date: bill.due < today ? bill.due : today, amount, merchant: bill.name, bill_id: bill.bill,
        ...(bill.category ? { category: bill.category } : {}), ...(bill.card ? { card: bill.card } : {}) });
      return () => book.remove(ctx, [entry.id]);
    }, copy(`${bill.name}, ${money(amount, home, locale)}, recorded as paid.`, `已记录支付：${bill.name} ${money(amount, home, locale)}。`, `${bill.name}（${money(amount, home, locale)}）を支払い済みとして記録しました。`));
    if (done) key.current = "";
  });
  const link = (entry: EntryRow) => work(() => saved(async () => {
    await extensionsApi.updateRecord(ctx.manifest.id, "expenses", entry.id, { bill_id: bill.bill });
    return () => extensionsApi.updateRecord(ctx.manifest.id, "expenses", entry.id, { bill_id: null });
  }, copy(`${bill.name} marked as paid by ${entry.data.merchant}.`, `已将 ${entry.data.merchant} 关联为 ${bill.name} 的付款。`, `${entry.data.merchant} を ${bill.name} の支払いにしました。`)));
  const skip = () => work(() => saved(async () => {
    const before = bill.skippedThrough;
    await extensionsApi.updateRecord(ctx.manifest.id, "bills", bill.bill, { skipped: bill.due });
    return () => extensionsApi.updateRecord(ctx.manifest.id, "bills", bill.bill, { skipped: before });
  }, copy(`${bill.name} skipped for ${fullDay(bill.due, locale)}.`, `已跳过 ${bill.name}（${fullDay(bill.due, locale)}）。`, `${bill.name}（${fullDay(bill.due, locale)}）を見送りました。`)));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const typed = parseAmount(text, digitsOf(home));
    if (!typed.ok || typed.value <= 0) { setProblem(true); return; }
    void pay(typed.value);
  };
  let actions: ReactNode = null;
  if (payable && bill.maybe) actions = <>
    <button type="button" className="om-button om-button-secondary" disabled={busy} onClick={() => void link(bill.maybe!)}>{copy("Yes, that's it", "是这笔", "この記録です")}</button>
    <button type="button" className="om-button om-button-quiet" disabled={busy} onClick={() => exact ? void pay(bill.amount!) : setAsking(true)}>{copy("Add a separate payment", "另记一笔付款", "別の支払いとして記録")}</button>
  </>;
  else if (payable) actions = <>
    <button type="button" className="om-button om-button-secondary" disabled={busy} aria-label={copy(`${bill.name}, paid`, `${bill.name} 已付`, `${bill.name} は支払い済み`)} onClick={() => { if (exact) void pay(bill.amount!); else { setText(bill.amount !== null && !foreign ? String(bill.amount) : ""); setAsking(true); } }}>{copy("Paid", "已付", "支払い済み")}</button>
    <button type="button" className="om-button om-button-quiet" disabled={busy} aria-label={copy(`Skip ${bill.name} this time`, `本次跳过 ${bill.name}`, `${bill.name} を今回は見送る`)} onClick={() => void skip()}>{copy("Skip", "跳过", "見送る")}</button>
  </>;
  return <li data-late={bill.due < today && !bill.maybe || undefined}>
    <span className={styles.when}>{shortDay(bill.due, locale)}</span>
    <span className={styles.what}><b>{bill.name}</b>{bill.maybe
      ? <small>{copy(`Paid by ${bill.maybe.data.merchant} on ${shortDay(String(bill.maybe.data.date), locale)}, ${money(amountOf(bill.maybe.data), home, locale)}?`, `是 ${shortDay(String(bill.maybe.data.date), locale)} 的 ${bill.maybe.data.merchant} ${money(amountOf(bill.maybe.data), home, locale)} 吗？`, `${shortDay(String(bill.maybe.data.date), locale)}の ${bill.maybe.data.merchant}（${money(amountOf(bill.maybe.data), home, locale)}）ですか？`)}</small>
      : bill.due < today ? <small className={styles.late}>{copy("Not recorded yet", "尚未记录", "未記録")}</small> : bill.due === today ? <small>{copy("Due today", "今天到期", "今日が期日")}</small> : null}</span>
    <span className={styles.sum}>{bill.amount === null ? copy("Amount varies", "金额不定", "金額未定") : `${bill.estimated ? copy("about ", "约 ", "約 ") : ""}${money(bill.amount, bill.currency, locale)}`}</span>
    {asking ? <form className={`${styles.rate} ${styles.rowActions}`} onSubmit={submit}>
      <label htmlFor={id}>{foreign ? copy(`What it cost in ${home}`, `折合 ${home} 金额`, `${home} での金額`) : copy("What you paid", "实付金额", "支払った金額")}</label>
      <input id={id} autoFocus inputMode="decimal" autoComplete="off" value={text} aria-invalid={problem || undefined} onChange={e => { setText(e.target.value); setProblem(false); }} onKeyDown={e => { if (e.key === "Escape") setAsking(false); }} />
      <button type="submit" className="om-button om-button-secondary" disabled={busy}>{copy("Save", "保存", "保存")}</button>
      <button type="button" className="om-button om-button-quiet" onClick={() => setAsking(false)}>{copy("Cancel", "取消", "キャンセル")}</button>
      {problem ? <small role="alert" className={styles.problem}>{copy("Write the amount as a number.", "请输入数字金额。", "金額を数字で入力してください。")}</small> : null}
    </form> : actions ? <span className={styles.rowActions}>{actions}</span> : null}
  </li>;
}
