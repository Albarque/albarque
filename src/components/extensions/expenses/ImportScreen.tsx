"use client";
import { useId, useRef, useState, type DragEvent } from "react";
import { FileUp } from "lucide-react";
import { useOptionalToast } from "@/components/primitives/Toast";
import { digitsOf, sumMoney, type EntryKind } from "@/lib/extensions/expense-book";
import {
  decodeStatement, detectColumns, detectReading, ENCODINGS, fileProblem, parseTable, readStatement, STATEMENT_ROWS,
  type Columns, type Encoding, type FileProblem, type Reading, type StatementRow, type StatementSkip,
} from "@/lib/extensions/statement";
import { matchText } from "@/lib/extensions/records";
import type { ImportData, StatementCheck } from "@/lib/server/extensions/expense-book";
import { announceExtensionsChanged, useGo } from "../extensions-client";
import { CurrencyInput } from "../MoneyBlocks";
import { book, newKey, openView, useScreen, type Ctx } from "./client";
import { useDelete } from "./EntryList";
import { Dot } from "./EntryFields";
import { fullDay, money } from "./format";
import { Stale } from "./MonthScreen";
import styles from "./expenses.module.css";

type Loaded = { name: string; bytes: Uint8Array; encoding: Encoding; table: string[][]; columns: Columns; ready: boolean; reading: Reading; sure: boolean; /** Empty for the home currency. */ currency: string };
type Line = StatementRow & { include: boolean; category: string | null; repeat: StatementCheck[number]["repeat"] };
const PART = 100, SHOWN = 150;
const always = () => undefined;
const NONE: Columns = { header: -1, date: -1, merchant: -1, amount: -1, debit: -1, credit: -1, currency: -1, direction: -1 };
const complete = (c: Columns) => c.date >= 0 && c.merchant >= 0 && (c.amount >= 0 || c.debit >= 0 || c.credit >= 0);

