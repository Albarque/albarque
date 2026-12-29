"use client";
import { useId, type ReactNode, type Ref } from "react";
import { categoryOf, parseAmount, type Option } from "@/lib/extensions/expense-book";
import type { Copy } from "../copy";
import { CurrencyInput } from "../MoneyBlocks";
import { draftUnit, type Draft, type DraftField, type DraftProblem } from "./draft";
import { money } from "./format";
import styles from "./expenses.module.css";

export type Choices = { categories: Option[]; incomes: Option[]; cards: string[]; tags: string[]; home: string | null };
type Props = { id: string; draft: Draft; set: (change: Partial<Draft>) => void; choices: Choices; problem: DraftProblem | null; copy: Copy; locale: string };

function Field({ label, children, wide, id }: { label: string; children: ReactNode; wide?: boolean; id: string }) {
  return <div className={styles.field} data-wide={wide || undefined}><label htmlFor={id}>{label}</label>{children}</div>;
}
export const Dot = ({ color }: { color: string }) => <span className={styles.dot} style={{ background: color }} aria-hidden="true" />;

/** What is wrong with a field, in the user's language. */
export function problemText({ field, problem }: DraftProblem, unit: { currency: string | null; digits: number }, copy: Copy) {
  const name = unit.currency ?? "";
  if (field === "merchant") return copy("Write where it was.", "请填写商家或对方。", "店名または相手を入力してください。");
  if (field === "date") return copy("Choose a date.", "请选择日期。", "日付を選んでください。");
  if (field === "currency") return copy("Use a three-letter currency code, such as EUR.", "请使用三个字母的货币代码，例如 EUR。", "EUR のような3文字の通貨コードを入力してください。");
  switch (problem) {
    case "empty": return field === "share" ? copy("Write your share.", "请填写你的份额。", "自分の負担分を入力してください。") : copy("Write the amount.", "请填写金额。", "金額を入力してください。");
    case "zero": return copy("The amount can't be zero.", "金额不能为零。", "金額を0にはできません。");
    case "large": return copy("That amount is too large to record.", "金额过大，无法记录。", "金額が大きすぎて記録できません。");
    case "over": return copy("Your share can't be more than what was paid.", "你的份额不能超过实付金额。", "自分の負担分は支払額を超えられません。");
    case "decimals": return unit.digits
      ? copy(`${name} amounts have ${unit.digits} decimals. Write 1250 or 12.50.`, `${name} 金额最多 ${unit.digits} 位小数，例如 1250 或 12.50。`, `${name} の小数は${unit.digits}桁までです。1250 や 12.50 のように入力してください。`)
      : copy(`${name} amounts have no decimals.`, `${name} 金额没有小数。`, `${name} には小数がありません。`);
    default: return copy("Write the amount as a number, such as 12.50.", "请输入数字金额，例如 12.50。", "金額は 12.50 のような数字で入力してください。");
  }
}

/** Type, amount, where, category and date. `suggested` is the category used unless another is chosen. */
export function MainFields({ id, draft, set, choices, problem, copy, suggested = "", shops = [], amountRef, merchantRef }: Props & {
  suggested?: string; shops?: string[]; amountRef?: Ref<HTMLInputElement>; merchantRef?: Ref<HTMLInputElement>;
}) {
  const unit = draftUnit(draft, choices.home);
  const wrong = (field: DraftField) => problem?.field === field ? { "aria-invalid": true, "aria-describedby": `${id}-problem` } as const : {};
  const spends = draft.kind === "spend" || draft.kind === "refund";
  const category = draft.category || suggested;
  const offered = (options: Option[], value: string) => options.filter(o => !o.hidden || o.key === value);
  const color = spends ? choices.categories.find(o => o.key === category)?.color : draft.kind === "income" ? choices.incomes.find(o => o.key === draft.income)?.color : undefined;
  return <>
    <Field id={`${id}-kind`} label={copy("Type", "类型", "種類")}>
      <select id={`${id}-kind`} value={draft.kind} onChange={e => set({ kind: e.target.value as Draft["kind"], ...(e.target.value === "spend" ? {} : { shared: false }) })}>
        <option value="spend">{copy("Spent", "支出", "支出")}</option>
        <option value="refund">{copy("Refund", "退款", "返金")}</option>
        <option value="income">{copy("Income", "收入", "収入")}</option>
        <option value="transfer">{copy("Transfer", "转账", "振替")}</option>
      </select>
    </Field>
    <Field id={`${id}-amount`} label={draft.shared ? copy("Paid in total", "实付总额", "支払った総額") : copy("Amount", "金额", "金額")}>
      <span className={styles.amountInput}>
        <input id={`${id}-amount`} ref={amountRef} inputMode="decimal" autoComplete="off" enterKeyHint="next" value={draft.amount} {...wrong("amount")}
          placeholder={unit.digits ? "0.00" : "0"} onChange={e => set({ amount: e.target.value })} />
        <span aria-hidden="true">{unit.currency}</span>
      </span>
    </Field>
    <Field id={`${id}-merchant`} wide label={draft.kind === "income" ? copy("From", "来自", "入金元") : draft.kind === "transfer" ? copy("To", "转至", "振替先") : copy("Where", "商家", "店舗")}>
      <input id={`${id}-merchant`} ref={merchantRef} list={`${id}-shops`} maxLength={120} autoComplete="off" value={draft.merchant} {...wrong("merchant")}
        onChange={e => set({ merchant: e.target.value })} />
      <datalist id={`${id}-shops`}>{shops.map(name => <option key={name} value={name} />)}</datalist>
    </Field>
    {draft.kind === "transfer" ? null : <Field id={`${id}-category`} label={spends ? copy("Category", "类别", "カテゴリ") : copy("Income source", "收入来源", "収入源")}>
      <span className={styles.selectWithDot}>
        <Dot color={color ?? "var(--line-strong)"} />
        {spends
          ? <select id={`${id}-category`} value={category} onChange={e => set({ category: e.target.value })}>
            <option value="">{copy("No category", "未分类", "カテゴリなし")}</option>
            {offered(choices.categories, category).map(o => <option key={o.key} value={o.key}>{o.label}</option>)}
          </select>
          : <select id={`${id}-category`} value={draft.income} onChange={e => set({ income: e.target.value })}>
            <option value="">{copy("No source", "未注明来源", "収入源なし")}</option>
            {offered(choices.incomes, draft.income).map(o => <option key={o.key} value={o.key}>{o.label}</option>)}
          </select>}
      </span>
    </Field>}
    <Field id={`${id}-date`} label={copy("Date", "日期", "日付")}>
      <input id={`${id}-date`} type="date" value={draft.date} {...wrong("date")} onChange={e => set({ date: e.target.value })} />
    </Field>
  </>;
}

