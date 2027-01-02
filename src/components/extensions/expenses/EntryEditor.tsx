"use client";
import { useId, useRef, useState, type FormEvent } from "react";
import { Trash2, Undo2 } from "lucide-react";
import { filled, type EntryRow } from "@/lib/extensions/expense-book";
import { transactionCurrency } from "@/lib/extensions/ledger";
import { announceExtensionsChanged, extensionsApi } from "../extensions-client";
import { book, type Ctx } from "./client";
import { changeDraft, changedFields, draftData, draftOf, draftUnit, type DraftProblem } from "./draft";
import { MainFields, MoreFields, NumberProblem, type Choices } from "./EntryFields";
import { fullDay, money } from "./format";
import styles from "./expenses.module.css";

/** Every field of a saved entry, opened in place under its row. */
export function EntryEditor({ row, ctx, choices, shops, onClose, onDelete }: {
  row: EntryRow; ctx: Ctx; choices: Choices; shops: string[]; onClose: () => void; onDelete: (row: EntryRow) => Promise<void>;
}) {
  const { copy, locale } = ctx;
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const [opened] = useState(() => draftOf(row.data, choices.home));
  const [draft, setDraft] = useState(opened);
  const [problem, setProblem] = useState<DraftProblem | null>(null);
  const [failed, setFailed] = useState("");
  const [busy, setBusy] = useState(false);
  // An entry that was in the home currency before it became that has nothing to undo.
  const original = filled(row.data.original_currency) && row.data.original_currency !== (transactionCurrency(row.data) || choices.home) && typeof row.data.original_amount === "number"
    ? money(row.data.original_amount, row.data.original_currency, locale) : null;

  const attempt = async (action: () => Promise<unknown>, message: string) => {
    if (busy) return;
    setBusy(true); setFailed("");
    try { await action(); } catch { setFailed(message); } finally { setBusy(false); }
  };
  const save = (event: FormEvent) => {
    event.preventDefault();
    const next = draftData(draft, choices.home);
    if (!next.ok) {
      setProblem(next.problem);
      form.current?.querySelector<HTMLElement>(`[id="${id}-${next.problem.field}"]`)?.focus();
      return;
    }
    setProblem(null);
    const before = draftData(opened, choices.home);
    const patch = changedFields(before.ok ? before.data : {}, next.data, row.data, choices.home);
    if (!Object.keys(patch).length) { onClose(); return; }
    void attempt(async () => {
      await extensionsApi.updateRecord(ctx.manifest.id, "expenses", row.id, patch);
      announceExtensionsChanged(); onClose();
    }, copy("That couldn't be saved. Your changes are still here, so you can try again.", "保存失败，修改仍保留在这里，可以重试。", "保存できませんでした。変更は残っているので、もう一度お試しください。"));
  };
  const fields = { id, draft, set: (change: Partial<typeof draft>) => setDraft(current => changeDraft(current, change, choices.home)), choices, problem, copy, locale };
  return <form ref={form} className={styles.editor} onSubmit={save} noValidate aria-busy={busy}
    onKeyDown={e => { if (e.key === "Escape" && !e.nativeEvent.isComposing) { e.stopPropagation(); onClose(); } }}>
    <div className={styles.fields}><MainFields {...fields} shops={shops} /><MoreFields {...fields} /></div>
    {original ? <p className={styles.hint}>{copy(`Converted from ${original}.`, `由 ${original} 换算。`, `${original} から換算しました。`)}{" "}
      <button type="button" className={styles.link} disabled={busy} onClick={() => void attempt(async () => { await book.undoConvert(ctx, [row.id]); announceExtensionsChanged(); onClose(); },
        copy("The conversion couldn't be undone. Try again.", "无法撤销换算，请重试。", "換算を取り消せませんでした。もう一度お試しください。"))}><Undo2 size={13} aria-hidden="true" />{copy("Undo conversion", "撤销换算", "換算を取り消す")}</button>
      {draft.amount !== opened.amount || draft.currency !== opened.currency ? copy(" Saving another amount drops this original.", " 保存其他金额后，不再保留这个原始金额。", " 別の金額を保存すると、この元の金額は残りません。") : null}</p> : null}
    {problem ? <NumberProblem id={`${id}-problem`} problem={problem} unit={draftUnit(draft, choices.home)} copy={copy} locale={locale} choose={text => {
      setDraft(current => changeDraft(current, { [problem.field]: text }, choices.home)); setProblem(null);
      form.current?.querySelector<HTMLElement>(`[id="${id}-${problem.field}"]`)?.focus();
    }} /> : null}
    {failed ? <p role="alert" className={styles.problem}>{failed}</p> : null}
    <div className={styles.actions}>
      <button type="submit" className="om-button om-button-primary" disabled={busy}>{copy("Save", "保存", "保存")}</button>
      <button type="button" className="om-button om-button-quiet" disabled={busy} onClick={onClose}>{copy("Cancel", "取消", "キャンセル")}</button>
      <button type="button" className={`om-button om-button-quiet ${styles.end}`} disabled={busy} aria-label={copy(`Delete ${row.data.merchant}, ${fullDay(String(row.data.date), locale)}`, `删除 ${row.data.merchant}，${fullDay(String(row.data.date), locale)}`, `${row.data.merchant}（${fullDay(String(row.data.date), locale)}）を削除`)}
        onClick={() => void attempt(() => onDelete(row), copy("That couldn't be deleted. Try again.", "删除失败，请重试。", "削除できませんでした。もう一度お試しください。"))}>
        <Trash2 size={14} aria-hidden="true" />{copy("Delete", "删除", "削除")}
      </button>
    </div>
  </form>;
}