export function ImportScreen({ initial, ctx }: { initial: ImportData; ctx: Ctx }) {
  const { copy, locale } = ctx;
  const go = useGo();
  const { data, failed, load } = useScreen<ImportData>(ctx, initial, always);
  const { offer } = useDelete(ctx);
  const [file, setFile] = useState<Loaded | null>(null);
  const [problem, setProblem] = useState<FileProblem | "rows" | "read" | null>(null);
  const [over, setOver] = useState(false);
  const [undoing, setUndoing] = useState<string | null>(null);
  const [undoFailed, setUndoFailed] = useState(false);
  const picker = useRef<HTMLInputElement>(null);

  const read = (name: string, bytes: Uint8Array, encoding?: Encoding) => {
    const decoded = decodeStatement(bytes, encoding);
    const table = parseTable(decoded.text);
    if (table.length > STATEMENT_ROWS) { setProblem("rows"); return; }
    if (table.length < 1) { setProblem("empty"); return; }
    if (!encoding && table.every(row => row.length < 2)) { setProblem("binary"); return; }
    const columns = detectColumns(table);
    const { sureOfDates, ...reading } = detectReading(table, columns ?? NONE, data.today);
    setProblem(null);
    setFile({ name, bytes, encoding: decoded.encoding, table, columns: columns ?? NONE, ready: columns !== null, reading, sure: sureOfDates, currency: file?.currency ?? "" });
  };
  const open = async (chosen: File | undefined) => {
    if (!chosen) return;
    setFile(null);
    try {
      const bytes = new Uint8Array(await chosen.arrayBuffer());
      const trouble = fileProblem(bytes);
      if (trouble) { setProblem(trouble); return; }
      read(chosen.name, bytes);
    } catch { setProblem("read"); }
  };
  const drop = (event: DragEvent) => { event.preventDefault(); setOver(false); void open(event.dataTransfer.files[0]); };
  const undo = async (id: string, name: string) => {
    if (undoing) return;
    setUndoing(id); setUndoFailed(false);
    try {
      const { undo: token, count } = await book.undoImport(ctx, id);
      announceExtensionsChanged();
      offer(token, copy(`${count === 1 ? "1 entry" : `${count} entries`} from ${name} removed.`, `已移除来自 ${name} 的 ${count} 条记录。`, `${name} から取り込んだ ${count} 件を取り除きました。`));
    } catch { setUndoFailed(true); } finally { setUndoing(null); }
  };

  if (file) return <Review key={`${file.name}:${file.bytes.length}`} file={file} setFile={setFile} encode={encoding => read(file.name, file.bytes, encoding)} data={data} ctx={ctx}
    done={() => { setFile(null); void load(); }} cancel={() => setFile(null)} />;
  return <div className={styles.screen}>
    {failed ? <Stale copy={copy} retry={() => void load()} /> : null}
    <section className={styles.panel} data-tour="expense-import">
      <header><h2>{copy("Bring in a statement", "导入账单", "明細を取り込む")}</h2></header>
      <div className={styles.drop} data-over={over || undefined} onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={drop}>
        <FileUp size={22} aria-hidden="true" />
        <p>{copy("Drop a CSV file from your bank or card here, or choose one.", "将银行或信用卡的 CSV 文件拖到这里，或选择文件。", "銀行やカードの CSV ファイルをここにドロップするか、選んでください。")}</p>
        <button type="button" className="om-button om-button-primary" onClick={() => picker.current?.click()}>{copy("Choose a file", "选择文件", "ファイルを選ぶ")}</button>
        <input ref={picker} type="file" hidden accept=".csv,.tsv,.txt,text/csv,text/plain,text/tab-separated-values" onChange={e => { void open(e.target.files?.[0]); e.target.value = ""; }} />
        <small>{copy("You check every line before anything is saved, and can undo the import afterwards. The file is read on this device.", "保存前可以逐条检查，之后也可以撤销导入。文件只在这台设备上读取。", "保存する前にすべての行を確認でき、あとから取り消せます。ファイルはこの端末上で読み取ります。")}</small>
      </div>
      {problem ? <p role="alert" className={styles.problem}>{fileText(problem, copy)}</p> : null}
    </section>
    {data.imports.length ? <section className={styles.panel}>
      <header><h2>{copy("Imported statements", "已导入的账单", "取り込んだ明細")}</h2><button type="button" className={styles.link} onClick={() => openView("month", go)}>{copy("See the entries by month", "按月查看记录", "月ごとの記録を見る")}</button></header>
      <ul className={styles.coming}>{data.imports.map(item => <li key={item.id}>
        <span className={styles.what}><b>{item.file || copy("Statement", "账单", "明細")}</b><small>{[
          copy(item.count === 1 ? "1 entry" : `${item.count} entries`, `${item.count} 条记录`, `${item.count} 件`), item.from === item.to ? fullDay(item.from, locale) : `${fullDay(item.from, locale)} – ${fullDay(item.to, locale)}`,
          item.edited ? copy(`${item.edited} edited since`, `之后修改过 ${item.edited} 条`, `あとから ${item.edited} 件を編集`) : null].filter(Boolean).join(" · ")}</small></span>
        <span className={styles.sum}>{money(item.spent, data.home, locale)}</span>
        <span className={styles.rowActions}><button type="button" className="om-button om-button-quiet" disabled={undoing !== null} aria-label={copy(`Undo the import of ${item.file}`, `撤销导入 ${item.file}`, `${item.file} の取り込みを取り消す`)} onClick={() => void undo(item.id, item.file)}>{copy("Undo import", "撤销导入", "取り込みを取り消す")}</button></span>
      </li>)}</ul>
      {undoFailed ? <p role="alert" className={styles.problem}>{copy("The import couldn't be undone. Try again.", "无法撤销导入，请重试。", "取り込みを取り消せませんでした。もう一度お試しください。")}</p> : null}
    </section> : null}
  </div>;
}

