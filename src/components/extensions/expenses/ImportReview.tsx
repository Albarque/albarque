"use client";
import { useEffect, useId, useRef, useState } from "react";
import { TriangleAlert } from "lucide-react";
import { useOptionalToast } from "@/components/primitives/Toast";
import { digitsOf, sumMoney, type EntryKind } from "@/lib/extensions/expense-book";
import { ENCODINGS, readStatement, type Doubt, type Encoding, type Reading, type StatementSkip } from "@/lib/extensions/statement";
import type { ImportData } from "@/lib/server/extensions/expense-book";
import { announceExtensionsChanged } from "../extensions-client";
import { CurrencyOptions } from "../MoneyBlocks";
import { book, type Ctx } from "./client";
import { useDelete } from "./EntryList";
import { Dot } from "./EntryFields";
import { fullDay, money } from "./format";
import { asksCurrency, currentReview, fileLines, isFixed, pickColumn, rereadStatement, SHOWN, updateReview, type Line, type Review } from "./import-review";
import styles from "./expenses.module.css";

const PART = 100;

/** Every line of a statement before any of it is saved, with the settings it was read by. */
export function ImportReview({ review, encode, data, ctx, done, cancel }: { review: Review; encode: (encoding: Encoding) => void; data: ImportData; ctx: Ctx; done: () => void; cancel: () => void }) {
  const { copy, locale } = ctx;
  const { toast } = useOptionalToast();
  const { offer } = useDelete(ctx);
  const unitId = useId();
  const { home } = data;
  const { id, lines, skipped, checking, trouble, busy: saving, only, limit, sent, columns, doubts } = review;
  const change = (next: Parameters<typeof updateReview>[1]) => updateReview(id, next);
  // What is saved was read one way, so the rest is read the same way.
  const settled = saving || sent.size > 0 || review.trying.size > 0;
  /** A line names its currency even when that is the home currency, which can change while a review is open or being saved. */
  const sendable = (row: Pick<Line, "line" | "date" | "amount" | "merchant" | "kind" | "currency" | "unsure">) =>
    ({ line: row.line, date: row.date, amount: row.amount, merchant: row.merchant, kind: row.kind, currency: row.currency, ...(row.unsure ? { unsure: true } : {}) });

  const check = async () => {
    const { turn } = review, unit = review.currency || home;
    const result = readStatement(review.table, columns, review.reading, unit);
    change({ skipped: result.skipped, trouble: null, limit: SHOWN, only: false, ...(result.rows.length ? { checking: true } : { lines: [] }) });
    if (!result.rows.length) return;
    const read = result.rows.map(row => ({ ...row, currency: row.currency ?? unit, merchant: row.merchant || copy("No description", "无摘要", "摘要なし"), unnamed: !row.merchant }));
    try {
      const { rows } = await book.check(ctx, read.map(sendable));
      const found = read.map((row, i): Line => ({ ...row, kind: rows[i].kind, category: rows[i].category, repeat: rows[i].repeat, include: !rows[i].repeat, asked: Boolean(row.unsure) }));
      // The home currency can change while the review is open. The file stays in the one it was checked in.
      change(now => now.turn === turn ? { lines: found, checking: false, currency: unit ?? "" } : {});
    } catch { change(now => now.turn === turn ? { trouble: "check", checking: false } : {}); }
  };

  // Something in it may have been recorded by hand, or deleted again, while another tab was open.
  const returning = useRef(lines?.length && !settled ? { turn: review.turn, rows: lines.map(sendable) } : null);
  useEffect(() => {
    const before = returning.current;
    returning.current = null;
    if (!before) return;
    void book.check(ctx, before.rows).then(({ rows }) => updateReview(id, now => now.turn !== before.turn || now.sent.size || now.trying.size || !now.lines ? {}
      : { lines: now.lines.map((line, i) => Boolean(rows[i].repeat) !== Boolean(line.repeat) ? { ...line, repeat: rows[i].repeat, include: !rows[i].repeat } : line) }), () => undefined);
  }, [ctx, id]);

  const edit = (line: number, patch: Partial<Line>) => change(now => ({ lines: now.lines && now.lines.map(row => row.line === line ? { ...row, ...patch } : row) }));
  const chosen = lines?.filter(row => row.include) ?? [];
  const saved = chosen.filter(row => sent.has(row.line)).length;
  const undecided = chosen.filter(row => row.unsure).length;
  const save = async () => {
    if (currentReview(id)?.busy || !chosen.length || undecided) return;
    const at = review.at ?? new Date().toISOString();
    change({ trouble: null, busy: true, at });
    const kept = new Set(sent), known = new Set(data.categories.map(o => o.key));
    try {
      for (let left = chosen.filter(row => !kept.has(row.line)); left.length; left = left.slice(PART)) {
        const part = left.slice(0, PART);
        change({ trying: new Set(part.map(row => row.line)) });
        await book.save(ctx, { import: id, file: review.name, at, rows: part.map(row => ({ ...sendable(row), category: row.category && known.has(row.category) ? row.category : null })) });
        for (const { line } of part) kept.add(line);
        change({ sent: new Set(kept) });
      }
      const count = kept.size;
      announceExtensionsChanged();
      toast({ tone: "success", durationMs: 12_000, body: copy(`${count === 1 ? "1 entry" : `${count} entries`} added from ${review.name}.`, `已从 ${review.name} 添加 ${count} 条记录。`, `${review.name} から ${count} 件を追加しました。`),
        actions: [{ label: copy("Undo", "撤销", "元に戻す"), onClick: () => void book.undoImport(ctx, id).then(({ undo, count }) => { announceExtensionsChanged();
          offer(undo, copy(count === 1 ? "1 entry removed." : `${count} entries removed.`, `已移除 ${count} 条记录。`, `${count} 件を取り除きました。`)); }, () => toast({ tone: "error", body: copy("The import couldn't be undone here. Use Undo import in the list.", "无法在此撤销，请使用列表中的“撤销导入”。", "ここでは取り消せませんでした。一覧の「取り込みを取り消す」をお使いください。") })) }] });
      done();
    } catch { change({ trouble: "save", busy: false }); announceExtensionsChanged(); }
  };

  const repeats = lines?.filter(row => row.repeat) ?? [], asked = lines?.filter(row => row.asked && !row.repeat) ?? [], fresh = lines?.filter(row => !row.repeat && !row.asked) ?? [];
  const open = fresh.filter(row => row.kind === "spend" && !row.category);
  const listed = only ? open : fresh;
  const totals = (kind: EntryKind) => sumMoney(chosen.filter(row => !row.unsure && row.kind === kind && (!row.currency || row.currency === home)).map(row => row.amount), digitsOf(home));
  const foreign = chosen.filter(row => row.currency && row.currency !== home).length;
  const table = (rows: Line[]) => <ul className={styles.lines}>{rows.map(row => <LineRow key={row.line} row={row} home={home} data={data} ctx={ctx} locked={saving || isFixed(review, row.line)}
    include={include => edit(row.line, { include })} file={(kind, category) => change(now => fileLines(now, row, kind, category))} />)}</ul>;
  const unclear = asksCurrency(review, home), ready = !doubts.length && !unclear && /^([A-Z]{3})?$/.test(review.currency), shown = unclear ? "" : review.currency || home || "";
  return <div className={styles.screen}>
    <section className={styles.panel} aria-busy={checking || saving} data-tour="expense-import">
      <header><h2>{review.name}</h2><button type="button" className={styles.link} disabled={saving} onClick={cancel}>{copy("Choose another file", "选择其他文件", "別のファイルを選ぶ")}</button></header>
      <Settings review={review} encode={encode} data={data} ctx={ctx} disabled={settled} ask={doubts.length > 0 || (lines !== null && !lines.length)} />
      <div className={`${styles.rate} ${styles.statementUnit}`}><label htmlFor={unitId}>{columns.currency >= 0 ? copy("Currency when a line has none", "未注明货币的行使用", "通貨の記載がない行の通貨") : copy("Statement currency", "账单货币", "明細の通貨")}</label>
        <select id={unitId} value={shown} disabled={settled} aria-invalid={unclear || undefined} aria-describedby={unclear ? `${unitId}-open` : undefined} onChange={e => { const currency = e.target.value; if (currency) change(now => rereadStatement(now, { currency }, data)); }}>
          {shown ? null : <option value="">{copy("Choose…", "请选择…", "選択…")}</option>}<CurrencyOptions value={shown} locale={locale} /></select>
        {unclear ? <p id={`${unitId}-open`} className={styles.verdict} data-tone="watch"><TriangleAlert size={16} aria-hidden="true" /><span>{copy("The file doesn't say clearly which currency its amounts are in. Choose it.", "文件没有明确说明金额使用哪种货币，请选择。", "どの通貨の金額か、ファイルからははっきり分かりません。通貨を選んでください。")}</span></p> : null}</div>
      {lines === null ? <div className={styles.actions}>
        <button type="button" className="om-button om-button-primary" disabled={checking || !ready} onClick={() => void check()}>{checking ? copy("Checking…", "检查中…", "確認中…") : copy("Check the entries", "检查记录", "内容を確認")}</button>
        <span className={styles.hint}>{doubts.length || unclear ? copy("Answer what is marked above first. Nothing is saved yet.", "请先回答上方标出的问题。此时尚未保存任何内容。", "先に上の印のついた項目を選んでください。まだ何も保存されません。") : copy("Nothing is saved yet.", "此时尚未保存任何内容。", "まだ何も保存されません。")}</span></div> : null}
      {trouble === "check" ? <p role="alert" className={styles.problem}>{copy("The entries couldn't be checked. Try again.", "无法检查记录，请重试。", "内容を確認できませんでした。もう一度お試しください。")}</p> : null}
    </section>
    {lines ? <>
      {skipped.length ? <section className={styles.panel}><header><h2>{copy(skipped.length === 1 ? "1 line left out" : `${skipped.length} lines left out`, `${skipped.length} 行未读取`, `除外した行：${skipped.length}`)}</h2></header>
        <details className={styles.fold}><summary>{copy("Why these lines were left out", "这些行未导入的原因", "読み取らなかった理由")}</summary>
          <ul className={styles.skips}>{skipped.slice(0, 200).map(s => <li key={s.line}><b>{copy(`Line ${s.line}`, `第 ${s.line} 行`, `${s.line} 行目`)}</b> {skipText(s.reason, copy)} <code>{s.text}</code></li>)}</ul></details></section> : null}
      {asked.length ? <section className={styles.panel}><header><h2>{copy(`Spent or received? ${asked.length}`, `支出还是收入？${asked.length}`, `支出か収入か：${asked.length}`)}</h2></header>
        <p className={styles.hint}>{copy("The file doesn't say which way this money went. Choose for each line, or untick it.", "文件没有说明这些款项是付出还是收到。请逐行选择，或取消勾选。", "このお金が出たのか入ったのか、ファイルからは分かりません。行ごとに選ぶか、チェックを外してください。")}</p>
        {table(asked)}</section> : null}
      {repeats.length ? <section className={styles.panel}><header><h2>{copy(`Already recorded: ${repeats.length}`, `可能已记录：${repeats.length}`, `記録済みと思われるもの：${repeats.length}`)}</h2></header>
        <p className={styles.hint}>{copy("These match entries you have, so they are left out. Tick one to add it anyway.", "这些与已有记录相符，因此不会导入。如需添加，请勾选。", "すでにある記録と一致するため除外しています。追加する場合はチェックしてください。")}</p>
        {table(repeats)}</section> : null}
      <section className={styles.panel}><header><h2>{copy(`New: ${fresh.length}`, `新记录：${fresh.length}`, `新しい記録：${fresh.length}`)}</h2>
        {open.length ? <label className={styles.check}><input type="checkbox" checked={only} onChange={e => change({ only: e.target.checked, limit: SHOWN })} />{copy(`Only without a category (${open.length})`, `仅显示未分类（${open.length}）`, `カテゴリなしのみ（${open.length}）`)}</label> : null}</header>
        {fresh.length ? <p className={styles.hint}>{copy("A category you choose is used for every line from the same shop.", "选择的类别会应用到同一商家的所有行。", "選んだカテゴリは同じ店のすべての行に使われます。")}</p> : <p className={styles.none}>{!lines.length ? copy("No entries could be read. Check the columns above.", "没有读取到记录，请检查上方的列设置。", "記録を読み取れませんでした。上の列の設定を確認してください。")
          : asked.length ? copy("Nothing else is new.", "没有其他新记录。", "ほかに新しい記録はありません。") : copy("Everything in this file is already recorded.", "文件中的内容都已记录。", "このファイルの内容はすべて記録済みです。")}</p>}
        {table(listed.slice(0, limit))}
        {listed.length > limit ? <button type="button" className="om-button om-button-secondary" onClick={() => change({ limit: limit + 500 })}>{copy(`Show more (${limit} of ${listed.length} shown)`, `显示更多（已显示 ${limit}/${listed.length}）`, `さらに表示（${listed.length}件中${limit}件）`)}</button> : null}</section>
      <div className={styles.saveBar}>
        <p aria-live="polite">{saving ? copy(`Saving ${saved} of ${chosen.length}…`, `正在保存 ${saved}/${chosen.length}…`, `保存中 ${saved}/${chosen.length}…`) : [
          totals("spend") ? copy(`${money(totals("spend"), home, locale)} spending`, `支出 ${money(totals("spend"), home, locale)}`, `支出 ${money(totals("spend"), home, locale)}`) : null,
          totals("income") ? copy(`${money(totals("income"), home, locale)} income`, `收入 ${money(totals("income"), home, locale)}`, `収入 ${money(totals("income"), home, locale)}`) : null,
          totals("transfer") ? copy(`${money(totals("transfer"), home, locale)} transfers, not counted`, `转账 ${money(totals("transfer"), home, locale)}（不计入）`, `振替 ${money(totals("transfer"), home, locale)}（合計外）`) : null,
          foreign ? copy(`${foreign} in other currencies`, `其他货币 ${foreign} 条`, `ほかの通貨 ${foreign} 件`) : null,
          undecided ? copy(`${undecided} to choose first`, `还有 ${undecided} 条待选择`, `未選択 ${undecided} 件`) : null].filter(Boolean).join(" · ")}</p>
        {trouble === "save" ? <p role="alert" className={styles.problem}>{copy(`${saved} of ${chosen.length} saved so far. Continue to save the rest; nothing is added twice.`, `已保存 ${saved}/${chosen.length} 条。继续即可保存其余部分，不会重复添加。`, `${chosen.length} 件中 ${saved} 件を保存しました。続けると残りを保存します。二重には追加されません。`)}</p> : null}
        {trouble === "save" ? null : <button type="button" className="om-button om-button-quiet" disabled={saving} onClick={cancel}>{copy("Cancel", "取消", "キャンセル")}</button>}
        <button type="button" className="om-button om-button-primary" disabled={saving || !chosen.length || undecided > 0} onClick={() => void save()}>{trouble === "save" ? copy("Continue saving", "继续保存", "続けて保存") : copy(chosen.length === 1 ? "Add 1 entry" : `Add ${chosen.length} entries`, `添加 ${chosen.length} 条记录`, `${chosen.length} 件を追加`)}</button>
      </div>
    </> : null}
  </div>;
}

