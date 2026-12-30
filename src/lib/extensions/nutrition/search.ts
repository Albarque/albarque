import type { RecordData } from "../records";
import { MAX_GRAMS, readings, readMeasure, readWeight, type Amount, type Measure } from "./amount";
import { foodKey, groupMeals, num, type KnownFood, type Meal, type Row } from "./model";
import { ALSO, BY_CUP, ONE, POURS, TYPICAL_FOODS, typicalData, type TypicalFood } from "./typical-foods";
/** What a food says about its own size, which is all a typed amount can be compared with. */
export type Holds = {
  grams: number | null;
  /** How many pieces it holds. Null when a number alone can't be used. */
  pieces: number | null;
  servings: number | null;
  /** It in the units it is measured in. `here` is the wording of the user's language. */
  measures: (Measure & { here: boolean })[];
  /** Whether a volume can stand for its weight. */
  pours: boolean;
  own: boolean;
};
/** Something the user can log with one choice. */
export type FoodChoice = { id: string; name: string; holds: Holds } & (
  | { kind: "saved" | "recent" | "typical"; portion: string; data: RecordData; count: number }
  | { kind: "meal"; items: RecordData[]; kcal: number });
type Own = FoodChoice & { kind: "saved" | "recent" };
type Sources = { recent: KnownFood[]; savedFoods: Row[]; savedMeals: Row[] };
/** A count that comes to more than this in one entry was more likely a weight without its unit. */
const LARGE_COUNT_KCAL = 1500;
const MAX_KCAL = 10000;
const at = (locale: string) => (locale === "zh-CN" ? 1 : locale === "ja" ? 2 : 0);
const usual = (size: Measure["size"]) => (size === "medium" ? null : size);
const CUPS = ["茶碗", "glass", "mug", "cup", "杯"];

/** How much of a choice an amount means, or null when the food doesn't say. The rule is in docs/nutrition-amounts.md. */
export function shareOf(choice: FoodChoice, amount: Amount | null): number | null {
  if (!amount) return 1;
  if (amount.kind === "unclear") return null;
  const { holds } = choice;
  const share = amount.kind === "weight" ? (holds.grams && (holds.pours || !amount.volume) ? amount.grams / holds.grams : null) : counted(amount, holds);
  if (share === null) return null;
  const kcal = (choice.kind === "meal" ? choice.kcal : num(choice.data.kcal) ?? 0) * share;
  return kcal > (amount.kind === "count" ? LARGE_COUNT_KCAL : MAX_KCAL) || (holds.grams ?? 0) * share > MAX_GRAMS ? null : share;
}
/** The share a typed number may stand for when it can't be used as it is: what it comes to, or that many portions. */
export function shareToOffer(choice: FoodChoice, amount: Amount | null): number | null {
  if (amount?.kind !== "count") return null;
  const share = counted(amount, choice.holds) ?? (amount.count <= 5 && amount.count !== 1 ? amount.count : null);
  return share !== null && (choice.holds.grams ?? 0) * share <= MAX_GRAMS && (choice.kind === "meal" ? choice.kcal : num(choice.data.kcal) ?? 0) * share <= MAX_KCAL ? share : null;
}
function counted({ count, unit, size }: Measure, { pieces, servings, measures, own }: Holds) {
  const asked = usual(size);
  if (unit === "serving" && !asked && servings) return count / servings;
  if ((unit === null || unit === "piece") && !asked) return pieces ? count / pieces : null;
  // Japanese and Chinese 杯 is a cup, a glass or a rice bowl: whichever the user's own language measures the food in.
  const match = measures.find((m) => (m.unit === unit || (unit === "杯" && m.here && m.unit !== null && CUPS.includes(m.unit))) && (usual(m.size) === asked || (own && !asked)));
  return match ? count / match.count : null;
}
function typicalHolds(food: TypicalFood, locale: string): Holds {
  const here = at(locale);
  const measures = [here, ...[0, 1, 2].filter((i) => i !== here)].flatMap((i) => { const m = readMeasure(food.portions[i]); return m ? [{ ...m, here: i === here }] : []; });
  const own = measures.find((m) => m.here);
  const one = ONE[food.id];
  if (BY_CUP.has(food.id)) measures.push({ count: 1, unit: "cup", size: null, here: true });
  return { grams: food.grams, pieces: one === null || !own ? null : one ? food.grams / one : usual(own.size) ? null : own.count, servings: 1, measures, pours: POURS.has(food.id), own: false };
}

