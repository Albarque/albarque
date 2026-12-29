import type { RecordData } from "../records";
import { foodKey, groupMeals, type KnownFood, type Meal, type Row } from "./model";
import { TYPICAL_FOODS, typicalData, type TypicalFood } from "./typical-foods";
/** Something the user can log with one choice. */
export type FoodChoice =
  | { kind: "saved" | "recent" | "typical"; id: string; name: string; portion: string; data: RecordData; count: number }
  | { kind: "meal"; id: string; name: string; items: RecordData[]; kcal: number };
type Sources = { recent: KnownFood[]; savedFoods: Row[]; savedMeals: Row[] };
/** Katakana reads as hiragana, so either finds the food. */
const fold = (value: string) => foodKey(value).replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
const grams = (data: RecordData, locale: string) => (typeof data.grams === "number" && data.grams > 0 ? `${new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(data.grams)} g` : "");
function savedChoice(row: Row, locale: string): FoodChoice {
  const { name, serving, ...values } = row.data;
  return {
    kind: "saved", id: `saved:${row.id}`, name: String(name), portion: [serving, grams(values, locale)].filter(Boolean).join(" · "),
    data: { ...values, item: String(name), source: "saved" }, count: 0,
  };
}
const recentChoice = (food: KnownFood, locale: string): FoodChoice =>
  ({ kind: "recent", id: `recent:${food.key}`, name: food.name, portion: grams(food.data, locale), data: food.data, count: food.count });
function typicalChoice(food: TypicalFood, locale: string): FoodChoice {
  const data = typicalData(food, locale);
  const at = locale === "zh-CN" ? 1 : locale === "ja" ? 2 : 0;
  return { kind: "typical", id: `typical:${food.id}`, name: String(data.item), portion: [food.portions[at], grams(data, locale)].join(" · "), data, count: 0 };
}
/** The user's own foods, each once. A usual food's saved values win over what was last logged under its name. */
export function ownFoods({ recent, savedFoods }: Sources, locale: string): (FoodChoice & { kind: "saved" | "recent" })[] {
  const logged = new Map(recent.map((f) => [f.key, f]));
  const saved = savedFoods.map((row) => {
    const choice = savedChoice(row, locale) as FoodChoice & { kind: "saved" };
    return { ...choice, count: logged.get(foodKey(choice.name))?.count ?? 0 };
  });
  // Older versions could save the same food twice. Two portions of one food are kept apart by their amounts.
  const seen = new Set<string>();
  const once = saved.filter((c) => { const same = `${foodKey(c.name)}|${c.data.grams}|${c.data.kcal}`; return !seen.has(same) && Boolean(seen.add(same)); });
  const names = new Set(saved.map((c) => foodKey(c.name)));
  return [...once, ...recent.filter((f) => !names.has(f.key)).map((f) => recentChoice(f, locale) as FoodChoice & { kind: "recent" })];
}
/**
 * One-click suggestions for a meal: what is most often eaten at it, then usual foods. Until there are
 * enough of those (`own`), a few common foods fill the gap.
 */
export function suggestFoods(sources: Sources, meal: Meal, locale: string, limit = 8): { own: boolean; choices: FoodChoice[] } {
  const atMeal = new Map(sources.recent.map((f) => [f.key, f.meals[meal] ?? 0]));
  const own = ownFoods(sources, locale).map((choice) => ({ choice, here: atMeal.get(foodKey(choice.name)) ?? 0 }))
    .filter(({ choice, here }) => here > 0 || choice.kind === "saved")
    .sort((a, b) => b.here - a.here || b.choice.count - a.choice.count);
  const mine = own.slice(0, limit).map((o) => o.choice);
  if (mine.length >= 4) return { own: true, choices: mine };
  const starters: Record<Meal, string[]> = {
    breakfast: locale === "ja" ? ["rice", "natto", "miso-soup", "white-bread", "boiled-egg", "banana"] : ["oats", "white-bread", "boiled-egg", "banana", "yogurt", "black-coffee"],
    lunch: ["rice", "pasta", "chicken-breast", "chicken-sandwich", "ramen", "apple"],
    dinner: ["rice", "salmon", "chicken-breast", "tofu", "broccoli", "pasta"],
    snack: ["banana", "apple", "almonds", "yogurt", "dark-chocolate", "cookies"],
  };
  const names = new Set(mine.map((c) => foodKey(c.name)));
  const common = starters[meal].flatMap((id) => { const food = TYPICAL_FOODS.find((f) => f.id === id); return food ? [typicalChoice(food, locale)] : []; });
  return { own: false, choices: [...mine, ...common.filter((c) => !names.has(foodKey(c.name)))].slice(0, 6) };
}
/** Foods and saved meals that match what was typed: the user's own first, then common foods. */
export function searchFoods(sources: Sources, query: string, locale: string, limit = 8): FoodChoice[] {
  const wanted = fold(query);
  if (!wanted) return [];
  // A whole word beats the start of one: "rice" is as good a match for "White rice" as for "Rice noodles".
  const rank = (name: string) => {
    const whole = fold(name);
    const words = name.split(/[^\p{L}\p{N}]+/u).map(fold);
    return whole === wanted ? 4 : words.includes(wanted) ? 3 : whole.startsWith(wanted) || words.some((w) => w.startsWith(wanted)) ? 2 : whole.includes(wanted) ? 1 : 0;
  };
  const score = (...names: string[]) => Math.max(...names.map(rank));
  const meals = groupMeals(sources.savedMeals).map((m) => ({ s: score(m.name), choice: { kind: "meal", id: `meal:${m.name}`, name: m.name, items: m.items.map((r) => r.data), kcal: m.kcal } as FoodChoice }));
  const own = ownFoods(sources, locale);
  const names = new Set(own.map((c) => foodKey(c.name)));
  const mine = [...meals, ...own.map((choice) => ({ s: score(choice.name), choice: choice as FoodChoice }))].filter((m) => m.s > 0)
    .sort((a, b) => b.s - a.s || (b.choice.kind === "meal" ? 0 : b.choice.count) - (a.choice.kind === "meal" ? 0 : a.choice.count));
  const typical = TYPICAL_FOODS.map((food) => ({ s: score(...food.names), food })).filter((m) => m.s > 0).sort((a, b) => b.s - a.s)
    .map((m) => typicalChoice(m.food, locale)).filter((c) => !names.has(foodKey(c.name)));
  // Leave room for common foods, so a long list of own foods can't hide them.
  const shown = mine.slice(0, typical.length ? limit - Math.min(2, typical.length) : limit).map((m) => m.choice);
  return [...shown, ...typical.slice(0, limit - shown.length)];
}