function fileText(problem: FileProblem | "rows" | "read", copy: Ctx["copy"]) {
  const csv = copy("Your bank's website usually offers the same statement as CSV.", "银行网站通常也提供同一账单的 CSV 下载。", "銀行のサイトでは同じ明細を CSV でも取得できることが多いです。");
  switch (problem) {
    case "empty": return copy("This file is empty.", "这个文件是空的。", "このファイルは空です。");
    case "large": return copy("This file is over 5 MB. Download a shorter period and import it in parts.", "文件超过 5 MB。请下载较短时间段的账单，分次导入。", "ファイルが 5 MB を超えています。期間を短くして分けて取り込んでください。");
    case "rows": return copy(`This file has more than ${STATEMENT_ROWS.toLocaleString("en")} lines. Download a shorter period and import it in parts.`, `文件超过 ${STATEMENT_ROWS} 行。请下载较短时间段的账单，分次导入。`, `${STATEMENT_ROWS} 行を超えています。期間を短くして分けて取り込んでください。`);
    case "pdf": return `${copy("This is a PDF, which can't be read here.", "这是 PDF 文件，这里无法读取。", "PDF はここでは読み取れません。")} ${csv}`;
    case "pdf-locked": return `${copy("This PDF is locked with a password, and PDFs can't be read here anyway.", "这个 PDF 设有密码，而且这里无法读取 PDF。", "この PDF はパスワードで保護されています。また、PDF はここでは読み取れません。")} ${csv}`;
    case "excel": return copy("This is an Excel workbook. Open it, choose Save As, pick CSV UTF-8, and import that file.", "这是 Excel 工作簿。请打开后选择“另存为”CSV UTF-8，再导入该文件。", "Excel ブックです。開いて「名前を付けて保存」から CSV UTF-8 を選び、そのファイルを取り込んでください。");
    case "excel-locked": return copy("This Excel workbook is locked with a password. Open it with the password, save it as CSV UTF-8, and import that file.", "这个 Excel 工作簿设有密码。请用密码打开并另存为 CSV UTF-8，再导入该文件。", "この Excel ブックはパスワードで保護されています。パスワードで開き、CSV UTF-8 で保存してから取り込んでください。");
    case "web": return `${copy("This is a web page saved under another name, so there is no table to read.", "这其实是网页文件，没有可读取的表格。", "中身がウェブページのため、表として読み取れません。")} ${csv}`;
    case "ofx": return `${copy("OFX and QFX files can't be read here.", "这里无法读取 OFX 和 QFX 文件。", "OFX・QFX ファイルはここでは読み取れません。")} ${csv}`;
    case "zip": return copy("This is a ZIP file. Unpack it and import the CSV inside.", "这是 ZIP 压缩包。请解压后导入其中的 CSV。", "ZIP ファイルです。展開して中の CSV を取り込んでください。");
    default: return `${copy("This file isn't a table Albarque can read.", "Albarque 无法将此文件读取为表格。", "このファイルは表として読み取れません。")} ${csv}`;
  }
}