/** Katakana reads as hiragana, so either finds the food. */
const fold = (value: string) => foodKey(value).replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
const SMALL_WORDS = new Set(["of", "the", "a", "an", "with", "and", "in", "or"]);
const SPELLING: Record<string, string> = { yoghurt: "yogurt", yoghurts: "yogurts", doughnut: "donut", doughnuts: "donuts" };
function words(name: string) {
  const all = name.normalize("NFKC").replace(/['’]/g, "").split(/[^\p{L}\p{M}\p{N}ー]+/u).map(fold).filter(Boolean).map((w) => SPELLING[w] ?? w);
  const main = all.filter((w) => !SMALL_WORDS.has(w));
  return main.length ? main : all;
}
/** A word and what it may be the plural of. */
const singulars = (word: string) => (/^[a-z]{4,}$/.test(word) && /[^su]s$/.test(word) ? [word, word.slice(0, -1), ...(word.endsWith("es") ? [word.slice(0, -2)] : []), ...(word.endsWith("ies") ? [`${word.slice(0, -3)}y`] : [])] : [word]);
const sameWord = (a: string, b: string) => a === b || singulars(a).includes(b) || singulars(b).includes(a);
const sameName = (a: string[], b: string[]) => a.join("") === b.join("") || (a.length === b.length && a.every((w) => b.some((o) => sameWord(w, o))) && b.every((w) => a.some((o) => sameWord(w, o))));
/** The part of a common food's name that is the food: "Pasta, plain" is pasta, "Chips / French fries" is either. */
const heads = (name: string) => name.normalize("NFKC").replace(/\(.*?\)/g, " ").split(/ \/ |・/).map((part) => part.split(/,| with /)[0]);
type Titles = { full: string[][]; plain: string[][] };
const titlesOf = (names: string[], also: string[]): Titles => ({ full: names.map(words), plain: [...names.flatMap(heads), ...also].map(words) });
const COMMON = TYPICAL_FOODS.map((food) => ({ food, titles: food.names.map((name, i) => titlesOf([name], ALSO[food.id]?.[i] ?? [])) }));
type Common = (typeof COMMON)[number];
const BY_NAME = new Map(COMMON.flatMap((c) => c.food.names.map((name) => [foodKey(name), c] as const)));
/** Names that identify a common food. Chinese and Japanese share characters that can mean two foods, so neither stands for the other. */
const known = (common: Common, locale: string) => common.titles.filter((_, i) => i === 0 || i === at(locale) || at(locale) === 0);
const named = (wanted: string[], titles: Titles[]) => titles.some((t) => [...t.full, ...t.plain].some((name) => sameName(wanted, name)));
/** How well a name fits when it isn't the food's own: 3 for whole words, 2 for the start of one, 1 inside a word of a script without spaces. */
function fits(wanted: string[], { full, plain }: Titles) {
  const best = (name: string[]) => {
    const each = wanted.map((w) => Math.max(0, ...name.map((n) => (sameWord(w, n) ? 3 : n.startsWith(w) && (w.length > 1 || !/^[a-z]/.test(w)) ? 2 : !/^[a-z0-9]+$/.test(w) && n.includes(w) ? 1 : 0))));
    return Math.min(...each);
  };
  // Words after the comma, such as "made with water", only narrow a food down.
  const main = plain.flat();
  return wanted.some((w) => main.some((n) => sameWord(w, n) || n.startsWith(w) || (!/^[a-z0-9]+$/.test(w) && n.includes(w)))) ? Math.max(...[...full, ...plain].map(best)) : 0;
}

const gramsText = (data: RecordData, locale: string) => (typeof data.grams === "number" && data.grams > 0 ? `${new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(data.grams)} g` : "");
/** A count at the start or end of a food's own name, such as "2 samosas", and the name without it. */
function countInName(name: string) {
  const read = /^an? /i.test(name) ? undefined : readings(name).findLast((r) => r.amount?.kind === "count");
  return read?.amount?.kind === "count" ? { name: read.name, measure: read.amount as Measure } : null;
}
function ownHolds(name: string, data: RecordData, serving: unknown, locale: string, saved: boolean): Holds {
  const [inServing, inName] = [readWeight(String(serving ?? "")), readWeight(name)];
  const weighed = [inServing, inName].flatMap((r) => (r?.amount?.kind === "weight" ? [r.amount.grams] : []))[0];
  const grams = (num(data.grams) ?? 0) > 0 ? num(data.grams) : weighed ?? null;
  const said = (serving ? readMeasure(inServing ? inServing.name : String(serving)) : null) ?? countInName(name)?.measure;
  const common = BY_NAME.get(foodKey(name));
  if (said) return { grams, pieces: said.count, servings: saved ? 1 : null, measures: [{ ...said, here: true }], pours: common ? POURS.has(common.food.id) : true, own: true };
  if (!common) return { grams, pieces: null, servings: saved ? 1 : null, measures: [], pours: true, own: true };
  const typical = typicalHolds(common.food, locale), part = grams ? grams / common.food.grams : null;
  const scaled = (n: number | null) => (n && part ? n * part : null);
  return { grams, pieces: scaled(typical.pieces), servings: saved ? 1 : scaled(typical.servings), measures: part ? typical.measures.map((m) => ({ ...m, count: m.count * part })) : [], pours: typical.pours, own: false };
}
function savedChoice(row: Row, locale: string): Own {
  const { name, serving, ...values } = row.data;
  return {
    kind: "saved", id: `saved:${row.id}`, name: String(name), portion: [serving, gramsText(values, locale)].filter(Boolean).join(" · "),
    data: { ...values, item: String(name), source: "saved" }, count: 0, holds: ownHolds(String(name), values, serving, locale, true),
  };
}
const recentChoice = (food: KnownFood, locale: string): Own =>
  ({ kind: "recent", id: `recent:${food.key}`, name: food.name, portion: gramsText(food.data, locale), data: food.data, count: food.count, holds: ownHolds(food.name, food.data, null, locale, false) });
function typicalChoice(food: TypicalFood, locale: string): FoodChoice {
  const data = typicalData(food, locale);
  return { kind: "typical", id: `typical:${food.id}`, name: String(data.item), portion: [food.portions[at(locale)], gramsText(data, locale)].join(" · "), data, count: 0, holds: typicalHolds(food, locale) };
}
/** Saved meals, ready to log whole. */
export const mealChoices = (rows: Row[]) => groupMeals(rows).map((m): FoodChoice & { kind: "meal" } =>
  ({ kind: "meal", id: `meal:${m.name}`, name: m.name, items: m.items.map((r) => r.data), kcal: m.kcal, holds: { grams: null, pieces: 1, servings: 1, measures: [], pours: false, own: true } }));
/** The user's own foods, each once. A usual food's saved values win over what was last logged under its name. */
export function ownFoods({ recent, savedFoods }: Sources, locale: string): Own[] {
  const logged = new Map(recent.map((f) => [f.key, f]));
  const saved = savedFoods.map((row) => { const choice = savedChoice(row, locale); return { ...choice, count: logged.get(foodKey(choice.name))?.count ?? 0 }; });
  // Older versions could save the same food twice. Two portions of one food are kept apart by their amounts.
  const seen = new Set<string>();
  const once = saved.filter((c) => { const same = `${foodKey(c.name)}|${c.data.grams}|${c.data.kcal}`; return !seen.has(same) && Boolean(seen.add(same)); });
  const names = new Set(saved.map((c) => foodKey(c.name)));
  return [...once, ...recent.filter((f) => !names.has(f.key)).map((f) => recentChoice(f, locale))];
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
export type Found = {
  /** The amount as read for these choices. */
  amount: Amount | null;
  choices: FoodChoice[];
  /** The text names exactly one food, the first choice, so Enter may take it. */
  sure: boolean;
  /** What the text says if it is a food nobody has logged yet. */
  fresh: { name: string; grams: number | null };
};
/**
 * Foods and saved meals that match what was typed, with an amount or without: the user's own first,
 * then common foods. Scores: 7 own name, 6 own name without its brackets or number, 5 own whole words,
 * 4 a common food's name, then 3, 2 and 1 as in `fits`.
 */
export function searchFoods(sources: Sources, typed: string, locale: string, limit = 8): Found {
  const all = readings(typed);
  const weighed = all.find((r) => r.amount?.kind === "weight"), last = all.findLast((r) => r.amount?.kind === "count");
  // "1 moussaka" is a moussaka, but the number and the unit in "2 samosas" or "1 slice of quiche" say what its values are for.
  const one = last?.amount?.kind === "count" && last.amount.count === 1 && [null, "piece"].includes(last.amount.unit) && !last.amount.size ? last : undefined;
  const fresh = weighed?.amount?.kind === "weight" ? { name: weighed.name, grams: weighed.amount.grams } : { name: one?.name ?? typed.trim(), grams: null };
  const mine = [...mealChoices(sources.savedMeals), ...ownFoods(sources, locale)].map((choice) => {
    const short = [choice.name.normalize("NFKC").replace(/\(.*?\)/g, " "), countInName(choice.name)?.name, readWeight(choice.name)?.name].flatMap((name) => (name?.trim() ? [words(name)] : []));
    return { choice, name: words(choice.name), short, common: choice.kind === "meal" ? undefined : BY_NAME.get(foodKey(choice.name)) };
  });
  const taken = new Set(mine.flatMap((m) => (m.common ? [m.common.food.id] : [])));
  const eaten = (choice: FoodChoice) => (choice.kind === "meal" ? 0 : choice.count);
  const look = (name: string) => {
    const wanted = words(name);
    if (!wanted.length) return null;
    const own = mine.map((m) => {
      const score = sameName(wanted, m.name) ? 7 : m.short.some((s) => sameName(wanted, s)) || (m.common && named(wanted, known(m.common, locale))) ? 6
        : Math.max(...[{ full: [m.name], plain: [m.name] }, ...(m.common ? known(m.common, locale) : [])].map((t) => fits(wanted, t)));
      return { score: score === 3 ? 5 : score, choice: m.choice };
    }).filter((m) => m.score > 0).sort((a, b) => b.score - a.score || eaten(b.choice) - eaten(a.choice));
    const common = COMMON.filter((c) => !taken.has(c.food.id)).map((c) => ({ score: named(wanted, known(c, locale)) ? 4 : Math.max(named(wanted, c.titles) ? 3 : 0, ...known(c, locale).map((t) => fits(wanted, t))), food: c.food })).filter((m) => m.score > 0)
      .sort((a, b) => b.score - a.score);
    // Leave room for common foods, so a long list of own foods can't hide them.
    const shown = own.slice(0, common.length ? limit - Math.min(2, common.length) : limit);
    const list = [...shown, ...common.slice(0, limit - shown.length).map((m) => ({ score: m.score, choice: typicalChoice(m.food, locale) }))].sort((a, b) => b.score - a.score);
    return { choices: list.map((m) => m.choice), sure: list.length > 0 && [7, 6, 4].includes(list[0].score) && list[1]?.score !== list[0].score };
  };
  const results = all.flatMap((r, i) => {
    const result = look(r.name);
    // The last reading may leave out a number nobody could read, so it only offers.
    const guess = r.amount?.kind === "unclear" && i === all.length - 1 && !all.some((o, j) => j < i && o.name === r.name);
    return result ? [{ ...result, sure: result.sure && !guess, amount: r.amount }] : [];
  });
  const best = results.find((r) => r.sure) ?? results.find((r) => r.choices.length);
  return { amount: best?.amount ?? null, choices: best?.choices ?? [], sure: best?.sure ?? false, fresh };
}
