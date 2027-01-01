"use client";
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { ChevronDown } from "lucide-react";
import { useOptionalToast } from "@/components/primitives/Toast";
import { matchText, monthStart } from "@/lib/extensions/records";
import { amountOf, parseAmount, type Shop } from "@/lib/extensions/expense-book";
import { transactionCurrency } from "@/lib/extensions/ledger";
import { announceExtensionsChanged } from "../extensions-client";
import { book, newKey, type Ctx } from "./client";
import { blankDraft, changeDraft, draftData, draftUnit, knownShop, newEntry, rejoined, type Draft, type DraftProblem } from "./draft";
import { MainFields, MoreFields, NumberProblem, type Choices } from "./EntryFields";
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
  // Whether the date is the user's own. A date that is half typed reads as empty, and stays that way until it is finished.
  const [dated, setDated] = useState(false);
  const [more, setMore] = useState(false);
  const [problem, setProblem] = useState<DraftProblem | null>(null);
  /** What was sent when the reply was lost. It may have been saved. */
  const [failed, setFailed] = useState<{ date: unknown; shop: string } | null>(null);
  const [busy, setBusy] = useState(false);
  // The same id is sent again after a lost reply, so the purchase is saved once.
  const batch = useRef("");
  const sent = useRef<{ date: unknown; shop: string; amount: number } | null>(null);
  const saving = useRef(false);
  /** What is in the line now, for a save that took a while. */
  const line = useRef(draft);
  useEffect(() => { line.current = draft; });
  // Whether a space after the amount moved on to the shop. It may turn out to have been inside the amount.
  const jumped = useRef(false);
  // Entering several in a row leaves one message on screen, not a stack over the list.
  const notice = useRef<string | null>(null);
  const inMonth = month === monthStart(today);
  // The date stays on today until someone picks another one, even when the page is left open overnight.
  const day = dated ? draft.date : inMonth ? today : month;
  const spends = draft.kind === "spend" || draft.kind === "refund";
  const suggested = spends && !chosen ? knownShop(shops, draft.merchant)?.category ?? "" : "";

  useEffect(() => {
    // Ready to type on a computer. On a phone this would open the keyboard over the page.
    if (window.matchMedia("(pointer: fine)").matches && (!document.activeElement || document.activeElement === document.body)) amount.current?.focus({ preventScroll: true });
  }, []);

  const set = (typed: Partial<Draft>) => {
    let change = typed;
    if (jumped.current && typed.merchant !== undefined) {
      const joined = rejoined(draft.amount, typed.merchant, draftUnit(draft, choices.home).digits, false);
      if (joined) { change = { ...typed, ...joined }; jumped.current = false; }
    } else if ("amount" in typed) jumped.current = false;
    if ("category" in change) setChosen(true);
    if ("date" in change) setDated(true);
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
    const joined = jumped.current && rejoined(draft.amount, draft.merchant, draftUnit(draft, choices.home).digits, true);
    if (joined) set(joined);
    const next = draftData({ ...draft, ...joined || {}, date: day, category: draft.category || suggested }, choices.home);
    if (!next.ok) {
      setProblem(next.problem);
      if (next.problem.field === "share") setMore(true);
      requestAnimationFrame(() => form.current?.querySelector<HTMLElement>(`[id="${id}-${next.problem.field}"]`)?.focus());
      return;
    }
    saving.current = true;
    const saved = joined ? changeDraft(draft, joined, choices.home) : draft;
    // Another shop or day is another purchase, not a correction of the one whose reply was lost.
    const shop = matchText(next.data.merchant);
    if (sent.current && (sent.current.date !== next.data.date || sent.current.shop !== shop)) { batch.current = ""; sent.current = null; }
    // With only the amount changed it is a correction, and the message says what it stands in for.
    const first = sent.current?.amount ?? amountOf(next.data);
    batch.current ||= newKey();
    sent.current = { date: next.data.date, shop, amount: first };
    setBusy(true); setFailed(null); setProblem(null);
    try {
      const { entry } = await book.add(ctx, batch.current, chosen && !draft.category ? { ...newEntry(next.data), category: null } : newEntry(next.data));
      batch.current = ""; sent.current = null;
      announceExtensionsChanged();
      const name = String(entry.data.merchant), another = String(entry.data.date) !== today;
      const sum = money(amountOf(entry.data), transactionCurrency(entry.data) || choices.home, locale);
      if (notice.current) dismiss(notice.current);
      notice.current = toast({ tone: "success", durationMs: 8000,
        body: first !== amountOf(entry.data) ? copy(`${name}, ${sum}, saved in place of ${money(first, transactionCurrency(entry.data) || choices.home, locale)}.`, `已保存：${name} ${sum}，取代了 ${money(first, transactionCurrency(entry.data) || choices.home, locale)}。`, `${name} を ${money(first, transactionCurrency(entry.data) || choices.home, locale)} から ${sum} に直して保存しました。`)
          : another ? copy(`${name}, ${sum}, saved under ${fullDay(String(entry.data.date), locale)}.`, `已保存：${name} ${sum}，日期为 ${fullDay(String(entry.data.date), locale)}。`, `${name}（${sum}）を ${fullDay(String(entry.data.date), locale)} の記録として保存しました。`)
          : copy(`${name}, ${sum}, saved.`, `已保存：${name} ${sum}。`, `${name}（${sum}）を保存しました。`),
        // Taking back a correction would remove the purchase altogether, so that is left to the list.
        actions: first !== amountOf(entry.data) ? [] : [{ label: copy("Undo", "撤销", "元に戻す"), onClick: () => undo(entry.id, name) }] });
      // The next purchase is being typed already.
      if ((Object.keys(saved) as (keyof Draft)[]).some(name => line.current[name] !== saved[name])) return;
      jumped.current = false;
      // The date stays for the next receipt from the same day.
      setDraft({ ...blankDraft(draft.date) });
      setChosen(false); setMore(false);
      amount.current?.focus();
    } catch (error) {
      if ((error as { status?: number }).status === 423) ctx.reload(); else setFailed({ date: next.data.date, shop });
    } finally { saving.current = false; setBusy(false); }
  };
  /** "12.50 lunch" can be typed in one go: a space after the amount moves on to the shop. */
  const jump = (event: KeyboardEvent) => {
    const input = event.target as HTMLInputElement;
    if (event.key !== " " || event.nativeEvent.isComposing || input !== amount.current || input.selectionStart !== input.value.length) return;
    if (!parseAmount(input.value, draftUnit(draft, choices.home).digits).ok) return;
    event.preventDefault();
    jumped.current = true;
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
    {problem ? <NumberProblem id={`${id}-problem`} problem={problem} unit={draftUnit(draft, choices.home)} copy={copy} locale={locale} choose={text => {
      set({ [problem.field]: text });
      form.current?.querySelector<HTMLElement>(`[id="${id}-${problem.field}"]`)?.focus();
    }} /> : null}
    {failed ? <p role="alert" className={styles.problem}>{failed.date === day && failed.shop === matchText(draft.merchant)
      ? copy("That wasn't saved, or the answer got lost. Save again: it won't be added twice.", "未能确认是否已保存。请再保存一次，不会重复添加。", "保存を確認できませんでした。もう一度保存してください。二重に記録されることはありません。")
      : copy("The entry before this change may have been saved. Check the list so it isn't there twice.", "更改前的记录可能已经保存。请查看列表，避免重复。", "変更前の記録が保存されている可能性があります。二重になっていないか一覧をご確認ください。")}</p> : null}
  </form>;
}
