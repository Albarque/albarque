"use client";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Pencil, Plus } from "lucide-react";
import { digitsOf, parseAmount, parseRate } from "@/lib/extensions/expense-book";
import type { BudgetsData, EditableOption } from "@/lib/server/extensions/expense-book";
import { announceExtensionsChanged, extensionsApi } from "../extensions-client";
import { currencyLabel } from "../format";
import { CurrencyInput } from "../MoneyBlocks";
import { ConfirmDialog } from "@/components/primitives/ConfirmDialog";
import { book, useScreen, type Ctx } from "./client";
import { useSaved } from "./Coming";
import type { DraftProblem } from "./draft";
import { Dot, NumberProblem } from "./EntryFields";
import { money } from "./format";
import { Stale } from "./MonthScreen";
import { RateField } from "./Unconverted";
import styles from "./expenses.module.css";

const always = () => undefined;
type Store = "categories" | "income_categories";

export function BudgetsScreen({ initial, ctx }: { initial: BudgetsData; ctx: Ctx }) {
  const { copy, locale } = ctx;
  const { data, failed, load } = useScreen<BudgetsData>(ctx, initial, always);
  const [editing, setEditing] = useState<string | null>(null);
  const closed = useRef<string | null>(null);
  const close = (option: string) => { closed.current = option; setEditing(current => current === option ? null : current); };
  useEffect(() => {
    const option = closed.current;
    closed.current = null;
    // Focus goes back to the button that opened the editor, unless it has moved on during the save.
    if (option && document.activeElement === document.body) document.getElementById(`edit-${option}`)?.focus();
  }, [editing]);
  const saved = useSaved(ctx);
  const { home, categories, incomes, usual, usualTotal, months, limits, spent } = data;
  const show = (value: number) => money(value, home, locale);
  const id = ctx.manifest.id;
  const settings = (patch: Record<string, unknown>) => extensionsApi.addRecord(id, "settings", patch);
  const usually = months === 1 ? copy("last month", "上个月", "先月") : copy(`average of ${months} months`, `${months} 个月平均`, `${months}か月の平均`);
  const visible = categories.filter(o => !o.hidden), hidden = categories.filter(o => o.hidden);
  const planned = visible.reduce((sum, o) => sum + (limits[o.key] ?? 0), 0);
  const row = (option: EditableOption) => <li key={option.key} data-hidden={option.hidden || undefined}>
    <span className={styles.budgetName}><Dot color={option.color} /><span>{option.label}</span>
      <button type="button" id={`edit-c:${option.key}`} className={styles.icon} aria-expanded={editing === `c:${option.key}`} aria-label={copy(`Edit ${option.label}`, `编辑 ${option.label}`, `${option.label} を編集`)} onClick={() => setEditing(editing === `c:${option.key}` ? null : `c:${option.key}`)}><Pencil size={14} aria-hidden="true" /></button></span>
    <span className={styles.sum} data-label={copy("This month", "本月", "今月")} data-over={limits[option.key] && (spent[option.key] ?? 0) > limits[option.key] ? true : undefined}>{spent[option.key] ? show(spent[option.key]) : "–"}</span>
    <span className={styles.sum} data-label={copy("Usually", "平时", "ふだん")}>{usual[option.key] ? show(usual[option.key]) : "–"}</span>
    <AmountCell key={home} label={copy(`Monthly limit for ${option.label}`, `${option.label} 的每月上限`, `${option.label} の月の上限`)} short={copy("Limit", "上限", "上限")} value={limits[option.key] ?? null} home={home} ctx={ctx}
      save={value => saved(async () => {
        const before = limits[option.key] ?? null;
        await book.limit(ctx, option.key, value);
        return () => book.limit(ctx, option.key, before);
      }, value === null ? copy(`${option.label} has no limit now.`, `已取消 ${option.label} 的上限。`, `${option.label} の上限をなくしました。`) : copy(`${option.label} is limited to ${show(value)} a month.`, `${option.label} 的每月上限为 ${show(value)}。`, `${option.label} の上限を月 ${show(value)} にしました。`))} />
    {editing === `c:${option.key}` ? <OptionEditor option={option} store="categories" ctx={ctx} close={() => close(`c:${option.key}`)} last={visible.length <= 1} /> : null}
  </li>;
  return <div className={styles.screen}>
    {failed ? <Stale copy={copy} retry={() => void load()} /> : null}
    <section className={styles.panel} data-tour="expense-budget">
      <header><h2>{copy("Monthly budget", "每月预算", "月の予算")}</h2><CurrencyChange key={home} data={data} ctx={ctx} /></header>
      <div className={styles.budgetTop}>
        <AmountCell key={home} label={copy("Everything you plan to spend in a month", "每月计划支出总额", "1か月に使う予定の総額")} value={data.budget} home={home} ctx={ctx} wide
          save={value => saved(async () => {
            const before = data.budget;
            await settings({ month_budget: value });
            return () => settings({ month_budget: before });
          }, value === null ? copy("Monthly budget removed.", "已取消每月预算。", "月の予算をなくしました。") : copy(`Monthly budget is ${show(value)}.`, `每月预算为 ${show(value)}。`, `月の予算を ${show(value)} にしました。`))} />
        <p className={styles.hint}>{usualTotal === null ? copy("After a full month of entries, your usual spending shows here to help you choose.", "有一整个月的记录后，这里会显示平时的支出供参考。", "1か月分の記録がたまると、ふだんの支出がここに表示され、金額を決める目安になります。")
          : copy(`You usually spend ${show(usualTotal)} a month (${usually}).`, `你平时每月支出 ${show(usualTotal)}（${usually}）。`, `ふだんの支出は月 ${show(usualTotal)} です（${usually}）。`)}
          {data.budget !== null && planned > data.budget ? ` ${copy(`Your category limits add up to ${show(planned)}, more than the budget.`, `各类别上限合计 ${show(planned)}，超过总预算。`, `カテゴリごとの上限の合計は ${show(planned)} で、予算を超えています。`)}` : ""}</p>
      </div>
      {data.alerts === null ? null : <label className={styles.check}><input type="checkbox" checked={data.alerts} onChange={e => { const next = e.target.checked; void saved(async () => { await settings({ limit_alerts: next }); return () => settings({ limit_alerts: !next }); },
        next ? copy("Limit alerts are on.", "上限提醒已开启。", "上限の通知をオンにしました。") : copy("Limit alerts are off.", "上限提醒已关闭。", "上限の通知をオフにしました。")); }} />{copy("Tell me when a category gets close to its limit", "类别接近上限时提醒我", "カテゴリが上限に近づいたら知らせる")}</label>}
    </section>
    <section className={styles.panel}>
      <header><h2>{copy("Categories and limits", "类别与上限", "カテゴリと上限")}</h2><span>{copy("Limits are optional", "上限可不设", "上限は任意です")}</span></header>
      <div className={styles.budgetHead} aria-hidden="true"><span>{copy("Category", "类别", "カテゴリ")}</span><span>{copy("This month", "本月", "今月")}</span><span>{copy("Usually", "平时", "ふだん")}</span><span>{copy("Monthly limit", "每月上限", "月の上限")}</span></div>
      <ul className={styles.budgetRows}>{visible.map(row)}</ul>
      <AddOption store="categories" ctx={ctx} label={copy("New category", "新类别", "新しいカテゴリ")} />
      {hidden.length ? <details className={styles.fold}><summary>{copy(`Hidden: ${hidden.length}`, `已隐藏：${hidden.length}`, `非表示：${hidden.length}`)}</summary><ul className={styles.budgetRows}>{hidden.map(row)}</ul></details> : null}
    </section>
    <section className={styles.panel}>
      <header><h2>{copy("Income sources", "收入来源", "収入源")}</h2></header>
      <ul className={styles.chips}>{incomes.map(option => <li key={option.key} data-hidden={option.hidden || undefined}>
        <span className={styles.budgetName}><Dot color={option.color} /><span>{option.label}</span>{option.hidden ? <small>{copy("hidden", "已隐藏", "非表示")}</small> : null}
          <button type="button" id={`edit-i:${option.key}`} className={styles.icon} aria-expanded={editing === `i:${option.key}`} aria-label={copy(`Edit ${option.label}`, `编辑 ${option.label}`, `${option.label} を編集`)} onClick={() => setEditing(editing === `i:${option.key}` ? null : `i:${option.key}`)}><Pencil size={14} aria-hidden="true" /></button></span>
        {editing === `i:${option.key}` ? <OptionEditor option={option} store="income_categories" ctx={ctx} close={() => close(`i:${option.key}`)} last={incomes.filter(o => !o.hidden).length <= 1} /> : null}</li>)}</ul>
      <AddOption store="income_categories" ctx={ctx} label={copy("New income source", "新收入来源", "新しい収入源")} />
    </section>
    {data.rules.length ? <section className={styles.panel}>
      <header><h2>{copy("Remembered shops", "记住的商家", "覚えている店")}</h2></header>
      <p className={styles.hint}>{copy("When you change how an entry is filed, the shop is remembered and later imports are filed the same way.", "修改记录的分类后会记住该商家，之后导入时按同样方式归类。", "記録の分類を変えると店を覚え、次の取り込みから同じように分類します。")}</p>
      <ul className={styles.coming}>{data.rules.map(rule => <li key={rule.id}><span className={styles.what}><b>{rule.shop}</b><small>{ruleText(rule, data, copy)}</small></span>
        <span className={styles.rowActions}><button type="button" className="om-button om-button-quiet" aria-label={copy(`Forget ${rule.shop}`, `忘记 ${rule.shop}`, `${rule.shop} を忘れる`)} onClick={() => void saved(async () => { await extensionsApi.deleteRecord(id, "category_rules", rule.id); return undefined; }, copy(`${rule.shop} is no longer remembered. Its entries stay as they are.`, `已不再记住 ${rule.shop}，原有记录不变。`, `${rule.shop} を忘れました。記録はそのままです。`))}>{copy("Forget", "忘记", "忘れる")}</button></span></li>)}</ul>
    </section> : null}
  </div>;
}

