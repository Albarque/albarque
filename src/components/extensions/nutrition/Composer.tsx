"use client";
import { useEffect, useId, useState, type KeyboardEvent } from "react";
import { Bookmark, Check, History, Plus, Search } from "lucide-react";
import type { RecordData } from "@/lib/extensions/records";
import { addDays } from "@/lib/extensions/records";
import { foodKey, isEstimate, likelyMeal, num, scaleFood, sumFoods, type Meal, type NutritionData } from "@/lib/extensions/nutrition/model";
import { mealChoices, searchFoods, shareOf, suggestFoods, type FoodChoice, type Found } from "@/lib/extensions/nutrition/search";
import { AskAmount } from "./AskAmount";
import { useFocusBack } from "./use-nutrition";
import { asUsualFood, NewFood, type Saving } from "./FoodForm";
import { hasAssistant } from "@/lib/extensions/edition";
import { deviceTimeZone } from "../extensions-client";
import { deviceHour, deviceTime, foodValues, formats, type Screen } from "./fields";
import { StatusLine } from "./StatusLine";
import styles from "./nutrition.module.css";
type Today = Extract<NutritionData, { view: "today" }>;
const NOTHING: Found = { amount: null, choices: [], sure: false, fresh: { name: "", grams: null } };
/** The place in the list of "Add as a new food". */
const NEW = "new";
/** Fingers have a keyboard that covers half the page, so it closes once something is logged. */
const touch = () => window.matchMedia?.("(pointer: coarse)").matches ?? false;
/**
 * The place to log food without the assistant: one click on something the user often eats, or its
 * name and Enter. When it was eaten comes from the clock, so nobody has to file it under a meal. Enter only takes a food that was named, in an amount that food can tell
 * (docs/nutrition-amounts.md). A food nobody has logged yet opens a short form. `day` is where it goes:
 * the day someone asked for, which can still be loading.
 */
