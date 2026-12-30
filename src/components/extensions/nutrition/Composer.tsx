"use client";
import { useId, useState, type KeyboardEvent } from "react";
import { Bookmark, Check, History, Plus, Search } from "lucide-react";
import type { RecordData } from "@/lib/extensions/records";
import { addDays } from "@/lib/extensions/records";
import { foodKey, isEstimate, likelyMeal, num, scaleFood, sumFoods, type Meal, type NutritionData } from "@/lib/extensions/nutrition/model";
import { mealChoices, searchFoods, shareOf, suggestFoods, type FoodChoice, type Found } from "@/lib/extensions/nutrition/search";
import { AskAmount } from "./AskAmount";
import { useFocusBack } from "./use-nutrition";
import { asUsualFood, Choices, NewFood } from "./FoodForm";
import { deviceHour, foodValues, formats, mealLabel, mealOptions, type Screen } from "./fields";
import { StatusLine } from "./StatusLine";
import styles from "./nutrition.module.css";
type Today = Extract<NutritionData, { view: "today" }>;
const NOTHING: Found = { amount: null, choices: [], sure: false, fresh: { name: "", grams: null } };
/** Fingers have a keyboard that covers half the page, so it closes once something is logged. */
const touch = () => window.matchMedia?.("(pointer: coarse)").matches ?? false;
/**
 * The place to log food: pick a meal, then one click on something usually eaten at it, or type its
 * name and Enter. Enter only takes a food that was named, in an amount that food can tell
 * (docs/nutrition-amounts.md). A food nobody has logged yet opens a short form.
 */