function Review({ file, setFile, encode, data, ctx, done, cancel }: {
  file: Loaded; setFile: (file: Loaded) => void; encode: (encoding: Encoding) => void; data: ImportData; ctx: Ctx; done: () => void; cancel: () => void;
}) {
  const { copy, locale } = ctx;
  const { toast } = useOptionalToast();
  const { offer } = useDelete(ctx);
  const unitId = useId();
  const [lines, setLines] = useState<Line[] | null>(null);
  const [skipped, setSkipped] = useState<StatementSkip[]>([]);
  const [checking, setChecking] = useState(false);
  const [trouble, setTrouble] = useState<"check" | "save" | null>(null);
  // Lines that are saved. Kept by line, so changing the list after a save stopped can't skip one.
  const [sent, setSent] = useState<ReadonlySet<number>>(new Set());
  // The part last sent. If its reply is lost those lines may be saved, so they stay as they are and go again.
  const [trying, setTrying] = useState<ReadonlySet<number>>(new Set());
  const fixed = (line: number) => sent.has(line) || trying.has(line);
  const [busy, setBusy] = useState(false);
  const [only, setOnly] = useState(false);
  const [limit, setLimit] = useState(SHOWN);
  // One id for the whole import, so a part sent twice is saved once.
  const [stamp] = useState(() => ({ id: newKey(), at: new Date().toISOString() }));
  const saving = busy;

  const check = async () => {
    const result = readStatement(file.table, file.columns, file.reading);
    setSkipped(result.skipped); setTrouble(null); setLimit(SHOWN); setOnly(false);
    if (!result.rows.length) { setLines([]); return; }
    setChecking(true);
    // A line's own currency wins. The rest are in the statement's, which is left blank when it is the home currency.
    const unit = file.currency && file.currency !== data.home ? file.currency : null;
    const read = result.rows.map(row => ({ ...row, currency: row.currency ?? unit }));
    try {
      const { rows } = await book.check(ctx, read);
      setLines(read.map((row, i) => ({ ...row, kind: rows[i].kind, category: rows[i].category, repeat: rows[i].repeat, include: !rows[i].repeat })));
    } catch { setTrouble("check"); } finally { setChecking(false); }
  };
  const change = (next: Partial<Loaded>) => { setFile({ ...file, ...next }); setLines(null); };
  const edit = (line: number, patch: Partial<Line>) => setLines(current => current && current.map(row => row.line === line ? { ...row, ...patch } : row));
  /** One answer files every line from the same shop. */
  const refile = (line: Line, patch: Pick<Partial<Line>, "category" | "kind">) => {
    const shop = matchText(line.merchant);
    setLines(current => current && current.map(row => row.line === line.line || (matchText(row.merchant) === shop && row.amount > 0 === line.amount > 0 && !fixed(row.line)) ? { ...row, ...patch } : row));
  };
  const chosen = lines?.filter(row => row.include) ?? [];
  const saved = chosen.filter(row => sent.has(row.line)).length;
  const save = async () => {
    if (saving || !chosen.length) return;
    setTrouble(null); setBusy(true);
    const kept = new Set(sent);
    try {
      for (let left = chosen.filter(row => !kept.has(row.line)); left.length; left = left.slice(PART)) {
        const part = left.slice(0, PART);
        setTrying(new Set(part.map(row => row.line)));
        await book.save(ctx, { import: stamp.id, file: file.name, at: stamp.at, rows: part.map(({ line, date, amount, merchant, kind, currency, category }) => ({ line, date, amount, merchant, kind, currency, category })) });
        for (const { line } of part) kept.add(line);
        setSent(new Set(kept));
      }
      const count = kept.size;
      announceExtensionsChanged();
      toast({ tone: "success", durationMs: 12_000, body: copy(`${count === 1 ? "1 entry" : `${count} entries`} added from ${file.name}.`, `已从 ${file.name} 添加 ${count} 条记录。`, `${file.name} から ${count} 件を追加しました。`),
        actions: [{ label: copy("Undo", "撤销", "元に戻す"), onClick: () => void book.undoImport(ctx, stamp.id).then(({ undo, count }) => { announceExtensionsChanged();
          offer(undo, copy(count === 1 ? "1 entry removed." : `${count} entries removed.`, `已移除 ${count} 条记录。`, `${count} 件を取り除きました。`)); }, () => toast({ tone: "error", body: copy("The import couldn't be undone here. Use Undo import in the list.", "无法在此撤销，请使用列表中的“撤销导入”。", "ここでは取り消せませんでした。一覧の「取り込みを取り消す」をお使いください。") })) }] });
      done();
    } catch { setTrouble("save"); setBusy(false); announceExtensionsChanged(); }
  };

  const repeats = lines?.filter(row => row.repeat) ?? [], fresh = lines?.filter(row => !row.repeat) ?? [];
  const open = fresh.filter(row => row.kind === "spend" && !row.category);
  const listed = only ? open : fresh;
  const home = data.home;
  const totals = (kind: EntryKind) => sumMoney(chosen.filter(row => row.kind === kind && (!row.currency || row.currency === home)).map(row => row.amount), digitsOf(home));
  const foreign = chosen.filter(row => row.currency && row.currency !== home).length;
  const table = (rows: Line[]) => <ul className={styles.lines}>{rows.map(row => <LineRow key={row.line} row={row} home={home} data={data} ctx={ctx} locked={saving || fixed(row.line)} edit={patch => edit(row.line, patch)} refile={patch => refile(row, patch)} />)}</ul>;
  return <div className={styles.screen}>
    <section className={styles.panel} aria-busy={checking || saving}>
      <header><h2>{file.name}</h2><button type="button" className={styles.link} disabled={saving} onClick={cancel}>{copy("Choose another file", "选择其他文件", "別のファイルを選ぶ")}</button></header>
      <Settings file={file} change={change} encode={encoding => { setLines(null); encode(encoding); }} ctx={ctx} open={!file.ready || !file.sure || (lines !== null && !lines.length)} />
      <div className={`${styles.rate} ${styles.statementUnit}`}><label htmlFor={unitId}>{file.columns.currency >= 0 ? copy("Currency when a line has none", "未注明货币的行使用", "通貨の記載がない行の通貨") : copy("Statement currency", "账单货币", "明細の通貨")}</label>
        <CurrencyInput id={unitId} value={file.currency} placeholder={data.home ?? undefined} onChange={currency => change({ currency })} /></div>
      {lines === null ? <div className={styles.actions}>
        <button type="button" className="om-button om-button-primary" disabled={checking || !complete(file.columns) || !/^([A-Z]{3})?$/.test(file.currency)} onClick={() => void check()}>{checking ? copy("Checking…", "检查中…", "確認中…") : copy("Check the entries", "检查记录", "内容を確認")}</button>
        <span className={styles.hint}>{complete(file.columns) ? copy("Nothing is saved yet.", "此时尚未保存任何内容。", "まだ何も保存されません。") : copy("Choose the date, shop and amount columns first.", "请先选择日期、商家和金额列。", "先に日付・店名・金額の列を選んでください。")}</span></div> : null}
      {trouble === "check" ? <p role="alert" className={styles.problem}>{copy("The entries couldn't be checked. Try again.", "无法检查记录，请重试。", "内容を確認できませんでした。もう一度お試しください。")}</p> : null}
    </section>
    {lines ? <>
      {skipped.length ? <section className={styles.panel}><header><h2>{copy(skipped.length === 1 ? "1 line left out" : `${skipped.length} lines left out`, `${skipped.length} 行未读取`, `読み取れなかった行：${skipped.length}`)}</h2></header>
        <details className={styles.fold}><summary>{copy("Lines without a readable date or amount", "没有可识别的日期或金额", "日付または金額を読み取れない行")}</summary>
          <ul className={styles.skips}>{skipped.slice(0, 200).map(s => <li key={s.line}><b>{copy(`Line ${s.line}`, `第 ${s.line} 行`, `${s.line} 行目`)}</b> {s.reason === "date" ? copy("no date", "无日期", "日付なし") : copy("no amount", "无金额", "金額なし")} <code>{s.text}</code></li>)}</ul></details></section> : null}
      {repeats.length ? <section className={styles.panel}><header><h2>{copy(`Already recorded: ${repeats.length}`, `可能已记录：${repeats.length}`, `記録済みと思われるもの：${repeats.length}`)}</h2></header>
        <p className={styles.hint}>{copy("These match entries you have, so they are left out. Tick one to add it anyway.", "这些与已有记录相符，因此不会导入。如需添加，请勾选。", "すでにある記録と一致するため除外しています。追加する場合はチェックしてください。")}</p>
        {table(repeats)}</section> : null}
      <section className={styles.panel}><header><h2>{copy(`New: ${fresh.length}`, `新记录：${fresh.length}`, `新しい記録：${fresh.length}`)}</h2>
        {open.length ? <label className={styles.check}><input type="checkbox" checked={only} onChange={e => { setOnly(e.target.checked); setLimit(SHOWN); }} />{copy(`Only without a category (${open.length})`, `仅显示未分类（${open.length}）`, `カテゴリなしのみ（${open.length}）`)}</label> : null}</header>
        {fresh.length ? <p className={styles.hint}>{copy("A category you choose is used for every line from the same shop.", "选择的类别会应用到同一商家的所有行。", "選んだカテゴリは同じ店のすべての行に使われます。")}</p> : <p className={styles.none}>{lines.length ? copy("Everything in this file is already recorded.", "文件中的内容都已记录。", "このファイルの内容はすべて記録済みです。") : copy("No entries could be read. Check the columns above.", "没有读取到记录，请检查上方的列设置。", "記録を読み取れませんでした。上の列の設定を確認してください。")}</p>}
        {table(listed.slice(0, limit))}
        {listed.length > limit ? <button type="button" className="om-button om-button-secondary" onClick={() => setLimit(limit + 500)}>{copy(`Show more (${limit} of ${listed.length} shown)`, `显示更多（已显示 ${limit}/${listed.length}）`, `さらに表示（${listed.length}件中${limit}件）`)}</button> : null}</section>
      <div className={styles.saveBar}>
        <p aria-live="polite">{saving ? copy(`Saving ${saved} of ${chosen.length}…`, `正在保存 ${saved}/${chosen.length}…`, `保存中 ${saved}/${chosen.length}…`) : [
          totals("spend") ? copy(`${money(totals("spend"), home, locale)} spending`, `支出 ${money(totals("spend"), home, locale)}`, `支出 ${money(totals("spend"), home, locale)}`) : null,
          totals("income") ? copy(`${money(totals("income"), home, locale)} income`, `收入 ${money(totals("income"), home, locale)}`, `収入 ${money(totals("income"), home, locale)}`) : null,
          foreign ? copy(`${foreign} in other currencies`, `其他货币 ${foreign} 条`, `ほかの通貨 ${foreign} 件`) : null].filter(Boolean).join(" · ")}</p>
        {trouble === "save" ? <p role="alert" className={styles.problem}>{copy(`${saved} of ${chosen.length} saved so far. Continue to save the rest; nothing is added twice.`, `已保存 ${saved}/${chosen.length} 条。继续即可保存其余部分，不会重复添加。`, `${chosen.length} 件中 ${saved} 件を保存しました。続けると残りを保存します。二重には追加されません。`)}</p> : null}
        {trouble === "save" ? null : <button type="button" className="om-button om-button-quiet" disabled={saving} onClick={cancel}>{copy("Cancel", "取消", "キャンセル")}</button>}
        <button type="button" className="om-button om-button-primary" disabled={saving || !chosen.length} onClick={() => void save()}>{trouble === "save" ? copy("Continue saving", "继续保存", "続けて保存") : copy(chosen.length === 1 ? "Add 1 entry" : `Add ${chosen.length} entries`, `添加 ${chosen.length} 条记录`, `${chosen.length} 件を追加`)}</button>
      </div>
    </> : null}
  </div>;
}