export function Composer({ screen, data, day }: { screen: Screen; data: Today; day: string }) {
  const { copy, locale, actions } = screen;
  const f = formats(locale);
  // An earlier day is filled in one meal at a time, so its first gap stays chosen while that meal grows.
  const [gap, setGap] = useState({ date: data.date, meal: likelyMeal(data.date, data.today, deviceHour(), data.entries) });
  if (gap.date !== data.date) setGap({ date: data.date, meal: likelyMeal(data.date, data.today, deviceHour(), data.entries) });
  // The clock moves on while nobody touches the page.
  const [, tick] = useState(0);
  useEffect(() => { const timer = setInterval(() => tick((n) => n + 1), 60_000); return () => clearInterval(timer); }, []);
  const guess = data.date === data.today ? likelyMeal(data.date, data.today, deviceHour(), data.entries) : gap.meal;
  const [query, setQuery] = useState("");
  /** The option the arrow keys went to, by its id: the list can change under it. Until then it is the one food that was named, if there is one. */
  const [moved, setMoved] = useState<string | null>(null);
  /** The text Enter was pressed on without a food being chosen. */
  const [refused, setRefused] = useState<string | null>(null);
  const [asking, setAsking] = useState<FoodChoice | null>(null);
  const [creating, setCreating] = useState<Found["fresh"] | null>(null);
  // Suggestions follow the time of day, but not while something is being typed.
  const typing = Boolean(creating || asking || query.trim());
  const [during, setDuring] = useState<Meal | null>(null);
  const meal = during ?? guess;
  if (typing !== (during !== null)) setDuring(typing ? meal : null);
  const { hold } = actions;
  useEffect(() => (typing ? hold() : undefined), [typing, hold]);
  const { ref: input, back: toSearch } = useFocusBack<HTMLInputElement>();
  const listId = useId();
  const { amount, choices: results, sure, fresh } = query.trim() ? searchFoods(data, query, locale) : NOTHING;
  const canCreate = screen.canAddFood && Boolean(query.trim());
  const count = results.length + (canCreate ? 1 : 0);
  const went = moved === NEW ? (canCreate ? results.length : -1) : moved === null ? -1 : results.findIndex((c) => c.id === moved);
  const at = went >= 0 ? went : (sure || !results.length) && count ? 0 : -1;
  const choices = suggestFoods(data, meal, locale);
  const logged = new Set(data.entries.filter((r) => r.data.meal === meal).map((r) => foodKey(r.data.item)));
  const past = data.past.find((p) => p.meal === meal && p.items.length > 1);
  const savedMeals = mealChoices(data.savedMeals);
  /** Today's food was eaten about now. An earlier day has no clock to go by. */
  const when = (): RecordData => (day === data.today ? { meal_time: deviceTime(), meal_zone: deviceTimeZone() ?? null } : {});
  const items = (foods: RecordData[], source?: string): RecordData[] => foods.map((food) => ({
    item: food.item, ...foodValues(food), ...(food.confidence ? { confidence: food.confidence } : {}), source: source ?? food.source ?? "manual", meal, ...when(), date: day,
  }));
  const log = (key: string, foods: RecordData[], what: string, source?: string, saving?: Saving) => {
    const kcal = f.kcal(sumFoods(foods.map((d) => ({ data: d }))).sums.kcal, foods.some(isEstimate));
    actions.add("log", "food_entries", items(foods, source), copy(`${what} logged, ${kcal}.`, `已记录${what}，${kcal}。`, `${what}を記録しました（${kcal}）。`), { key, what, on: day, ...saving });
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
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!count) return;
      event.preventDefault();
      setMoved(results[event.key === "ArrowDown" ? (at + 1) % count : (Math.max(at, 0) + count - 1) % count]?.id ?? NEW);
    } else if (event.key === "Enter" && count) { event.preventDefault(); if (at >= 0) choose(at); else setRefused(query); }
    else if (event.key === "Escape" && query) { event.preventDefault(); event.stopPropagation(); search(""); }
  };
  const addNew = (food: RecordData, keep: boolean, saving: Saving) => {
    const what = String(food.item);
    if (!keep) return log("new-food", [food], what, undefined, saving);
    if (data.savedFoods.some((r) => foodKey(r.data.name) === foodKey(what))) actions.add("log", "food_entries", items([food]), copy(`${what} logged. You already have a usual food with this name, which keeps its values.`, `已记录${what}。已有同名的常吃食物，其数值保持不变。`, `${what}を記録しました。同じ名前のいつもの食品があるため、そちらの値はそのままです。`), { what, on: day, ...saving });
    else actions.add("log", "food_entries", items([food]), copy(`${what} logged and kept as a usual food.`, `已记录${what}，并保存为常吃食物。`, `${what}を記録し、いつもの食品に保存しました。`), { what, on: day, also: { collection: "saved_foods", items: [asUsualFood(food)] }, ...saving });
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
  const submit = copy("Log it", "记录", "記録する");
  const unsure = results.length > 0 && at < 0;
  const dayOf = (date: string) => (date === addDays(data.today, -1) && data.date === data.today ? copy("yesterday", "昨天", "昨日") : f.day(date));
  return (
    <section className={styles.card} aria-label={copy("Log food", "记录饮食", "食事を記録")} data-tour="nutrition-log">
      <header>
        <h2 className={styles.title}>{hasAssistant(screen.manifest) ? copy("Log food yourself", "自己记录饮食", "自分で食事を記録") : copy("Log food", "记录饮食", "食事を記録")}</h2>
        <p className={styles.sub}>{copy("Find a food, or type in its label. For a meal, add one food after another.", "查找食物，或照着营养标签填写。一餐有多种食物时，逐个添加即可。", "食品を探すか、成分表示を見て入力します。1食分なら、続けて1品ずつ追加してください。")}{hasAssistant(screen.manifest) ? copy(" No AI is used here.", "这里不使用 AI。", "ここでは AI を使いません。") : null}</p>
      </header>
      {creating !== null ? (
        <NewFood screen={screen} name={creating.name} grams={creating.grams} keep submit={submit} onAdd={addNew} onCancel={() => { setCreating(null); toSearch(); }} />
      ) : asking ? (
        <AskAmount screen={screen} choice={asking} amount={amount} typed={query.trim()} submit={submit} onPick={(share) => logTyped(asking, share)}
          onValues={screen.canAddFood && asking.kind !== "meal" ? (grams) => create({ name: asking.name, grams }) : undefined} onCancel={() => { setAsking(null); toSearch(); }} />
      ) : <>
        <div className={styles.searchRow}>
          <div className={styles.search}>
            <Search size={16} aria-hidden="true" />
            <input ref={input} type="text" role="combobox" aria-expanded={count > 0} aria-controls={listId} aria-autocomplete="list" aria-activedescendant={at >= 0 ? `${listId}-${at}` : undefined} autoComplete="off" enterKeyHint="done"
              aria-label={copy("What did you eat?", "吃了什么？", "何を食べましたか？")} placeholder={copy("What did you eat? Try “150 g rice”", "吃了什么？例如“150克米饭”", "例：ご飯 150g")}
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
          {choices.length ? <p className={styles.label}>{copy("You often have", "你常吃的", "よく食べるもの")}</p>
            : <p className={styles.hint}>{copy("What you log shows up here, one click away next time.", "记录过的食物会出现在这里，下次一键即可。", "記録した食品がここに並び、次からワンクリックで記録できます。")}</p>}
          <div className={styles.chips} data-short="">
            {choices.map((choice) => (
              <button key={choice.id} type="button" className={styles.chip} data-done={logged.has(foodKey(choice.name)) || undefined} aria-disabled={actions.busy(choice.id) || undefined} onClick={() => logChoice(choice)} title={choice.portion || undefined}>
                {logged.has(foodKey(choice.name)) ? <Check size={14} aria-label={copy("Logged", "已记录", "記録済み")} /> : <Plus size={14} aria-hidden="true" />}
                <span>{choice.name}</span><span className={styles.amount}>{f.kcal(num(choice.data.kcal) ?? 0, isEstimate(choice.data))}</span>
              </button>
            ))}
          </div>
          {past || savedMeals.length ? <div className={styles.whole}>
            {past ? <button type="button" className={styles.wholeMeal} aria-disabled={actions.busy(`past:${meal}`) || undefined} onClick={() => log(`past:${meal}`, past.items.map((r) => r.data), copy(`The meal from ${dayOf(past.date)}`, `${dayOf(past.date)}的餐食`, `${dayOf(past.date)}の食事`))}>
              <History size={15} aria-hidden="true" />
              <span><strong>{copy(`Same as ${dayOf(past.date)}`, `和${dayOf(past.date)}一样`, `${dayOf(past.date)}と同じ`)}</strong><span className={styles.sub}>{past.items.map((r) => String(r.data.item)).join(copy(", ", "、", "、"))}</span></span>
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
      <StatusLine screen={screen} place="log" />
    </section>
  );
}