export function Composer({ screen, data }: { screen: Screen; data: Today }) {
  const { copy, locale, actions } = screen;
  const f = formats(locale);
  // An earlier day is filled in one meal at a time, so its first gap stays chosen while that meal grows.
  const [gap] = useState(() => likelyMeal(data.date, data.today, deviceHour(), data.entries));
  const guess = data.date === data.today ? likelyMeal(data.date, data.today, deviceHour(), data.entries) : gap;
  // A chosen meal holds until the clock would suggest another one, so a page left open moves on.
  const [picked, setPicked] = useState<{ meal: Meal; guess: Meal } | null>(null);
  const meal = picked && (picked.guess === guess || data.date !== data.today) ? picked.meal : guess;
  const [query, setQuery] = useState("");
  /** The option the arrow keys went to. Until then it is the one food that was named, if there is one. */
  const [moved, setMoved] = useState<number | null>(null);
  /** The text Enter was pressed on without a food being chosen. */
  const [refused, setRefused] = useState<string | null>(null);
  const [asking, setAsking] = useState<FoodChoice | null>(null);
  const [creating, setCreating] = useState<Found["fresh"] | null>(null);
  const { ref: input, back: toSearch } = useFocusBack<HTMLInputElement>();
  const listId = useId();
  const { amount, choices: results, sure, fresh } = query.trim() ? searchFoods(data, query, locale) : NOTHING;
  const canCreate = screen.canAddFood && Boolean(query.trim());
  const count = results.length + (canCreate ? 1 : 0);
  const at = Math.min(moved ?? (sure || !results.length ? 0 : -1), count - 1);
  const { own, choices } = suggestFoods(data, meal, locale);
  const here = data.entries.filter((r) => r.data.meal === meal);
  const logged = new Set(here.map((r) => foodKey(r.data.item)));
  const past = data.past.find((p) => p.meal === meal && p.items.length > 1);
  const savedMeals = mealChoices(data.savedMeals);
  const name = mealLabel(screen, meal), lower = name.toLowerCase();
  const items = (foods: RecordData[], source?: string): RecordData[] => foods.map((food) => ({
    item: food.item, ...foodValues(food), ...(food.confidence ? { confidence: food.confidence } : {}), source: source ?? food.source ?? "manual", meal, date: data.date,
  }));
  const log = (key: string, foods: RecordData[], what: string, source?: string, done?: () => void) => {
    const kcal = f.kcal(sumFoods(foods.map((d) => ({ data: d }))).sums.kcal, foods.some(isEstimate));
    actions.add("log", "food_entries", items(foods, source), copy(`${what} logged for ${lower}, ${kcal}.`, `已将${what}记入${name}，${kcal}。`, `${what}を${name}に記録しました（${kcal}）。`), { key, done });
  };
  const logChoice = (choice: FoodChoice, share = 1, key = choice.id) =>
    choice.kind === "meal" ? log(key, choice.items.map((i) => scaleFood(i, share)), choice.name, "saved") : log(key, [scaleFood(choice.data, share)], choice.name);
  const search = (text: string) => { setQuery(text); setMoved(null); };
  const create = (food: Found["fresh"]) => { setCreating(food); setAsking(null); search(""); };
  /** Log a food that was typed. The text stays while the same one is still being saved. */
  const logTyped = (choice: FoodChoice, share: number) => {
    const key = `${choice.id}:${query.trim()}`;
    if (actions.busy(key)) return;
    setAsking(null);
    search("");
    if (touch()) input.current?.blur(); else toSearch();
    logChoice(choice, share, key);
  };
  const choose = (index: number) => {
    const choice = results[index];
    if (!choice) { if (index >= 0 && canCreate) create(fresh); return; }
    const share = shareOf(choice, amount);
    if (share === null) setAsking(choice); else logTyped(choice, share);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!count) return;
      event.preventDefault();
      setMoved(event.key === "ArrowDown" ? (at + 1) % count : (Math.max(at, 0) + count - 1) % count);
    } else if (event.key === "Enter" && count) { event.preventDefault(); if (at >= 0) choose(at); else setRefused(query); }
    else if (event.key === "Escape" && query) { event.preventDefault(); event.stopPropagation(); search(""); }
  };
  const addNew = (food: RecordData, keep: boolean) => {
    const what = String(food.item), done = () => { setCreating(null); toSearch(); };
    if (keep && !data.savedFoods.some((r) => foodKey(r.data.name) === foodKey(what))) actions.add("log", "food_entries", items([food]), copy(`${what} logged for ${lower} and kept as a usual food.`, `已将${what}记入${name}，并保存为常吃食物。`, `${what}を${name}に記録し、いつもの食品に保存しました。`), { key: "new-food", also: { collection: "saved_foods", items: [asUsualFood(food)] }, done });
    else log("new-food", [food], what, undefined, done);
  };
  /** What logging a choice would add: its amount, and how that was worked out when a number was typed. */
  const portion = (choice: FoodChoice, share: number | null) => {
    if (share === null) return copy("choose an amount", "请选择份量", "量を選んでください");
    if (choice.kind === "meal") return `${share === 1 ? "" : `${f.number(share, 2)} × `}${copy(`${choice.items.length} foods`, `${choice.items.length} 种食物`, `${choice.items.length}品`)}`;
    const grams = choice.holds.grams === null ? null : choice.holds.grams * share;
    if (share === 1 && amount?.kind !== "weight") return choice.portion;
    if (grams === null) return `${f.number(share, 2)} × ${choice.portion || copy("the usual amount", "通常的量", "いつもの量")}`;
    return amount?.kind === "count" && amount.count > 1 ? `${f.number(amount.count, 2)} × ${f.grams(grams / amount.count)} · ${f.grams(grams)}` : f.grams(grams);
  };
  const kcalOf = (choice: FoodChoice, share: number) => (choice.kind === "meal" ? choice.kcal : num(choice.data.kcal) ?? 0) * share;
  const addTo = copy(`Add to ${lower}`, `记入${name}`, `${name}に追加`);
  const unsure = results.length > 0 && !sure && moved === null;
  const when = (date: string) => (date === addDays(data.today, -1) && data.date === data.today ? copy("yesterday", "昨天", "昨日") : f.day(date));
  return (
    <section className={styles.card} aria-label={copy("Log food", "记录饮食", "食事を記録")} data-tour="nutrition-log">
      <Choices label={copy("Meal", "餐次", "食事")} value={meal} onChange={(m) => setPicked({ meal: m, guess })} options={mealOptions(screen).map((o) => ({ value: o.meal, label: o.label }))} />
      {creating !== null ? (
        <NewFood screen={screen} name={creating.name} grams={creating.grams} keep submit={addTo} onAdd={addNew} onCancel={() => { setCreating(null); toSearch(); }} />
      ) : asking ? (
        <AskAmount screen={screen} choice={asking} amount={amount} typed={query.trim()} submit={addTo} onPick={(share) => logTyped(asking, share)}
          onValues={screen.canAddFood && asking.kind !== "meal" ? (grams) => create({ name: asking.name, grams }) : undefined} onCancel={() => { setAsking(null); toSearch(); }} />
      ) : <>
        <div className={styles.searchRow}>
          <div className={styles.search}>
            <Search size={16} aria-hidden="true" />
            <input ref={input} type="text" role="combobox" aria-expanded={count > 0} aria-controls={listId} aria-autocomplete="list" aria-activedescendant={at >= 0 ? `${listId}-${at}` : undefined} autoComplete="off" enterKeyHint="done"
              aria-label={copy(`Add a food to ${lower}`, `向${name}添加食物`, `${name}に食品を追加`)} placeholder={copy("What did you eat? Try “150 g rice”", "吃了什么？例如“150克米饭”", "例：ご飯 150g")}
              value={query} onChange={(e) => search(e.target.value)} onKeyDown={onKeyDown} />
          </div>
          {screen.canAddFood ? <button type="button" className="om-button om-button-secondary" onClick={() => create(fresh)}><Plus size={14} aria-hidden="true" />{copy("New food", "新食物", "新しい食品")}</button> : null}
        </div>
        <ul id={listId} role="listbox" className={styles.results} hidden={!count} aria-label={copy("Matching foods", "匹配的食物", "一致する食品")}>
          {results.map((choice, i) => { const share = shareOf(choice, amount); return (
            <li key={choice.id} id={`${listId}-${i}`} role="option" aria-selected={i === at} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(i)}>
              <span className={styles.resultName}>{choice.name}</span>
              <span className={styles.resultPortion}>{portion(choice, share)}{choice.kind === "typical" ? ` · ${copy("typical values", "常见数值", "一般的な値")}` : choice.kind === "meal" ? ` · ${copy("saved meal", "常吃套餐", "食事セット")}` : ""}</span>
              {share === null ? null : <span className={styles.amount}>{f.kcal(kcalOf(choice, share), choice.kind === "typical" || (choice.kind !== "meal" && isEstimate(choice.data)))}</span>}
            </li>
          ); })}
          {canCreate ? <li id={`${listId}-${results.length}`} role="option" aria-selected={at === results.length} onMouseDown={(e) => e.preventDefault()} onClick={() => create(fresh)}>
            <Plus size={14} aria-hidden="true" /><span>{copy(`Add “${fresh.name}” as a new food`, `将“${fresh.name}”添加为新食物`, `「${fresh.name}」を新しい食品として追加`)}</span>
          </li> : null}
        </ul>
        <p className={styles.hint} role="status">{!unsure ? "" : refused === query
          ? copy("Nothing is logged yet. Choose a food with ↓ and Enter, or click it.", "尚未记录。请用 ↓ 和 Enter 选择食物，或直接点击。", "まだ記録していません。↓ と Enter で食品を選ぶか、クリックしてください。")
          : copy("Which one? Choose with ↓ and Enter, or click.", "是哪一种？用 ↓ 和 Enter 选择，或直接点击。", "どれですか？ ↓ と Enter で選ぶか、クリックしてください。")}</p>
        {!query.trim() ? <div className={styles.suggestions}>
          <p className={styles.label}>{own ? copy("Your foods", "你的食物", "あなたの食品") : copy(`Quick picks for ${lower}. ≈ marks typical values.`, `${name}快捷选择，≈ 表示常见数值`, `${name}の候補（≈ は一般的な値）`)}</p>
          <div className={styles.chips} data-short="">
            {choices.map((choice) => choice.kind === "meal" ? null : (
              <button key={choice.id} type="button" className={styles.chip} data-done={logged.has(foodKey(choice.name)) || undefined} aria-disabled={actions.busy(choice.id) || undefined} onClick={() => logChoice(choice)} title={choice.portion || undefined}>
                {logged.has(foodKey(choice.name)) ? <Check size={14} aria-label={copy("Logged", "已记录", "記録済み")} /> : <Plus size={14} aria-hidden="true" />}
                <span>{choice.name}</span><span className={styles.amount}>{f.kcal(num(choice.data.kcal) ?? 0, isEstimate(choice.data))}</span>
              </button>
            ))}
          </div>
          {past || savedMeals.length ? <div className={styles.whole}>
            {past ? <button type="button" className={styles.wholeMeal} aria-disabled={actions.busy(`past:${meal}`) || undefined} onClick={() => log(`past:${meal}`, past.items.map((r) => r.data), copy(`The same as ${when(past.date)}`, `与${when(past.date)}相同的食物`, `${when(past.date)}と同じ内容`))}>
              <History size={15} aria-hidden="true" />
              <span><strong>{copy(`Same as ${when(past.date)}`, `和${when(past.date)}一样`, `${when(past.date)}と同じ`)}</strong><span className={styles.sub}>{past.items.map((r) => String(r.data.item)).join(copy(", ", "、", "、"))}</span></span>
              <span className={styles.amount}>{f.kcal(sumFoods(past.items).sums.kcal, past.items.some((r) => isEstimate(r.data)))}</span>
            </button> : null}
            {savedMeals.map((m) => (
              <button key={m.id} type="button" className={styles.wholeMeal} aria-disabled={actions.busy(m.id) || undefined} onClick={() => logChoice(m)}>
                <Bookmark size={15} aria-hidden="true" />
                <span><strong>{m.name}</strong><span className={styles.sub}>{m.items.map((item) => String(item.item)).join(copy(", ", "、", "、"))}</span></span>
                <span className={styles.amount}>{f.kcal(m.kcal)}</span>
              </button>
            ))}
          </div> : null}
        </div> : null}
      </>}
      <StatusLine actions={actions} place="log" />
    </section>
  );
}