/** The fields most purchases don't need. */
export function MoreFields({ id, draft, set, choices, problem, copy, locale }: Props) {
  const unit = draftUnit(draft, choices.home);
  const spends = draft.kind === "spend" || draft.kind === "refund";
  const total = parseAmount(draft.amount, unit.digits), own = parseAmount(draft.share, unit.digits);
  const hint = useId();
  return <>
    <Field id={`${id}-item`} wide label={copy("What for", "内容", "内容")}><input id={`${id}-item`} maxLength={120} autoComplete="off" value={draft.item} onChange={e => set({ item: e.target.value })} /></Field>
    {spends ? <Field id={`${id}-tag`} label={copy("Tag", "标签", "タグ")}>
      <input id={`${id}-tag`} list={`${id}-tags`} maxLength={30} autoComplete="off" value={draft.tag} onChange={e => set({ tag: e.target.value })} />
      <datalist id={`${id}-tags`}>{choices.tags.map(tag => <option key={tag} value={tag} />)}</datalist>
    </Field> : null}
    <Field id={`${id}-card`} label={copy("Paid with", "支付方式", "支払い方法")}>
      <input id={`${id}-card`} list={`${id}-cards`} maxLength={40} autoComplete="off" value={draft.card} onChange={e => set({ card: e.target.value })} />
      <datalist id={`${id}-cards`}>{choices.cards.map(card => <option key={card} value={card} />)}</datalist>
    </Field>
    <Field id={`${id}-currency`} label={copy("Currency", "货币", "通貨")}>
      <CurrencyInput id={`${id}-currency`} value={draft.currency} placeholder={choices.home ?? undefined} onChange={value => set({ currency: value === choices.home ? "" : value })} />
    </Field>
    <Field id={`${id}-note`} wide label={copy("Note", "备注", "メモ")}><input id={`${id}-note`} maxLength={200} autoComplete="off" value={draft.note} onChange={e => set({ note: e.target.value })} /></Field>
    {draft.kind === "spend" ? <div className={styles.shared}>
      <label className={styles.check}><input type="checkbox" checked={draft.shared} onChange={e => set({ shared: e.target.checked, settled: false })} />
        {copy("I paid for others too", "我也替别人付了钱", "ほかの人の分も払った")}</label>
      {draft.shared ? <>
        <Field id={`${id}-people`} label={copy("People, with you", "人数（含你）", "人数（自分を含む）")}>
          <input id={`${id}-people`} type="number" min={2} max={100} value={draft.people} onChange={e => set({ people: e.target.value })} />
        </Field>
        <Field id={`${id}-share`} label={copy("Your share", "你的份额", "自分の負担分")}>
          <input id={`${id}-share`} inputMode="decimal" autoComplete="off" value={draft.share} aria-describedby={problem?.field === "share" ? `${id}-problem` : hint} aria-invalid={problem?.field === "share" || undefined}
            onChange={e => set({ share: e.target.value })} />
        </Field>
        <p id={hint} className={styles.hint}>{total.ok && own.ok && own.value <= Math.abs(total.value)
          ? copy(`Others owe you ${money(Math.abs(total.value) - own.value, unit.currency, locale)}. Only your share counts as spending.`, `别人欠你 ${money(Math.abs(total.value) - own.value, unit.currency, locale)}。只有你的份额计入支出。`, `立て替え分は ${money(Math.abs(total.value) - own.value, unit.currency, locale)} です。支出に入るのは自分の負担分だけです。`)
          : copy("Write the amount and your share.", "请填写金额和你的份额。", "金額と自分の負担分を入力してください。")}</p>
        <label className={styles.check}><input type="checkbox" checked={draft.settled} onChange={e => set({ settled: e.target.checked })} />{copy("They have paid me back", "对方已还清", "精算済み")}</label>
      </> : null}
    </div> : null}
  </>;
}

/** The option an entry is filed under, if any. */
export function optionOf(data: Record<string, unknown>, choices: Pick<Choices, "categories" | "incomes">) {
  if (data.kind === "transfer") return undefined;
  if (data.kind === "income") return choices.incomes.find(o => o.key === data.income_source);
  return choices.categories.find(o => o.key === categoryOf(data as never, new Set(choices.categories.map(c => c.key))));
}
