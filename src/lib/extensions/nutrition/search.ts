import type { RecordData } from "../records";
import { isOne, isWhole, MANY, MAX_GRAMS, plainText, readings, readMeasures, readWeight, type Amount, type Measure } from "./amount";
import { foodKey, groupMeals, num, type KnownFood, type Meal, type Row } from "./model";
import { moreFoods, type MoreFood } from "./more-foods";
import { ALSO, BY_CUP, DRY, LEADS_TO, ONE, POURS, TYPICAL_FOODS, typicalData, type TypicalFood } from "./typical-foods";
/** What a food says about its own size, which is all a typed amount can be compared with. */
export type Holds = {
  grams: number | null;
  /** Its grams are only what its values are for, not an amount that people eat. */
  reference?: boolean;
  /** How many it holds of what a number alone counts. Null when such a number has to be asked about. */
  alone: number | null;
  /** How many whole things it holds, for 个 and 個. Null when it is measured in slices, bowls or bags. */
  items: number | null;
  servings: number | null;
  /** It in the units it is measured in. `here` is the wording of the user's language, and `typed` what they typed as the serving. */
  measures: (Measure & { here: boolean; typed?: true })[];
  /** Whether a number alone may stand for that many portions, which can then be offered. */
  portions: boolean;
  /** Whether a volume can stand for its weight. */
  pours: boolean;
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
  if (!amount) return choice.holds.reference ? null : 1;
  if (amount.kind === "unclear") return null;
  const { holds } = choice;
  const share = amount.kind === "weight" ? (holds.grams && (holds.pours || !amount.volume) ? amount.grams / holds.grams : null) : counted(amount, holds);
  if (share === null || (amount.kind === "count" && amount.unit === null && amount.count > MANY)) return null;
  const kcal = (choice.kind === "meal" ? choice.kcal : num(choice.data.kcal) ?? 0) * share;
  return kcal > (amount.kind === "count" ? LARGE_COUNT_KCAL : MAX_KCAL) || (holds.grams ?? 0) * share > MAX_GRAMS ? null : share;
}
/** The share a typed number may stand for when it can't be used as it is: what it comes to, or that many portions. */
export function shareToOffer(choice: FoodChoice, amount: Amount | null): number | null {
  if (amount?.kind !== "count") return null;
  const { holds } = choice, portions = holds.portions && (amount.unit === null || amount.unit === "serving") && !amount.size && amount.count <= 5 && amount.count !== 1;
  const share = counted(amount, holds) ?? (portions ? amount.count : null);
  return share !== null && (holds.grams ?? 0) * share <= MAX_GRAMS && (choice.kind === "meal" ? choice.kcal : num(choice.data.kcal) ?? 0) * share <= MAX_KCAL ? share : null;
}
function counted({ count, unit, size }: Measure, { alone, items, servings, measures }: Holds) {
  const asked = usual(size);
  // "medium fries" is the medium portion, though "2 fries" says nothing.
  if (unit === null && !asked) { const portion = alone ?? (size && measures.find((m) => m.size === size)?.count); return portion ? count / portion : null; }
  // 唐揚げ半分 and 一半炸鸡 are half of the plate, or of one piece.
  if (unit === "個" && count === 0.5 && items && items > 1) return null;
  // Japanese and Chinese 杯 is a cup, a glass or a rice bowl: whichever the user's own language measures the food in.
  const same = (m: Holds["measures"][number]) => m.unit === unit || (unit === "杯" && m.here && m.unit !== null && CUPS.includes(m.unit)) || (unit === "個" && m.unit === "piece") || (unit === "piece" && m.unit === "個" && m.typed);
  // Someone who typed "1 large bowl" as the serving means that one by "1 bowl".
  const match = measures.find((m) => same(m) && (usual(m.size) === asked || (m.typed && !size)));
  // The things the user's own language counts come before another language's 個.
  if (unit === "個" && !asked && items && !match?.here) return count / items;
  return match ? count / match.count : unit === "serving" && !asked && servings ? count / servings : null;
}
/** How many whole things the measures say it is, if they agree. */
function wholeOf(measures: Measure[]) {
  const counts = new Set(measures.filter((m) => isWhole(m.unit)).map((m) => m.count));
  return counts.size === 1 ? [...counts][0] : null;
}
const LOCALES = ["en", "zh-CN", "ja"];
function typicalHolds(food: TypicalFood, locale: string): Holds {
  const here = at(locale);
  const measures = [here, ...[0, 1, 2].filter((i) => i !== here)].flatMap((i) => readMeasures(food.portions[i], LOCALES[i]).map((m) => ({ ...m, here: i === here })));
  const own = measures.filter((m) => m.here), one = ONE[food.id];
  const usualSize = (list: Measure[]) => list.filter((m) => !usual(m.size));
  // A Japanese カップ is 200 ml.
  if (BY_CUP.has(food.id) && !(here === 2 && food.id === "oats")) measures.push({ count: here === 2 ? food.grams / 200 : 1, unit: "cup", size: null, here: true });
  return {
    grams: food.grams, alone: one === null ? null : one ? food.grams / one : usualSize(own)[0]?.count ?? null,
    items: one === null ? null : one ? food.grams / one : wholeOf(usualSize(own)) ?? wholeOf(usualSize(readMeasures(food.portions[0], "en"))),
    servings: 1, measures, portions: one === undefined, pours: POURS.has(food.id),
  };
}

