"use client";
import { useRef, useState, type DragEvent } from "react";
import { FileUp } from "lucide-react";
import { useOptionalManagerWorkspace } from "@/components/manager-workspace/manager-workspace-context";
import { fileProblem, STATEMENT_ROWS, type Encoding, type FileProblem } from "@/lib/extensions/statement";
import type { ImportData } from "@/lib/server/extensions/expense-book";
import { announceExtensionsChanged, useGo } from "../extensions-client";
import { book, openView, useScreen, type Ctx } from "./client";
import { useDelete } from "./EntryList";
import { fullDay, money } from "./format";
import { holdReview, openStatement, useReview, type Review } from "./import-review";
import { ImportReview } from "./ImportReview";
import { Stale } from "./MonthScreen";
import styles from "./expenses.module.css";

const always = () => undefined;

export function ImportScreen({ initial, ctx }: { initial: ImportData; ctx: Ctx }) {
  const { copy, locale } = ctx;
  const go = useGo();
  const { data, failed, load } = useScreen<ImportData>(ctx, initial, always);
  const { offer } = useDelete(ctx);
  const owner = useOptionalManagerWorkspace()?.userId ?? "";
  const review = useReview(owner);
  const [problem, setProblem] = useState<FileProblem | "rows" | "read" | null>(null);
  const [over, setOver] = useState(false);
  const [undoing, setUndoing] = useState<string | null>(null);
  // Undoing an import whose entries were changed since takes those changes too, so it asks first.
  const [asking, setAsking] = useState<string | null>(null);
  const [undoFailed, setUndoFailed] = useState(false);
  const picker = useRef<HTMLInputElement>(null);

  const read = (name: string, bytes: Uint8Array, again?: Review, encoding?: Encoding) => {
    const opened = openStatement(name, bytes, data, again, encoding);
    if (typeof opened === "string") { setProblem(opened); return; }
    setProblem(null);
    holdReview(owner, opened);
  };
  const open = async (chosen: File | undefined) => {
    if (!chosen) return;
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
    setUndoing(id); setAsking(null); setUndoFailed(false);
    try {
      const { undo: token, count } = await book.undoImport(ctx, id);
      announceExtensionsChanged();
      offer(token, copy(`${count === 1 ? "1 entry" : `${count} entries`} from ${name} removed.`, `已移除来自 ${name} 的 ${count} 条记录。`, `${name} から取り込んだ ${count} 件を取り除きました。`));
    } catch { setUndoFailed(true); } finally { setUndoing(null); }
  };

  const close = () => holdReview(owner, null);
  if (review) return <ImportReview key={review.id} review={review} encode={encoding => read(review.name, review.bytes, review, encoding)} data={data} ctx={ctx} done={() => { close(); void load(); }} cancel={close} />;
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
        <span className={styles.rowActions}><button type="button" className="om-button om-button-quiet" disabled={undoing !== null} aria-label={asking === item.id ? copy(`Remove them all, ${item.file}`, `全部移除，${item.file}`, `すべて取り除く、${item.file}`) : copy(`Undo import, ${item.file}`, `撤销导入，${item.file}`, `取り込みを取り消す、${item.file}`)} onClick={() => { if (item.edited && asking !== item.id) setAsking(item.id); else void undo(item.id, item.file); }}>
          {asking === item.id ? copy("Remove them all", "全部移除", "すべて取り除く") : copy("Undo import", "撤销导入", "取り込みを取り消す")}</button>
          {asking === item.id ? <button type="button" className="om-button om-button-quiet" onClick={e => { setAsking(null); (e.currentTarget.previousElementSibling as HTMLElement).focus(); }}>{copy("Keep them", "保留", "残す")}</button> : null}</span>
        {asking === item.id ? <p role="alert" className={styles.asking}>{copy(`This also removes ${item.edited === 1 ? "the entry" : `the ${item.edited} entries`} you changed since.`, `之后修改过的 ${item.edited} 条记录也会一并移除。`, `あとから編集した ${item.edited} 件も取り除かれます。`)}</p> : null}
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