function ruleText(rule: BudgetsData["rules"][number], data: BudgetsData, copy: Ctx["copy"]) {
  if (rule.field === "kind") return rule.value === "transfer" ? copy("Transfer, not spending", "转账（不计支出）", "振替（支出に含めない）") : rule.value === "income" ? copy("Income", "收入", "収入") : copy("Spending", "支出", "支出");
  if (rule.field === "tag") return `${copy("Tag", "标签", "タグ")}: ${rule.value}`;
  return (rule.field === "income_source" ? data.incomes : data.categories).find(o => o.key === rule.value)?.label ?? rule.value;
}

/** An amount that is saved with Enter or on leaving it. Emptying it removes the amount. */
function AmountCell({ label, short, value, home, ctx, save, wide }: { label: string; short?: string; value: number | null; home: string | null; ctx: Ctx; save: (value: number | null) => Promise<boolean>; wide?: boolean }) {
  const id = useId();
  const { copy, locale } = ctx;
  const digits = digitsOf(home);
  const resting = value === null ? "" : new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(value);
  // While it is being typed the amount has no mark for thousands. A digit taken off "3,500" would leave "3,50", which reads as 3.50.
  const plain = value === null ? "" : String(value);
  const [text, setText] = useState<string | null>(null);
  const [problem, setProblem] = useState<DraftProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const [focused, setFocused] = useState(false);
  // What was typed for the amount that is on its way here. Until it arrives there is nothing more to save.
  const [sent, setSent] = useState<string | null>(null);
  const [last, setLast] = useState(value);
  // The field stays the same one when its amount changes, so the focus stays in it and so does anything typed since.
  if (last !== value) {
    setLast(value); setSent(null);
    if (text !== null && (text === sent || text === (last === null ? "" : String(last)))) setText(focused ? plain : null);
  }
  const commit = async (written = text) => {
    if (busy || written === null || written === sent) return;
    // Leaving it untouched changes nothing, even an amount with more decimals than the currency has now.
    if (written === plain) { setText(null); setProblem(null); return; }
    let next: number | null = null;
    if (written.trim()) {
      const typed = parseAmount(written, digits, home);
      if (!typed.ok) { setProblem({ field: "amount", ...typed }); return; }
      if (typed.value < 0) { setProblem({ field: "amount", problem: "number" }); return; }
      next = typed.value || null;
    }
    setProblem(null);
    if (next === value) { setText(null); return; }
    setText(written); setSent(written); setBusy(true);
    if (!await save(next)) setSent(null);
    setBusy(false);
  };
  return <span className={styles.amountCell} data-wide={wide || undefined} data-label={short}>
    <label htmlFor={id} className={wide ? undefined : styles.hidden}>{label}</label>
    <span className={styles.amountInput}><input id={id} inputMode="decimal" autoComplete="off" value={text ?? resting} placeholder={copy("None", "未设", "なし")} aria-invalid={Boolean(problem) || undefined} aria-describedby={problem ? `${id}-problem` : undefined} aria-busy={busy}
      onFocus={() => { setFocused(true); setText(current => current ?? plain); }} onChange={e => { setText(e.target.value); setProblem(null); }} onBlur={() => { setFocused(false); void commit(); }} onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); void commit(); } if (e.key === "Escape") { setText(plain); setProblem(null); } }} />
      <span aria-hidden="true">{home}</span></span>
    {problem ? <NumberProblem id={`${id}-problem`} problem={problem} unit={{ currency: home, digits }} copy={copy} locale={locale} choose={next => { document.getElementById(id)?.focus(); void commit(next); }} /> : null}
  </span>;
}