function LineRow({ row, home, data, ctx, locked, include, file }: { locked: boolean; row: Line; home: string | null; data: ImportData; ctx: Ctx; include: (on: boolean) => void; file: (kind: EntryKind, category: string | null) => void }) {
  const { copy, locale } = ctx;
  const value = row.unsure ? "" : row.kind === "spend" ? `spend:${row.category ?? ""}` : row.kind;
  const sum = money(row.amount, row.currency ?? home, locale);
  const note = row.repeat ? row.repeat.sure ? copy(`You have ${row.repeat.merchant}, ${fullDay(row.repeat.date, locale)}`, `已有 ${row.repeat.merchant}，${fullDay(row.repeat.date, locale)}`, `記録済み：${row.repeat.merchant}、${fullDay(row.repeat.date, locale)}`)
    : copy(`Same day and amount as ${row.repeat.merchant}`, `与 ${row.repeat.merchant} 同日同额`, `${row.repeat.merchant} と同じ日・同じ金額`)
    : row.unnamed ? copy(`Line ${row.line} of the file has no description`, `文件第 ${row.line} 行没有摘要`, `ファイルの ${row.line} 行目には摘要がありません`)
    : row.kind === "spend" && row.amount < 0 ? copy("Money back, taken off your spending", "退款，会从支出中扣除", "返金（支出から差し引きます）") : null;
  return <li data-off={!row.include || undefined}>
    <input type="checkbox" checked={row.include} disabled={locked} aria-label={copy(`Add ${row.merchant}, ${sum}`, `添加 ${row.merchant}，${sum}`, `${row.merchant}（${sum}）を追加`)} onChange={e => include(e.target.checked)} />
    <span className={styles.when}>{fullDay(row.date, locale)}</span>
    <span className={styles.what}><b>{row.merchant}</b>{note ? <small>{note}</small> : null}</span>
    <span className={styles.selectWithDot}><Dot color={row.kind === "spend" && row.category ? data.categories.find(o => o.key === row.category)?.color ?? "var(--line-strong)" : "var(--line-strong)"} />
      <select aria-label={copy(`Category of ${row.merchant}`, `${row.merchant} 的类别`, `${row.merchant} のカテゴリ`)} value={value} disabled={!row.include || locked} aria-invalid={(row.include && row.unsure) || undefined}
        onChange={e => { const next = e.target.value; if (next.startsWith("spend:")) file("spend", next.slice(6) || null); else if (next) file(next as EntryKind, null); }}>
        {row.unsure ? <option value="">{copy("Choose…", "请选择…", "選択…")}</option> : null}
        <option value="spend:">{copy("Spending, no category", "支出，未分类", "支出（カテゴリなし）")}</option>
        {data.categories.filter(o => !o.hidden || o.key === row.category).map(o => <option key={o.key} value={`spend:${o.key}`}>{o.label}</option>)}
        <option value="income">{copy("Income", "收入", "収入")}</option>
        <option value="transfer">{copy("Transfer, not spending", "转账（不计支出）", "振替（支出に含めない）")}</option>
      </select></span>
    <span className={styles.sum}>{row.kind === "income" ? "+" : ""}{sum}</span>
  </li>;
}