function LineRow({ row, home, data, ctx, locked, edit, refile }: { locked: boolean; row: Line; home: string | null; data: ImportData; ctx: Ctx; edit: (patch: Partial<Line>) => void; refile: (patch: Pick<Partial<Line>, "category" | "kind">) => void }) {
  const { copy, locale } = ctx;
  const value = row.kind === "spend" ? `spend:${row.category ?? ""}` : row.kind;
  const sum = money(row.amount, row.currency ?? home, locale);
  return <li data-off={!row.include || undefined}>
    <input type="checkbox" checked={row.include} disabled={locked} aria-label={copy(`Add ${row.merchant}, ${sum}`, `添加 ${row.merchant}，${sum}`, `${row.merchant}（${sum}）を追加`)} onChange={e => edit({ include: e.target.checked })} />
    <span className={styles.when}>{fullDay(row.date, locale)}</span>
    <span className={styles.what}><b>{row.merchant}</b>{row.repeat ? <small>{row.repeat.sure ? copy(`You have ${row.repeat.merchant}, ${fullDay(row.repeat.date, locale)}`, `已有 ${row.repeat.merchant}，${fullDay(row.repeat.date, locale)}`, `記録済み：${row.repeat.merchant}、${fullDay(row.repeat.date, locale)}`)
      : copy(`Same day and amount as ${row.repeat.merchant}`, `与 ${row.repeat.merchant} 同日同额`, `${row.repeat.merchant} と同じ日・同じ金額`)}</small> : null}</span>
    <span className={styles.selectWithDot}><Dot color={row.kind === "spend" && row.category ? data.categories.find(o => o.key === row.category)?.color ?? "var(--line-strong)" : "var(--line-strong)"} />
      <select aria-label={copy(`Category of ${row.merchant}`, `${row.merchant} 的类别`, `${row.merchant} のカテゴリ`)} value={value} disabled={!row.include || locked}
        onChange={e => { const next = e.target.value; refile(next.startsWith("spend:") ? { kind: "spend", category: next.slice(6) || null } : { kind: next as EntryKind, category: null }); }}>
        <option value="spend:">{copy("No category", "未分类", "カテゴリなし")}</option>
        {data.categories.filter(o => !o.hidden || o.key === row.category).map(o => <option key={o.key} value={`spend:${o.key}`}>{o.label}</option>)}
        <option value="income">{copy("Income", "收入", "収入")}</option>
        <option value="transfer">{copy("Transfer, not spending", "转账（不计支出）", "振替（支出に含めない）")}</option>
      </select></span>
    <span className={styles.sum}>{row.kind === "income" ? "+" : ""}{sum}</span>
  </li>;
}