function AddOption({ store, ctx, label }: { store: Store; ctx: Ctx; label: string }) {
  const { copy } = ctx;
  const saved = useSaved(ctx);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const add = async (event: FormEvent) => {
    event.preventDefault();
    const wanted = name.trim();
    if (!wanted || busy) return;
    setBusy(true);
    if (await saved(async () => { await extensionsApi.addRecord(ctx.manifest.id, store, { name: wanted }); return undefined; }, copy(`${wanted} added.`, `已添加 ${wanted}。`, `${wanted} を追加しました。`))) setName("");
    setBusy(false);
  };
  return <form className={styles.addOption} onSubmit={add}><input value={name} maxLength={40} autoComplete="off" aria-label={label} placeholder={label} onChange={e => setName(e.target.value)} />
    <button type="submit" className="om-button om-button-secondary" disabled={busy || !name.trim()}><Plus size={14} aria-hidden="true" />{copy("Add", "添加", "追加")}</button></form>;
}

function OptionEditor({ option, store, ctx, close, last }: { option: EditableOption; store: Store; ctx: Ctx; close: () => void; last: boolean }) {
  const { copy } = ctx;
  const id = useId();
  const saved = useSaved(ctx);
  const [name, setName] = useState(option.label);
  const [color, setColor] = useState(option.color);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  // The stored row is replaced whole, so everything it says goes along with every change.
  const before = { key: option.key, name: option.name, hidden: option.hidden, color: option.color };
  const write = (data: Record<string, unknown>) => extensionsApi.addRecord(ctx.manifest.id, store, data);
  const keep = async (change: Partial<typeof before>, body: string) => {
    if (busy) return;
    setBusy(true);
    if (await saved(async () => { await write({ ...before, ...change }); return () => write(before); }, body)) close();
    setBusy(false);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const wanted = name.trim();
    if (!wanted) return;
    void keep({ name: wanted === option.label ? option.name : wanted, color }, copy(`${wanted} saved.`, `已保存 ${wanted}。`, `${wanted} を保存しました。`));
  };
  return <form className={styles.optionEditor} onSubmit={submit} onKeyDown={e => { if (e.key === "Escape" && !asking) close(); }}>
    <label htmlFor={`${id}-name`}>{copy("Name", "名称", "名前")}</label><input id={`${id}-name`} autoFocus value={name} maxLength={40} autoComplete="off" onChange={e => setName(e.target.value)} />
    <label htmlFor={`${id}-color`}>{copy("Color", "颜色", "色")}</label><input id={`${id}-color`} type="color" value={color} onChange={e => setColor(e.target.value)} />
    <button type="submit" className="om-button om-button-primary" disabled={busy || !name.trim()}>{copy("Save", "保存", "保存")}</button>
    <button type="button" className="om-button om-button-quiet" onClick={close}>{copy("Cancel", "取消", "キャンセル")}</button>
    {option.name && !option.custom ? <button type="button" className="om-button om-button-quiet" disabled={busy} onClick={() => void keep({ name: "" }, copy("The original name is back.", "已恢复原名。", "元の名前に戻しました。"))}>{copy("Use the original name", "恢复原名", "元の名前に戻す")}</button> : null}
    <button type="button" className="om-button om-button-quiet" disabled={busy || (!option.hidden && last)} onClick={() => void keep({ hidden: !option.hidden }, option.hidden ? copy(`${option.label} is offered again.`, `已重新显示 ${option.label}。`, `${option.label} をまた選べるようにしました。`) : copy(`${option.label} is hidden from the choices. Its entries stay.`, `已从选项中隐藏 ${option.label}，原有记录不变。`, `${option.label} を選択肢から外しました。記録は残ります。`))}>{option.hidden ? copy("Show", "显示", "表示する") : copy("Hide", "隐藏", "隠す")}</button>
    {option.custom && option.record ? <button type="button" className="om-button om-button-quiet" disabled={busy} onClick={() => setAsking(true)}>{copy("Delete", "删除", "削除")}</button> : null}
    <ConfirmDialog open={asking} title={copy(`Delete ${option.label}?`, `删除 ${option.label}？`, `${option.label} を削除しますか？`)} onClose={() => setAsking(false)} actions={<>
      <button type="button" className="om-button om-button-quiet" onClick={() => setAsking(false)}>{copy("Keep it", "保留", "残す")}</button>
      <button type="button" className="om-button om-button-danger" disabled={busy} onClick={() => { setAsking(false); void saved(async () => { await extensionsApi.deleteRecord(ctx.manifest.id, store, option.record!); return undefined; }, copy(`${option.label} deleted.`, `已删除 ${option.label}。`, `${option.label} を削除しました。`)); }}>{copy("Delete", "删除", "削除")}</button></>}>
      <p>{option.entries ? copy(`${option.entries === 1 ? "Its entry moves" : `Its ${option.entries} entries move`} to Other. This can't be undone. Hiding the category changes nothing in your entries.`, `其中 ${option.entries} 条记录会移到「其他」，且无法撤销。隐藏则会保持不变。`, `${option.entries} 件の記録は「その他」に移り、元に戻せません。隠すだけなら記録はそのままです。`)
        : copy("No entry uses it.", "没有记录使用它。", "使っている記録はありません。")}</p>
    </ConfirmDialog>
  </form>;
}