function skipText(reason: StatementSkip["reason"], copy: Ctx["copy"]) {
  switch (reason) {
    case "date": return copy("no date", "无日期", "日付なし");
    case "amount": return copy("no amount", "无金额", "金額なし");
    case "balance": return copy("a balance, not a payment", "余额，不是付款", "残高であり、支払いではありません");
    case "state": return copy("the bank says it didn't go through", "银行标注为未完成", "銀行側で成立していません");
    case "cells": return copy("commas split it into more cells than there are columns", "被逗号拆成了比列数更多的单元格", "カンマで区切られ、列の数より多く分かれています");
    case "table": return copy("in another table with different columns", "在列不同的另一张表中", "列が異なる別の表にあります");
    case "currency": return copy("its currency isn't known", "无法识别货币", "通貨が分かりません");
  }
}

function doubtText(doubt: Doubt, copy: Ctx["copy"]) {
  switch (doubt) {
    case "date": return copy("Choose the column with the date.", "请选择日期所在的列。", "日付の列を選んでください。");
    case "merchant": return copy("Choose the column with the shop or description.", "请选择商家或摘要所在的列。", "店名または摘要の列を選んでください。");
    case "amount": return copy("The file doesn't say clearly which column is the amount. Choose it, or the two columns for money out and money in.", "文件没有明确说明哪一列是金额。请选择该列，或分别选择支出和收入两列。", "どの列が金額か、ファイルからははっきり分かりません。金額の列、または出金と入金の2列を選んでください。");
    case "order": return copy("The dates could be day first or month first. Choose how they are written.", "日期可能是日在前或月在前。请选择写法。", "日付の並びが「日→月」か「月→日」か判断できません。並びを選んでください。");
    case "spending": return copy("It isn't clear which amounts are purchases. Choose how the file writes them.", "无法确定哪些金额是消费。请选择文件的写法。", "どの金額が購入か判断できません。ファイルでの書き方を選んでください。");
    case "account": return copy("Some lines are money coming in. Choose whether this is a bank account or a card.", "有些行是收到的款项。请选择这是银行账户还是信用卡。", "入金の行があります。銀行口座かカードかを選んでください。");
  }
}

