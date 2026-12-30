"use client";
import { useId, useState, type FormEvent } from "react";
import { useOptionalToast } from "@/components/primitives/Toast";
import { amountOf, digitsOf, parseAmount, parseRate, rateText, roundMoney, sumMoney, wholeOf, type EntryRow } from "@/lib/extensions/expense-book";
import { transactionCurrency } from "@/lib/extensions/ledger";
import { announceExtensionsChanged, extensionsApi } from "../extensions-client";
import { book, type Ctx } from "./client";
import type { DraftProblem } from "./draft";
import { NumberProblem, Reading } from "./EntryFields";
import { fullDay, money } from "./format";
import styles from "./expenses.module.css";

/** What one unit costs in another currency. `preview` shows what the rate does to a real total, or asks which rate was meant. */
export function RateField({ id, from, to, text, set, preview, hint, invalid, copy }: {
  id: string; from: string; to: string; text: string; set: (text: string) => void; preview: (rate: number) => string; hint: string; invalid?: boolean; copy: Ctx["copy"];
}) {
  const typed = parseRate(text);
  const each = (rate: number) => `1 ${from} = ${rateText(rate)} ${to}`;
  return <>
    <label htmlFor={id}>1 {from} =</label>
    <input id={id} inputMode="decimal" autoComplete="off" value={text} onChange={e => set(e.target.value)} aria-invalid={invalid || undefined} aria-describedby={`${id}-hint`} />
    <span>{to}</span>
    <small id={`${id}-hint`} aria-live="polite">{typed.ok ? preview(typed.value)
      : typed.problem === "unclear" ? <>{copy("This rate can be read two ways. Which did you mean?", "这个汇率有两种读法，你指的是哪一个？", "このレートは2通りに読めます。どちらですか？")}<Reading readings={typed.readings} show={each} choose={rate => { set(rateText(rate)); document.getElementById(id)?.focus(); }} /></>
        : hint}</small>
  </>;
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
  const rate = parseRate(text);
  // With nothing of the cost their own, there is no amount to enter. The rate converts what the others owe.
  const singles = rows.filter(r => amountOf(r.data) !== 0);
  const total = sumMoney(rows.map(r => amountOf(r.data)), digitsOf(code));
  const convert = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!rate.ok) { setProblem(rate.problem === "unclear" ? copy("Choose the rate you meant first.", "请先选择正确的汇率。", "先に正しいレートを選んでください。") : copy(`Write how many ${home} one ${code} costs, such as 1.08.`, `请填写 1 ${code} 等于多少 ${home}，例如 1.08。`, `1 ${code} が何 ${home} かを 1.08 のように入力してください。`)); return; }
    setBusy(true); setProblem("");
    try {
      const { ids, count } = await book.convert(ctx, code, rate.value);
      announceExtensionsChanged();
      const undo = () => void book.undoConvert(ctx, ids).then(announceExtensionsChanged, () => toast({ tone: "error",
        body: copy("The conversion couldn't be undone. Try again.", "无法撤销换算，请重试。", "換算を取り消せませんでした。もう一度お試しください。"), durationMs: 20_000, actions: [{ label: copy("Undo", "撤销", "元に戻す"), onClick: undo }] }));
      toast({ tone: "success", durationMs: 12_000, body: copy(`${count} converted at 1 ${code} = ${rateText(rate.value)} ${home}. The original amounts are kept.`, `已按 1 ${code} = ${rateText(rate.value)} ${home} 换算 ${count} 条，原始金额已保留。`, `${count} 件を 1 ${code} = ${rateText(rate.value)} ${home} で換算しました。元の金額も残しています。`),
        actions: [{ label: copy("Undo", "撤销", "元に戻す"), onClick: undo }] });
    } catch { setProblem(copy("That couldn't be saved. Try again.", "保存失败，请重试。", "保存できませんでした。もう一度お試しください。")); setBusy(false); }
  };
  return <div className={styles.currencyGroup}>
    <form className={styles.rate} onSubmit={convert}>
      <span><b>{money(total, code, locale)}</b> <small>{copy(rows.length === 1 ? "1 entry" : `${rows.length} entries`, `${rows.length} 条`, `${rows.length} 件`)}</small></span>
      <RateField id={id} from={code} to={home} text={text} set={next => { setText(next); setProblem(""); }} invalid={Boolean(problem)} copy={copy}
        preview={value => copy(`${money(total, code, locale)} becomes about ${money(total * value, home, locale)}.`, `${money(total, code, locale)} 约合 ${money(total * value, home, locale)}。`, `${money(total, code, locale)} は約 ${money(total * value, home, locale)} になります。`)}
        hint={copy("Your card statement shows the rate you got.", "信用卡账单上会显示实际汇率。", "適用されたレートはカードの明細に載っています。")} />
      <button type="submit" className="om-button om-button-secondary" disabled={busy}>{copy("Convert", "换算", "換算")}</button>
    </form>
    {singles.length ? <details><summary>{copy("Enter what each one cost instead", "改为逐条填写实际金额", "1件ずつ実際の金額を入力する")}</summary>
      <ul>{singles.map(row => <Single key={row.id} row={row} code={code} home={home} ctx={ctx} />)}</ul>
      {singles.length < rows.length ? <small className={styles.hint}>{copy("What you paid entirely for others is converted at the rate above.", "完全替别人付的款项按上方汇率换算。", "全額を立て替えた分は、上のレートで換算します。")}</small> : null}
    </details> : null}
    {problem ? <p role="alert" className={styles.problem}>{problem}</p> : null}
  </div>;
}