function Settings({ file, change, encode, ctx, open }: { file: Loaded; change: (next: Partial<Loaded>) => void; encode: (encoding: Encoding) => void; ctx: Ctx; open: boolean }) {
  const { copy } = ctx;
  const id = useId();
  const { columns, reading, table } = file;
  const width = Math.max(...table.slice(0, 50).map(r => r.length));
  const names = Array.from({ length: width }, (_, i) => (columns.header >= 0 ? table[columns.header]?.[i]?.trim() : "") || copy(`Column ${i + 1}`, `第 ${i + 1} 列`, `${i + 1} 列目`));
  const pick = (name: Exclude<keyof Columns, "header" | "direction">, label: string, optional: boolean) => <div className={styles.field}><label htmlFor={`${id}-${name}`}>{label}</label>
    <select id={`${id}-${name}`} value={columns[name]} onChange={e => change({ columns: { ...columns, [name]: Number(e.target.value) } })}>
      <option value={-1}>{optional ? copy("None", "无", "なし") : copy("Choose…", "请选择…", "選択…")}</option>{names.map((n, i) => <option key={i} value={i}>{n}</option>)}</select></div>;
  const encodings: Record<Encoding, string> = {
    "utf-8": "Unicode (UTF-8)", shift_jis: copy("Japanese (Shift_JIS)", "日文 (Shift_JIS)", "日本語 (Shift_JIS)"), gb18030: copy("Simplified Chinese (GB18030)", "简体中文 (GB18030)", "簡体字中国語 (GB18030)"),
    big5: copy("Traditional Chinese (Big5)", "繁体中文 (Big5)", "繁体字中国語 (Big5)"), "euc-kr": copy("Korean (EUC-KR)", "韩文 (EUC-KR)", "韓国語 (EUC-KR)"), "windows-1252": copy("Western European", "西欧语言", "西ヨーロッパ言語"),
    "utf-16le": "Unicode (UTF-16 LE)", "utf-16be": "Unicode (UTF-16 BE)",
  };
  const start = Math.max(0, columns.header);
  return <details className={styles.fold} open={open || undefined}><summary>{copy("How this file is read", "文件的读取方式", "このファイルの読み取り方")}</summary>
    {!file.sure && file.ready ? <p className={styles.verdict} data-tone="watch">{copy("The dates could be day first or month first. Check them before you go on.", "日期可能是日在前或月在前，请先确认。", "日付の並びが「日→月」か「月→日」か判断できません。先に確認してください。")}</p> : null}
    <div className={styles.fields}>
      {pick("date", copy("Date", "日期", "日付"), false)}{pick("merchant", copy("Shop or description", "商家或摘要", "店名・摘要"), false)}
      {pick("amount", copy("Amount", "金额", "金額"), true)}{pick("debit", copy("Money out", "支出金额", "出金"), true)}{pick("credit", copy("Money in", "收入金额", "入金"), true)}{pick("currency", copy("Currency", "货币", "通貨"), true)}
      <div className={styles.field}><label htmlFor={`${id}-order`}>{copy("Dates are written", "日期顺序", "日付の並び")}</label><select id={`${id}-order`} value={reading.order} onChange={e => change({ reading: { ...reading, order: e.target.value as Reading["order"] }, sure: true })}>
        <option value="ymd">{copy("Year, month, day", "年 月 日", "年・月・日")}</option><option value="dmy">{copy("Day, month, year", "日 月 年", "日・月・年")}</option><option value="mdy">{copy("Month, day, year", "月 日 年", "月・日・年")}</option></select></div>
      <div className={styles.field}><label htmlFor={`${id}-decimal`}>{copy("Decimals after", "小数点", "小数点")}</label><select id={`${id}-decimal`} value={reading.decimal} onChange={e => change({ reading: { ...reading, decimal: e.target.value as Reading["decimal"] } })}>
        <option value=".">{copy("a point, 12.50", "点 12.50", "ピリオド 12.50")}</option><option value=",">{copy("a comma, 12,50", "逗号 12,50", "カンマ 12,50")}</option></select></div>
      {columns.amount >= 0 && columns.direction < 0 ? <div className={styles.field}><label htmlFor={`${id}-sign`}>{copy("Purchases are", "消费显示为", "購入の符号")}</label><select id={`${id}-sign`} value={reading.spending} onChange={e => change({ reading: { ...reading, spending: e.target.value as Reading["spending"] } })}>
        <option value="positive">{copy("positive numbers", "正数", "プラスの数")}</option><option value="negative">{copy("negative numbers", "负数", "マイナスの数")}</option></select></div> : null}
      <div className={styles.field}><label htmlFor={`${id}-encoding`}>{copy("Text encoding", "文字编码", "文字コード")}</label><select id={`${id}-encoding`} value={file.encoding} onChange={e => encode(e.target.value as Encoding)}>{ENCODINGS.map(e => <option key={e} value={e}>{encodings[e]}</option>)}</select></div>
    </div>
    <div className={styles.sample} tabIndex={0} role="region" aria-label={copy("First lines of the file", "文件前几行", "ファイルの最初の行")}><table><tbody>{table.slice(start, start + 5).map((r, i) => <tr key={i}>{Array.from({ length: width }, (_, c) => i === 0 && columns.header >= 0 ? <th key={c}>{r[c]}</th> : <td key={c}>{r[c]}</td>)}</tr>)}</tbody></table></div>
  </details>;
}