/** Changing the home currency always says what happens to the amounts already recorded. */
function CurrencyChange({ data, ctx }: { data: BudgetsData; ctx: Ctx }) {
  const { copy, locale } = ctx;
  const id = useId();
  const { home } = data;
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState("");
  const [mode, setMode] = useState<"convert" | "relabel" | null>(null);
  const [rate, setRate] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const valid = /^[A-Z]{3}$/.test(to) && to !== home;
  const typed = parseRate(rate), number = typed.ok ? typed.value : null;
  // Amounts that aren't entries change as well: the budget, limits and bills.
  const plain = !home || !(data.entries || data.budget !== null || Object.keys(data.limits).length || data.bills.length);
  const bills = `${data.bills.slice(0, 5).join(copy(", ", "、", "、"))}${data.bills.length > 5 ? copy(` and ${data.bills.length - 5} more`, `等 ${data.bills.length} 项`, `ほか ${data.bills.length - 5} 件`) : ""}`;
  const ready = valid && (plain || mode === "relabel" || (mode === "convert" && number !== null));
  // The user's own figures show a wrong rate at a glance, which a made-up thousand wouldn't.
  const preview = (each: number) => {
    const changes = (value: number) => [money(value, home, locale), money(value * each, to, locale)] as const;
    const [spent, becomes] = changes(data.total || 1000), budget = data.budget === null ? null : changes(data.budget);
    return [data.total ? copy(`The ${spent} you've recorded as spending becomes about ${becomes}.`, `已记录的支出 ${spent} 约合 ${becomes}。`, `これまでの支出 ${spent} は約 ${becomes} になります。`) : copy(`${spent} becomes about ${becomes}.`, `${spent} 约合 ${becomes}。`, `${spent} は約 ${becomes} になります。`),
      budget ? copy(`Your monthly budget of ${budget[0]} becomes ${budget[1]}.`, `每月预算 ${budget[0]} 将变为 ${budget[1]}。`, `月の予算 ${budget[0]} は ${budget[1]} になります。`) : "",
      copy("Original amounts are kept.", "原始金额会保留。", "元の金額も残ります。")].filter(Boolean).join(copy(" ", "", ""));
  };
  const apply = async () => {
    if (!ready || busy) return;
    setBusy(true); setFailed(false);
    try {
      await book.currency(ctx, to, !plain && mode === "convert" ? { mode, rate: number! } : { mode: "relabel" });
      announceExtensionsChanged(); setOpen(false);
      ctx.reload();
    } catch { setFailed(true); } finally { setBusy(false); }
  };
  return <span className={styles.currencyNow}>{home ? currencyLabel(home, locale) : copy("No currency yet", "尚未设置货币", "通貨は未設定")}
    <button type="button" className={styles.link} onClick={() => setOpen(true)}>{home ? copy("Change currency", "更改货币", "通貨を変更") : copy("Choose a currency", "选择货币", "通貨を選ぶ")}</button>
    <ConfirmDialog open={open} title={copy("Change your home currency", "更改本币", "基準通貨を変更")} onClose={() => { if (!busy) setOpen(false); }} actions={<>
      <button type="button" className="om-button om-button-quiet" disabled={busy} onClick={() => setOpen(false)}>{copy("Cancel", "取消", "キャンセル")}</button>
      <button type="button" className="om-button om-button-primary" disabled={!ready || busy} onClick={() => void apply()}>{busy ? copy("Changing…", "更改中…", "変更中…") : copy("Change currency", "更改货币", "通貨を変更")}</button></>}>
      <div className={styles.currencyForm}>
        <label htmlFor={`${id}-to`}>{copy("New currency", "新货币", "新しい通貨")}</label><CurrencyInput id={`${id}-to`} value={to} locale={locale} empty={copy("Choose…", "请选择…", "選択…")} onChange={setTo} />
        {plain || !valid ? null : <fieldset><legend>{!data.entries ? copy("What should happen to your budget, limits and bills?", "预算、上限和账单如何处理？", "予算・上限・定期支払いをどうしますか？") : copy(data.entries === 1 ? "What should happen to your entry?" : `What should happen to your ${data.entries} entries?`, `已有的 ${data.entries} 条记录如何处理？`, `これまでの ${data.entries} 件の記録をどうしますか？`)}</legend>
          <label className={styles.check}><input type="radio" name={`${id}-mode`} checked={mode === "convert"} onChange={() => setMode("convert")} />{copy(`Convert the amounts from ${home} to ${to}`, `从 ${home} 换算为 ${to}`, `${home} から ${to} に換算する`)}</label>
          {mode === "convert" ? <div className={styles.rate}><RateField id={`${id}-rate`} from={home!} to={to} text={rate} set={setRate} copy={copy} preview={preview} hint={copy("Budget and limits are converted too.", "预算和上限也会一并换算。", "予算と上限も換算します。")} /></div> : null}
          <label className={styles.check}><input type="radio" name={`${id}-mode`} checked={mode === "relabel"} onChange={() => setMode("relabel")} />{copy(`Keep the numbers. They were ${to} all along`, `数字不变，它们本来就是 ${to}`, `数字はそのまま（もともと ${to} だった）`)}</label>
          {mode === "relabel" && data.bills.length ? <p className={styles.hint}>{copy(`These bills change to ${to} too: ${bills}. If one is charged in ${home}, set its currency again under Recurring bills.`, `以下账单也会改为 ${to}：${bills}。如果其中有以 ${home} 收费的，请在「固定账单」中重新设置货币。`, `次の定期支払いも ${to} になります：${bills}。${home} で請求されるものは、「定期支払い」で通貨を設定し直してください。`)}</p> : null}
        </fieldset>}
        {failed ? <p role="alert" className={styles.problem}>{copy("The change didn't finish. Try again with the same choices; nothing is converted twice.", "更改未完成。请用相同选项重试，不会重复换算。", "変更が完了しませんでした。同じ内容でもう一度お試しください。二重に換算されることはありません。")}</p> : null}
      </div>
    </ConfirmDialog></span>;
}