function Single({ row, code, home, ctx }: { row: EntryRow; code: string; home: string; ctx: Ctx }) {
  const { copy, locale } = ctx;
  const id = useId();
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<DraftProblem | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const digits = digitsOf(home), whole = wholeOf(row.data);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    const typed = parseAmount(text, digits, home);
    if (!typed.ok) { setProblem({ field: "amount", ...typed }); return; }
    if (!typed.value) { setProblem({ field: "amount", problem: "zero" }); return; }
    setBusy(true); setProblem(null); setFailed(false);
    try {
      const cost = amountOf(row.data) < 0 ? -Math.abs(typed.value) : Math.abs(typed.value);
      // The statement has what was paid. The user's share is the same part of it as before.
      const amount = whole ? roundMoney(cost * amountOf(row.data) / whole, digits) : cost;
      await extensionsApi.updateRecord(ctx.manifest.id, "expenses", row.id, { amount, ...(whole ? { paid: cost } : {}), currency: home, original_amount: amountOf(row.data), original_currency: code });
      announceExtensionsChanged();
    } catch { setFailed(true); setBusy(false); }
  };
  return <li><form className={styles.rate} onSubmit={save}>
    <label htmlFor={id}>{String(row.data.merchant)} <small>{fullDay(String(row.data.date), locale)} · {whole ? copy(`${money(whole, code, locale)} paid in total, your share ${money(amountOf(row.data), code, locale)}. Write what the total cost.`, `共付 ${money(whole, code, locale)}，你的份额 ${money(amountOf(row.data), code, locale)}。请填写总额。`, `支払総額 ${money(whole, code, locale)}、自分の分 ${money(amountOf(row.data), code, locale)}。総額を入力してください。`) : money(amountOf(row.data), code, locale)}</small></label>
    <input id={id} inputMode="decimal" autoComplete="off" value={text} onChange={e => { setText(e.target.value); setProblem(null); }} aria-invalid={Boolean(problem) || undefined} />
    <span>{home}</span>
    <button type="submit" className="om-button om-button-quiet" disabled={busy}>{copy("Save", "保存", "保存")}</button>
    {problem ? <NumberProblem problem={problem} unit={{ currency: home, digits }} copy={copy} locale={locale} choose={next => { setText(next); setProblem(null); document.getElementById(id)?.focus(); }} /> : null}
    {failed ? <small role="alert" className={styles.problem}>{copy("That couldn't be saved. Try again.", "保存失败，请重试。", "保存できませんでした。もう一度お試しください。")}</small> : null}
  </form></li>;
}