/** Katakana reads as hiragana, so either finds the food. Capitals and accents go, but not the marks that make か into が. */
const fold = (value: string) => value.normalize("NFKC").normalize("NFD").replace(/(?![\u3099\u309a])\p{M}/gu, "").normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "")
  .replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
const SMALL_WORDS = new Set(["of", "the", "a", "an", "with", "and", "in", "or"]);
const SPELLING: Record<string, string> = { yoghurt: "yogurt", yoghurts: "yogurts", doughnut: "donut", doughnuts: "donuts" };
function words(name: string) {
  // "2%" is another word than "2".
  const all = name.normalize("NFKC").replace(/['’]/g, "").replace(/(\d) ?%/g, "$1percent ").split(/[^\p{L}\p{M}\p{N}ー]+/u).map(fold).filter(Boolean).map((w) => SPELLING[w] ?? w);
  // "an avocado" is an amount, so its first word isn't dropped: only a food with that whole name matches it.
  const main = all.filter((w, i) => !SMALL_WORDS.has(w) || (!i && /^an?$/.test(w)));
  return main.length ? main : all;
}
/** A word and what it may be the plural of. */
const singulars = (word: string) => (/^[a-z]{4,}$/.test(word) && /[^su]s$/.test(word) ? [word, word.slice(0, -1), ...(word.endsWith("es") ? [word.slice(0, -2)] : []), ...(word.endsWith("ies") ? [`${word.slice(0, -3)}y`] : [])] : [word]);
const sameWord = (a: string, b: string) => a === b || singulars(a).includes(b) || singulars(b).includes(a);
const sameName = (a: string[], b: string[]) => a.join("") === b.join("") || (a.length === b.length && a.every((w, i) => b.some((o) => sameWord(w, o)) && (!/^\d+$/.test(w) || b[i] === w)) && b.every((w) => a.some((o) => sameWord(w, o))));
/** Milk chocolate isn't chocolate milk, so in the user's own names the order counts, except around a comma. */
const sameOwn = (wanted: string[], name: string[], text: string) => sameName(wanted, name) && (/[,、，]/.test(text) || wanted.join("") === name.join("") || wanted.every((w, i) => sameWord(w, name[i])));
/** The part of a common food's name that is the food: "Pasta, plain" is pasta, "Chips / French fries" is either. */
const heads = (name: string) => name.normalize("NFKC").replace(/\(.*?\)/g, " ").split(/ \/ |・/).map((part) => part.split(/,| with /)[0]);
/** `loose` words lead to the food without naming it. */
type Titles = { full: string[][]; plain: string[][]; loose: string[][] };
const COMMON = TYPICAL_FOODS.map((food) => ({ food, titles: food.names.map((name, i): Titles => ({ full: [words(name)], plain: [...heads(name), ...(ALSO[food.id]?.[i] ?? [])].map(words), loose: (LEADS_TO[food.id]?.[i] ?? []).map(words) })) }));
type Common = (typeof COMMON)[number];
const BY_NAME = new Map(COMMON.flatMap((c) => c.food.names.map((name) => [foodKey(name), c] as const)));
/** Names that identify a common food. Chinese and Japanese share characters that can mean two foods, so neither stands for the other. */
const known = (common: Common, locale: string) => common.titles.filter((_, i) => i === 0 || i === at(locale) || at(locale) === 0);
const named = (wanted: string[], titles: Titles[]) => titles.some((t) => [...t.full, ...t.plain].some((name) => sameName(wanted, name)));
/** How well a name fits when it isn't the food's own: 3 for whole words, 2 for the start of one, 1 inside a word of a script without spaces. */
function fits(wanted: string[], { full, plain, loose }: Titles) {
  const best = (name: string[]) => {
    const each = wanted.map((w) => Math.max(0, ...name.map((n) => (sameWord(w, n) ? 3 : n.startsWith(w) && (w.length > 1 || !/^[a-z]/.test(w)) ? 2 : !/^[a-z0-9]+$/.test(w) && n.includes(w) ? 1 : 0))));
    return Math.min(...each);
  };
  // Words after the comma, such as "made with water", only narrow a food down.
  const main = [...plain, ...loose].flat();
  return wanted.some((w) => main.some((n) => sameWord(w, n) || n.startsWith(w) || (!/^[a-z0-9]+$/.test(w) && n.includes(w)))) ? Math.max(...[...full, ...plain, ...loose].map(best)) : 0;
}

const gramsText = (data: RecordData, locale: string) => (typeof data.grams === "number" && data.grams > 0 ? `${new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(data.grams)} g` : "");
/** A weight that ends the serving is the food's own, as in "1 pot (150 g)", but not in "1 scoop in 300 ml water" or "1 bar (20 g protein)". */
const OWN_WEIGHT = /^(?!.*\b(?:in|with|plus)\b).*\d ?[^\d\s()]+\)?$/i;
/**
 * What one of the user's foods holds: its serving says so, or its values are still those of a common food,
 * so that food's piece weight counts. Their own burrito can weigh anything.
 * A number in its name is only part of the name. "2 samosas" can't be halved, because its values are
 * those of whatever was logged last.
 */
function ownHolds(name: string, data: RecordData, serving: unknown, locale: string, saved: boolean): Holds {
  const text = String(serving ?? ""), weighed = readWeight(text, locale);
  const grams = (num(data.grams) ?? 0) > 0 ? num(data.grams) : weighed?.amount?.kind === "weight" && OWN_WEIGHT.test(plainText(text)) ? weighed.amount.grams : null;
  const inName = words(name), said = readMeasures(weighed ? weighed.name : text, locale, (noun) => { const word = fold(noun); return inName.some((w) => sameWord(w, word) || (!/^[a-z0-9]+$/.test(word) && w.includes(word))); }).map((m) => ({ ...m, here: true, typed: true as const }));
  const common = BY_NAME.get(foodKey(name)), typical = common ? typicalHolds(common.food, locale) : null;
  const part = common && grams ? grams / common.food.grams : null, usualKcal = common && part ? (common.food.per100[0] ?? 0) * common.food.grams * part / 100 : 0;
  const kept = common && (ONE[common.food.id] || Math.abs((num(data.kcal) ?? -99) - usualKcal) <= Math.max(1, usualKcal / 100)) ? typical : null, scaled = (n: number | null | undefined) => (n && part ? n * part : null);
  const items = wholeOf(said) ?? scaled(kept?.items);
  return {
    grams, items, alone: text.trim() ? items : scaled(kept?.alone), servings: saved ? 1 : scaled(kept?.servings),
    measures: text.trim() || !kept || !part ? said : kept.measures.map((m) => ({ ...m, count: m.count * part })),
    portions: typical ? typical.portions : !/\d/.test(plainText(name)), pours: typical ? typical.pours : true,
  };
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
function moreChoice({ id, portion, data }: MoreFood, locale: string): FoodChoice {
  const measures = portion ? readMeasures(portion, locale).map((m) => ({ ...m, here: true })) : [];
  return { kind: "typical", id: `more:${id}`, name: data.item, portion: [portion, gramsText(data, locale)].filter(Boolean).join(" · "), data, count: 0,
    holds: { grams: data.grams, reference: !portion, alone: measures[0]?.count ?? null, items: wholeOf(measures), servings: portion ? 1 : null, measures, portions: Boolean(portion), pours: false } };
}
/** Saved meals, ready to log whole. */
export const mealChoices = (rows: Row[]) => groupMeals(rows).map((m): FoodChoice & { kind: "meal" } =>
  ({ kind: "meal", id: `meal:${m.name}`, name: m.name, items: m.items.map((r) => r.data), kcal: m.kcal, holds: { grams: null, alone: 1, items: 1, servings: 1, measures: [], portions: true, pours: false } }));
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
 * One-click suggestions: what the user most often eats around this time of day, then their usual foods.
 * There are none until something has been logged; a built-in list would only guess at someone's diet.
 */
export function suggestFoods(sources: Sources, meal: Meal, locale: string, limit = 8): Own[] {
  const atMeal = new Map(sources.recent.map((f) => [f.key, f.meals[meal] ?? 0]));
  return ownFoods(sources, locale).map((choice) => ({ choice, here: atMeal.get(foodKey(choice.name)) ?? 0 }))
    .sort((a, b) => b.here - a.here || Number(b.choice.kind === "saved") - Number(a.choice.kind === "saved") || b.choice.count - a.choice.count)
    .slice(0, limit).map((o) => o.choice);
}
/** 1日分の野菜 is a name. */
const GLUED_ONE = /^1(?=[^\s\d.])/;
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
 * then common foods. Scores: 7 own name, 6 own name without its brackets, 5 own whole words, 4 a common
 * food's name, then 3, 2 and 1 as in `fits`. Text without spaces has no whole words, so there any part of
 * an own name scores 5.
 */
export function searchFoods(sources: Sources, typed: string, locale: string, limit = 8): Found {
  const all = readings(typed, locale);
  const weighed = all.find((r) => r.amount?.kind === "weight"), last = all.findLast((r) => r.amount?.kind === "count");
  // "1 moussaka" is a moussaka, but the number and the unit in "2 samosas" or "1 slice of quiche" say what its values are for.
  const one = last?.amount?.kind === "count" && last.amount.count === 1 && [null, "piece", "個"].includes(last.amount.unit) && !last.amount.size && !(last.amount.unit === null && GLUED_ONE.test(plainText(typed))) ? last : undefined;
  // A second amount beside the weight ("2 bottles 500 ml cola") leaves open what the weight is of. A number
  // written into a word (3種のチーズ, 三つ葉) is no amount, and neither is the pound in "pound cake".
  const beside = weighed && !/\bpounds? (?!of\b)/i.test(typed) ? readings(weighed.name, locale).filter((r) => r.amount) : null;
  const single = beside?.every((r) => (r.rest ? !/\d(?!\p{L})/u.test(weighed!.name) : isOne(r) || (r.amount?.kind === "count" && r.amount.unit === null && /^\d+(?=\p{L})/u.test(weighed!.name)))) ? beside.findLast((r) => isOne(r) && !GLUED_ONE.test(weighed!.name)) ?? weighed : undefined;
  const fresh = single && weighed?.amount?.kind === "weight" ? { name: single.name, grams: weighed.amount.grams } : { name: one?.name ?? typed.trim(), grams: null };
  const mine = [...mealChoices(sources.savedMeals), ...ownFoods(sources, locale)].map((choice) => {
    const short = choice.name.normalize("NFKC").replace(/\(.*?\)/g, " ");
    return { choice, name: words(choice.name), short: short.trim() ? words(short) : [], common: choice.kind === "meal" ? undefined : BY_NAME.get(foodKey(choice.name)) };
  });
  const taken = new Set(mine.flatMap((m) => (m.common ? [m.common.food.id] : [])));
  const eaten = (choice: FoodChoice) => (choice.kind === "meal" ? 0 : choice.count);
  const look = (name: string) => {
    const wanted = words(name);
    if (!wanted.length) return null;
    const own = mine.map((m) => {
      const score = sameOwn(wanted, m.name, m.choice.name) ? 7 : sameOwn(wanted, m.short, m.choice.name) || (m.common && named(wanted, known(m.common, locale))) ? 6
        : Math.max(...[{ full: [m.name], plain: [m.name], loose: [] }, ...(m.common ? known(m.common, locale) : [])].map((t) => fits(wanted, t)));
      return { score: score === 3 || (score > 0 && score < 3 && !/^[a-z0-9]+$/.test(wanted.join(""))) ? 5 : score, choice: m.choice };
    }).filter((m) => m.score > 0).sort((a, b) => b.score - a.score || eaten(b.choice) - eaten(a.choice));
    const common = COMMON.filter((c) => !taken.has(c.food.id)).map((c) => ({ score: named(wanted, known(c, locale)) ? 4 : Math.max(named(wanted, c.titles) ? 3 : 0, ...known(c, locale).map((t) => fits(wanted, t))), food: c.food })).filter((m) => m.score > 0)
      .sort((a, b) => b.score - a.score);
    // Leave room for common foods, so a long list of own foods can't hide them.
    const shown = own.slice(0, common.length ? limit - Math.min(2, common.length) : limit);
    const list = [...shown, ...common.slice(0, limit - shown.length).map((m) => ({ score: m.score, choice: typicalChoice(m.food, locale) }))].sort((a, b) => b.score - a.score);
    return { choices: list.map((m) => m.choice), sure: list.length > 0 && [7, 6, 4].includes(list[0].score) && list[1]?.score !== list[0].score };
  };
  const results = all.flatMap((r) => {
    const result = look(r.name);
    // What is left once every number is taken out only offers. So does a weight of oatmeal, which may be dry.
    const dry = DRY.has(foodKey(r.name)) && (r.amount?.kind === "weight" || (r.amount?.kind === "count" && r.amount.unit === "cup")) && result?.choices.some((c, i) => !i && BY_NAME.get(foodKey(c.name))?.food.id === "oats");
    return result ? [{ ...result, name: r.name, sure: result.sure && !r.rest && !dry, amount: r.amount }] : [];
  });
  const best = results.find((r) => r.sure) ?? results.find((r) => r.choices.length);
  // A larger catalogue fills the places that are left, or answers where nothing else does. What an amount means stays as it was.
  const more = (name: string, listed: FoodChoice[]) => {
    const names = new Set(listed.map((c) => foodKey(c.name))), wanted = words(name);
    if (!/\p{L}/u.test(name) || listed.length >= limit) return [];
    return moreFoods(name, locale, limit * 2).filter((m) => !COMMON.some((c) => c.food.fdc === m.fdc) && !names.has(foodKey(m.data.item))).slice(0, limit - listed.length)
      .map((m) => ({ named: sameName(wanted, words(m.data.item)), choice: moreChoice(m, locale) }));
  };
  if (best) return { amount: best.amount, choices: [...best.choices, ...more(best.name, best.choices).map((m) => m.choice)], sure: best.sure, fresh };
  for (const r of all) {
    const found = more(r.name, []).sort((a, b) => Number(b.named) - Number(a.named));
    if (found.length) return { amount: r.amount, choices: found.map((m) => m.choice), sure: !r.rest && found[0].named && !found[1]?.named, fresh };
  }
  return { amount: null, choices: [], sure: false, fresh };
}
