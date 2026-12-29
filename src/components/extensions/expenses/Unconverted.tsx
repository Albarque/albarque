"use client";
import { useId, useState, type FormEvent } from "react";
import { useOptionalToast } from "@/components/primitives/Toast";
import { amountOf, digitsOf, parseAmount, sumMoney, type EntryRow } from "@/lib/extensions/expense-book";
import { transactionCurrency } from "@/lib/extensions/ledger";
import { announceExtensionsChanged, extensionsApi } from "../extensions-client";
import { book, type Ctx } from "./client";
import { fullDay, money } from "./format";
import styles from "./expenses.module.css";

/** Reads a typed exchange rate. "0,0067" and "0.0067" both work. */
export function readRate(text: string) {
  const plain = text.normalize("NFKC").trim();
  const value = /^\d+([.,]\d+)?$/.test(plain) ? Number(plain.replace(",", ".")) : NaN;
  return value > 0 && value <= 10_000_000 ? value : null;
}

/** Entries in other currencies, from any month, with the two ways to bring them into the totals. */
export function Unconverted({ rows, home, ctx }: { rows: EntryRow[]; home: string; ctx: Ctx }) {
  const { copy } = ctx;
  const groups = new Map<string, EntryRow[]>();
  for (const row of rows) { const code = transactionCurrency(row.data); groups.set(code, [...(groups.get(code) ?? []), row]); }
  return <details className={styles.notice}>
    <summary>{copy(rows.length === 1 ? "1 entry in another currency isn't in your totals yet" : `${rows.length} entries in other currencies aren't in your totals yet`,
      `${rows.length} 条其他货币的记录尚未计入合计`, `ほかの通貨の記録 ${rows.length} 件が合計に入っていません`)}<b>{copy("Convert", "换算", "換算する")}</b></summary>
    {[...groups].map(([code, own]) => <Currency key={code} code={code} rows={own} home={home} ctx={ctx} />)}
  </details>;
}

function Currency({ code, rows, home, ctx }: { code: string; rows: EntryRow[]; home: string; ctx: Ctx }) {
  const { copy, locale } = ctx;
  const id = useId();
  const { toast } = useOptionalToast();
  const [text, setText] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const rate = readRate(text);
  const total = sumMoney(rows.map(r => amountOf(r.data)), digitsOf(code));
  const convert = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!rate) { setProblem(copy(`Write how many ${home} one ${code} costs, such as 1.08.`, `请填写 1 ${code} 等于多少 ${home}，例如 1.08。`, `1 ${code} が何 ${home} かを 1.08 のように入力してください。`)); return; }
    setBusy(true); setProblem("");
    try {
      const { ids, count } = await book.convert(ctx, code, rate);
      announceExtensionsChanged();
      const undo = () => void book.undoConvert(ctx, ids).then(announceExtensionsChanged, () => toast({ tone: "error",
        body: copy("The conversion couldn't be undone. Try again.", "无法撤销换算，请重试。", "換算を取り消せませんでした。もう一度お試しください。"), durationMs: 20_000, actions: [{ label: copy("Undo", "撤销", "元に戻す"), onClick: undo }] }));
      toast({ tone: "success", durationMs: 12_000, body: copy(`${count} converted at ${text.trim()}. The original amounts are kept.`, `已按 ${text.trim()} 换算 ${count} 条，原始金额已保留。`, `${count} 件を ${text.trim()} で換算しました。元の金額も残しています。`),
        actions: [{ label: copy("Undo", "撤销", "元に戻す"), onClick: undo }] });
    } catch { setProblem(copy("That couldn't be saved. Try again.", "保存失败，请重试。", "保存できませんでした。もう一度お試しください。")); setBusy(false); }
  };
  return <div className={styles.currencyGroup}>
    <form className={styles.rate} onSubmit={convert}>
      <span><b>{money(total, code, locale)}</b> <small>{copy(rows.length === 1 ? "1 entry" : `${rows.length} entries`, `${rows.length} 条`, `${rows.length} 件`)}</small></span>
      <label htmlFor={id}>1 {code} =</label>
      <input id={id} inputMode="decimal" autoComplete="off" value={text} onChange={e => { setText(e.target.value); setProblem(""); }} aria-invalid={Boolean(problem) || undefined} aria-describedby={`${id}-hint`} />
      <span>{home}</span>
      <button type="submit" className="om-button om-button-secondary" disabled={busy}>{copy("Convert", "换算", "換算")}</button>
      <small id={`${id}-hint`} aria-live="polite">{rate ? copy(`About ${money(total * rate, home, locale)} in all`, `共约 ${money(total * rate, home, locale)}`, `合計で約 ${money(total * rate, home, locale)}`) : copy("Your card statement shows the rate you got.", "信用卡账单上会显示实际汇率。", "適用されたレートはカードの明細に載っています。")}</small>
    </form>
    <details><summary>{copy("Enter what each one cost instead", "改为逐条填写实际金额", "1件ずつ実際の金額を入力する")}</summary>
      <ul>{rows.map(row => <Single key={row.id} row={row} code={code} home={home} ctx={ctx} />)}</ul>
    </details>
    {problem ? <p role="alert" className={styles.problem}>{problem}</p> : null}
  </div>;
}

function Single({ row, code, home, ctx }: { row: EntryRow; code: string; home: string; ctx: Ctx }) {
  const { copy, locale } = ctx;
  const id = useId();
  const [text, setText] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    const typed = parseAmount(text, digitsOf(home));
    if (!typed.ok || !typed.value) { setProblem(copy(`Write the amount in ${home}.`, `请填写 ${home} 金额。`, `${home} での金額を入力してください。`)); return; }
    setBusy(true); setProblem("");
    try {
      const amount = amountOf(row.data) < 0 ? -Math.abs(typed.value) : Math.abs(typed.value);
      await extensionsApi.updateRecord(ctx.manifest.id, "expenses", row.id, { amount, currency: home, original_amount: amountOf(row.data), original_currency: code });
      announceExtensionsChanged();
    } catch { setProblem(copy("That couldn't be saved. Try again.", "保存失败，请重试。", "保存できませんでした。もう一度お試しください。")); setBusy(false); }
  };
  return <li><form className={styles.rate} onSubmit={save}>
    <label htmlFor={id}>{String(row.data.merchant)} <small>{fullDay(String(row.data.date), locale)} · {money(amountOf(row.data), code, locale)}</small></label>
    <input id={id} inputMode="decimal" autoComplete="off" value={text} onChange={e => setText(e.target.value)} aria-invalid={Boolean(problem) || undefined} />
    <span>{home}</span>
    <button type="submit" className="om-button om-button-quiet" disabled={busy}>{copy("Save", "保存", "保存")}</button>
    {problem ? <small role="alert" className={styles.problem}>{problem}</small> : null}
  </form></li>;
}
