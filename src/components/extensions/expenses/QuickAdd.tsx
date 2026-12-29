"use client";
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { ChevronDown } from "lucide-react";
import { useOptionalToast } from "@/components/primitives/Toast";
import { monthStart } from "@/lib/extensions/records";
import { amountOf, parseAmount, type Shop } from "@/lib/extensions/expense-book";
import { transactionCurrency } from "@/lib/extensions/ledger";
import { announceExtensionsChanged } from "../extensions-client";
import { book, newKey, type Ctx } from "./client";
import { blankDraft, changeDraft, draftData, draftUnit, knownShop, newEntry, type Draft, type DraftProblem } from "./draft";
import { MainFields, MoreFields, problemText, type Choices } from "./EntryFields";
import { fullDay, money } from "./format";
import styles from "./expenses.module.css";

/** One line for a purchase: amount, shop, Enter. The rest is filled in from last time or left out. */
export function QuickAdd({ ctx, choices, shops, today, month }: { ctx: Ctx; choices: Choices; shops: Shop[]; today: string; month: string }) {
  const { copy, locale } = ctx;
  const { toast, dismiss } = useOptionalToast();
  const id = useId();
  const amount = useRef<HTMLInputElement>(null), merchant = useRef<HTMLInputElement>(null), form = useRef<HTMLFormElement>(null);
  const [draft, setDraft] = useState<Draft>(() => blankDraft(""));
  const [chosen, setChosen] = useState(false);
  const [more, setMore] = useState(false);
  const [problem, setProblem] = useState<DraftProblem | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  // The same id is sent again after a lost reply, so the purchase is saved once.
  const batch = useRef("");
  const sent = useRef<{ amount: unknown; merchant: unknown } | null>(null);
  const saving = useRef(false);
  // Entering several in a row leaves one message on screen, not a stack over the list.
  const notice = useRef<string | null>(null);
  const inMonth = month === monthStart(today);
  // The date stays on today until someone picks another one, even when the page is left open overnight.
  const day = draft.date || (inMonth ? today : month);
  const spends = draft.kind === "spend" || draft.kind === "refund";
  const suggested = spends && !chosen ? knownShop(shops, draft.merchant)?.category ?? "" : "";

  useEffect(() => {
    // Ready to type on a computer. On a phone this would open the keyboard over the page.
    if (window.matchMedia("(pointer: fine)").matches && (!document.activeElement || document.activeElement === document.body)) amount.current?.focus({ preventScroll: true });
  }, []);

  const set = (change: Partial<Draft>) => {
    if ("category" in change) setChosen(true);
    setDraft(current => changeDraft(current, change, choices.home));
    setProblem(null);
  };
  const undo = (entryId: string, name: string) => {
    void book.remove(ctx, [entryId]).then(announceExtensionsChanged, () => toast({ tone: "error",
      body: copy(`${name} couldn't be removed. Delete it from the list below.`, `无法移除 ${name}，请在下方列表中删除。`, `${name} を取り消せませんでした。下の一覧から削除してください。`) }));
  };
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (saving.current) return;
    const next = draftData({ ...draft, date: day, category: draft.category || suggested }, choices.home);
    if (!next.ok) {
      setProblem(next.problem);
      if (next.problem.field === "currency" || next.problem.field === "share") setMore(true);
      requestAnimationFrame(() => form.current?.querySelector<HTMLElement>(`[id="${id}-${next.problem.field}"]`)?.focus());
      return;
    }
    saving.current = true;
    // A different shop and amount is another purchase, not a correction of the one whose reply was lost.
    if (sent.current && sent.current.amount !== next.data.amount && sent.current.merchant !== next.data.merchant) batch.current = "";
    batch.current ||= newKey();
    sent.current = { amount: next.data.amount, merchant: next.data.merchant };
    setBusy(true); setFailed(false); setProblem(null);
    try {
      const { entry } = await book.add(ctx, batch.current, chosen && !draft.category ? { ...newEntry(next.data), category: null } : newEntry(next.data));
      batch.current = ""; sent.current = null;
      announceExtensionsChanged();
      const name = String(entry.data.merchant), elsewhere = monthStart(String(entry.data.date)) !== month;
      const sum = money(amountOf(entry.data), transactionCurrency(entry.data) || choices.home, locale);
      if (notice.current) dismiss(notice.current);
      notice.current = toast({ tone: "success", durationMs: 8000,
        body: elsewhere ? copy(`${name}, ${sum}, saved under ${fullDay(String(entry.data.date), locale)}.`, `已保存：${name} ${sum}，日期为 ${fullDay(String(entry.data.date), locale)}。`, `${name}（${sum}）を ${fullDay(String(entry.data.date), locale)} の記録として保存しました。`)
          : copy(`${name}, ${sum}, saved.`, `已保存：${name} ${sum}。`, `${name}（${sum}）を保存しました。`),
        actions: [{ label: copy("Undo", "撤销", "元に戻す"), onClick: () => undo(entry.id, name) }] });
      // The date stays for the next receipt from the same day.
      setDraft({ ...blankDraft(draft.date) });
      setChosen(false); setMore(false);
      amount.current?.focus();
    } catch (error) {
      if ((error as { status?: number }).status === 423) ctx.reload(); else setFailed(true);
    } finally { saving.current = false; setBusy(false); }
  };
  /** "12.50 lunch" can be typed in one go: a space after the amount moves on to the shop. */
  const jump = (event: KeyboardEvent) => {
    const input = event.target as HTMLInputElement;
    if (event.key !== " " || event.nativeEvent.isComposing || input !== amount.current || input.selectionStart !== input.value.length) return;
    if (!parseAmount(input.value, draftUnit(draft, choices.home).digits).ok) return;
    event.preventDefault();
    merchant.current?.focus();
  };
  const fields = { id, draft: { ...draft, date: day }, set, choices, problem, copy, locale };
  return <form ref={form} className={styles.quick} onSubmit={save} onKeyDown={jump} noValidate data-tour="expense-add" aria-label={copy("Add an entry", "添加记录", "記録を追加")} aria-busy={busy}>
    <div className={styles.quickFields}>
      <MainFields {...fields} suggested={suggested} shops={shops.map(s => s.name)} amountRef={amount} merchantRef={merchant} />
      <div className={styles.quickActions}>
        <button type="submit" className="om-button om-button-primary" disabled={busy}>{copy("Save", "保存", "保存")}</button>
        <button type="button" className="om-button om-button-quiet" aria-expanded={more} onClick={() => setMore(!more)}>
          {copy("More", "更多", "詳細")}<ChevronDown size={14} aria-hidden="true" data-open={more || undefined} />
        </button>
      </div>
    </div>
    {more ? <div className={styles.fields}><MoreFields {...fields} /></div> : null}
    {problem ? <p id={`${id}-problem`} role="alert" className={styles.problem}>{problemText(problem, draftUnit(draft, choices.home), copy)}</p> : null}
    {failed ? <p role="alert" className={styles.problem}>{copy("That wasn't saved, or the answer got lost. Save again: it won't be added twice.", "未能确认是否已保存。请再保存一次，不会重复添加。", "保存を確認できませんでした。もう一度保存してください。二重に記録されることはありません。")}</p> : null}
  </form>;
}