function Settings({ review, encode, data, ctx, disabled, ask }: { review: Review; encode: (encoding: Encoding) => void; data: ImportData; ctx: Ctx; disabled: boolean; /** Something has to be looked at here before going on. */ ask: boolean }) {
  const { copy } = ctx;
  const id = useId();
  const { columns, reading, table, doubts } = review;
  const [shown, setShown] = useState(ask), [asking, setAsking] = useState(ask);
  // It opens when there is something to answer, and stays open once that is answered.
  if (asking !== ask) { setAsking(ask); if (ask) setShown(true); }
  const width = Math.max(...table.slice(0, 50).map(r => r.length));
  const names = Array.from({ length: width }, (_, i) => (columns.header >= 0 ? table[columns.header]?.[i]?.trim() : "") || copy(`Column ${i + 1}`, `第 ${i + 1} 列`, `${i + 1} 列目`));
  const marks = (doubt: Doubt) => doubts.includes(doubt) ? { "aria-invalid": true, "aria-describedby": `${id}-${doubt}` } as const : {};
  const pick = (name: Parameters<typeof pickColumn>[1], label: string, optional: boolean) => <div className={styles.field}><label htmlFor={`${id}-pick-${name}`}>{label}</label>
    <select id={`${id}-pick-${name}`} value={columns[name]} {...marks(name === "date" || name === "merchant" ? name : "amount")} {...(name === "currency" ? { "aria-invalid": undefined, "aria-describedby": undefined } : {})}
      onChange={e => { const index = Number(e.target.value); updateReview(review.id, now => pickColumn(now, name, index, data)); }}>
      <option value={-1}>{optional ? copy("None", "无", "なし") : copy("Choose…", "请选择…", "選択…")}</option>{names.map((n, i) => <option key={i} value={i}>{n}</option>)}</select></div>;
  /** A setting the file leaves open has no value until the user gives it one. */
  const choose = <K extends keyof Reading>(name: K, doubt: Doubt | null, label: string, options: [Reading[K], string][]) => <div className={styles.field}><label htmlFor={`${id}-set-${name}`}>{label}</label>
    <select id={`${id}-set-${name}`} value={doubt && doubts.includes(doubt) ? "" : reading[name]} {...(doubt ? marks(doubt) : {})} onChange={e => { const value = e.target.value; if (value) updateReview(review.id, now => rereadStatement(now, { chosen: { [name]: value } }, data)); }}>
      {doubt && doubts.includes(doubt) ? <option value="">{copy("Choose…", "请选择…", "選択…")}</option> : null}{options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select></div>;
  const encodings: Record<Encoding, string> = {
    "utf-8": "Unicode (UTF-8)", shift_jis: copy("Japanese (Shift_JIS)", "日文 (Shift_JIS)", "日本語 (Shift_JIS)"), gb18030: copy("Simplified Chinese (GB18030)", "简体中文 (GB18030)", "簡体字中国語 (GB18030)"),
    big5: copy("Traditional Chinese (Big5)", "繁体中文 (Big5)", "繁体字中国語 (Big5)"), "euc-kr": copy("Korean (EUC-KR)", "韩文 (EUC-KR)", "韓国語 (EUC-KR)"), "windows-1252": copy("Western European", "西欧语言", "西ヨーロッパ言語"),
    "utf-16le": "Unicode (UTF-16 LE)", "utf-16be": "Unicode (UTF-16 BE)",
  };
  const start = Math.max(0, columns.header);
  return <details className={styles.fold} open={shown} onToggle={e => setShown(e.currentTarget.open)}><summary>{copy("How this file is read", "文件的读取方式", "このファイルの読み取り方")}</summary>
    {doubts.length ? <ul className={styles.doubts}>{doubts.map(doubt => <li key={doubt} id={`${id}-${doubt}`} className={styles.verdict} data-tone="watch"><TriangleAlert size={16} aria-hidden="true" /><span>{doubtText(doubt, copy)}</span></li>)}</ul> : null}
    <fieldset className={styles.fields} disabled={disabled}>
      {pick("date", copy("Date", "日期", "日付"), false)}{pick("merchant", copy("Shop or description", "商家或摘要", "店名・摘要"), false)}
      {pick("amount", copy("Amount", "金额", "金額"), true)}{pick("debit", copy("Money out", "支出金额", "出金"), true)}{pick("credit", copy("Money in", "收入金额", "入金"), true)}{pick("currency", copy("Currency", "货币", "通貨"), true)}
      {choose("order", "order", copy("Dates are written", "日期顺序", "日付の並び"), [["ymd", copy("Year, month, day", "年 月 日", "年・月・日")], ["dmy", copy("Day, month, year", "日 月 年", "日・月・年")], ["mdy", copy("Month, day, year", "月 日 年", "月・日・年")]])}
      {choose("decimal", null, copy("Decimals after", "小数点", "小数点"), [[".", copy("a point, 12.50", "点 12.50", "ピリオド 12.50")], [",", copy("a comma, 12,50", "逗号 12,50", "カンマ 12,50")]])}
      {columns.amount >= 0 && review.signs ? choose("spending", "spending", copy("Purchases are", "消费显示为", "購入の符号"), [["positive", copy("positive numbers", "正数", "プラスの数")], ["negative", copy("negative numbers", "负数", "マイナスの数")]]) : null}
      {columns.amount >= 0 || columns.credit >= 0 || doubts.includes("account") ? choose("account", "account", copy("This statement is from", "账单来自", "この明細は"), [["bank", copy("a bank account; money in is income", "银行账户，收到的款项算收入", "銀行口座（入金は収入）")], ["card", copy("a card; money in is a refund", "信用卡，收到的款项算退款", "カード（入金は返金）")]]) : null}
      <div className={styles.field}><label htmlFor={`${id}-encoding`}>{copy("Text encoding", "文字编码", "文字コード")}</label><select id={`${id}-encoding`} value={review.encoding} onChange={e => encode(e.target.value as Encoding)}>{ENCODINGS.map(e => <option key={e} value={e}>{encodings[e]}</option>)}</select></div>
    </fieldset>
    <div className={styles.sample} tabIndex={0} role="region" aria-label={copy("First lines of the file", "文件前几行", "ファイルの最初の行")}><table><tbody>{table.slice(start, start + 5).map((r, i) => <tr key={i}>{Array.from({ length: width }, (_, c) => i === 0 && columns.header >= 0 ? <th key={c}>{r[c]}</th> : <td key={c}>{r[c]}</td>)}</tr>)}</tbody></table></div>
  </details>;
}
