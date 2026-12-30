"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { MAX_GRAMS, type Amount } from "@/lib/extensions/nutrition/amount";
import { isEstimate, num } from "@/lib/extensions/nutrition/model";
import { shareToOffer, type FoodChoice } from "@/lib/extensions/nutrition/search";
import { Field } from "./FoodForm";
import { formats, labelOf, readNumber, type Screen } from "./fields";
import styles from "./nutrition.module.css";
/**
 * Asks how much of a food it was, when what was typed doesn't say for that food. Nothing is saved
 * until one of the answers is picked, and each one shows what it comes to.
 */
export function AskAmount({ screen, choice, amount, typed, submit, onPick, onValues, onCancel }: {
  screen: Screen; choice: FoodChoice; amount: Amount | null; typed: string; submit: string;
  /** How much of the choice to log. */
  onPick: (share: number) => void;
  /** Give the food's values for the typed weight instead. */
  onValues?: (grams: number) => void; onCancel: () => void;
}) {
  const { copy, locale } = screen;
  const f = formats(locale);
  const [raw, setRaw] = useState("");
  const [problem, setProblem] = useState<string>();
  // An answer that logs is never where the keyboard starts: a second Enter would pick it.
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!panel.current?.contains(document.activeElement)) panel.current?.focus(); }, []);
  const own = choice.holds.grams, meal = choice.kind === "meal";
  const kcal = (share: number) => f.kcal((meal ? choice.kcal : num(choice.data.kcal) ?? 0) * share, !meal && isEstimate(choice.data));
  const grams = readNumber(raw), valid = Boolean(grams && grams > 0 && grams <= MAX_GRAMS);
  const answer = (event: FormEvent) => {
    event.preventDefault();
    if (own && valid) onPick(grams! / own);
    else setProblem(copy(`Use a number from 1 to ${f.number(MAX_GRAMS)}.`, `请填写 1 至 ${f.number(MAX_GRAMS)} 之间的数字。`, `1〜${f.number(MAX_GRAMS)}の数字を入力してください。`));
  };
  const portion = (meal ? "" : choice.portion) || copy("The usual amount", "通常的量", "いつもの量");
  const several = shareToOffer(choice, amount);
  const weight = amount?.kind === "weight" && !own ? amount.grams : null;
  return (
    <div ref={panel} tabIndex={-1} className={styles.ask} role="group" aria-label={copy(`How much ${choice.name}?`, `${choice.name}吃了多少？`, `${choice.name}の量は？`)} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onCancel(); } }}>
      <p className={styles.sentence}><strong>{choice.name}</strong></p>
      <p className={styles.sentence}>{weight !== null
        ? copy(`“${typed}” can't be worked out, because this food was saved without a weight. Nothing is logged yet.`, `无法按“${typed}”计算，因为保存这种食物时没有填写重量。尚未记录。`, `この食品は重さなしで保存されているため、「${typed}」を計算できません。まだ記録していません。`)
        : copy(`“${typed}” doesn't say how much this is. Nothing is logged yet.`, `无法从“${typed}”得知这种食物的份量。尚未记录。`, `「${typed}」からはこの食品の量がわかりません。まだ記録していません。`)}</p>
      {own ? <form className={styles.inlineForm} onSubmit={answer} noValidate>
        <Field autoFocus number label={labelOf(screen, "food_entries", "grams")} unit="g" value={raw} problem={problem} onChange={(v) => { setRaw(v); setProblem(undefined); }} />
        <button type="submit" className="om-button om-button-primary">{submit}</button>
        {valid ? <span className={styles.amount} role="status">{kcal(grams! / own)}</span> : null}
      </form> : null}
      <div className={styles.small}>
        {weight !== null && onValues ? <button type="button" onClick={() => onValues(weight)}>{copy(`Enter its values for ${f.grams(weight)}`, `填写 ${f.grams(weight)} 的数值`, `${f.grams(weight)}あたりの値を入力`)}</button> : null}
        <button type="button" onClick={() => onPick(1)}>{portion} · {kcal(1)}</button>
        {several !== null ? <button type="button" onClick={() => onPick(several)}>{f.number(several, 2)} × {portion} · {kcal(several)}</button> : null}
        <button type="button" className={styles.link} onClick={onCancel}>{copy("Cancel", "取消", "キャンセル")}</button>
      </div>
    </div>
  );
}
