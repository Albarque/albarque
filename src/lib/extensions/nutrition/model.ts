import { matchText, type RecordData } from "../records";
/** Meals, foods and amounts of the Nutrition extension, shared by its server view and its screens. */
export const MEALS = ["breakfast", "lunch", "dinner", "snack"] as const;
export type Meal = (typeof MEALS)[number];
export const NUTRIENTS = ["kcal", "protein_g", "fat_g", "carbs_g", "fibre_g", "salt_g"] as const;
export type Nutrient = (typeof NUTRIENTS)[number];
/**
 * A day under this many calories was most likely logged only in part. Such days are left out of
 * averages and of the maintenance estimate, so a forgotten dinner can't lower anyone's target.
 */
export const PARTIAL_DAY_KCAL = 800;
/** Foods without a value may hold up to this share of a day's calories before the day counts as unknown. */
export const UNKNOWN_SHARE = 0.15;
/** How far back "foods you've had before" reaches. */
export const RECENT_DAYS = 90;
export type Row = { id: string; data: RecordData };
/** A food logged before: its newest values, and how often it was eaten at each meal. */
export type KnownFood = { key: string; name: string; data: RecordData; count: number; last: string; meals: Partial<Record<Meal, number>> };
/** The newest earlier day a meal was logged, to log it again whole. */
export type PastMeal = { date: string; meal: Meal; items: Row[] };
/** A day's totals. `unknown` is the calories of foods that have no value for that nutrient. */
export type DayTotals = {
  date: string;
  entries: number;
  sums: Record<Nutrient, number>;
  unknown: Partial<Record<Nutrient, number>>;
  water: number | null;
  minutes: number;
};
/** A food's share of a period. */
export type FoodShare = { name: string; count: number; sums: Record<Nutrient, number> };
export type NutritionData = {
  /** Outputs of the `targets` tool, or null while the profile lacks something it needs. */
  targets: Record<string, number> | null;
  missing: string[];
  waterGoal: number | null;
  today: string;
} & (
  | { view: "today"; date: string; entries: Row[]; water: Row[]; exercise: Row[]; weight: { date: string; kg: number } | null; recent: KnownFood[]; past: PastMeal[]; savedFoods: Row[]; savedMeals: Row[]; activities: string[] }
  /** `weight.within`: its `from` is the first weigh-in of this period, as there is none before it. */
  | { view: "week"; days: DayTotals[]; before: DayTotals[]; foods: FoodShare[]; weight: { from: number; to: number; within?: true } | null }
  | { view: "foods"; recent: KnownFood[]; savedFoods: Row[]; savedMeals: Row[] }
  | { view: "goals"; weights: Row[]; profile: RecordData | null; logged: number; weighDays: number }
  /** `readings` are newest first, by collection. `sharing` holds the settings that let an assistant read them, as `collection.field`. */
  | { view: "measurements"; readings: Record<string, Row[]>; own: Row[]; sharing: Record<string, boolean>; profile: RecordData | null; weighDays: number }
);
export const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
const round = (value: number, places: number) => Math.round(value * 10 ** places) / 10 ** places;
const PLACES: Record<Nutrient | "grams", number> = { kcal: 0, protein_g: 1, fat_g: 1, carbs_g: 1, fibre_g: 1, salt_g: 2, grams: 1 };
export const tidyAmount = (field: Nutrient | "grams", value: number) => round(value, PLACES[field]);
/** The same food in another amount. Values nobody entered stay unknown. */
export function scaleFood(data: RecordData, factor: number): RecordData {
  const next = { ...data };
  for (const field of ["grams", ...NUTRIENTS] as const) {
    const value = num(data[field]);
    if (value !== null) next[field] = tidyAmount(field, value * factor);
  }
  return next;
}
/** Calories from protein, carbohydrate and fat (4, 4 and 9 kcal a gram). Null when none is known. */
export function kcalFromMacros(protein: number | null, fat: number | null, carbs: number | null) {
  if (protein === null && fat === null && carbs === null) return null;
  return Math.round((protein ?? 0) * 4 + (fat ?? 0) * 9 + (carbs ?? 0) * 4);
}
export const KJ_PER_KCAL = 4.184;
/** Grams of salt in milligrams of sodium. */
export const saltFromSodium = (mg: number) => round((mg * 2.54) / 1000, 2);
/** Whether a food's numbers are an estimate, so totals that include it show "≈". */
export function isEstimate(data: RecordData) {
  if (data.confidence === "high") return false;
  return data.confidence === "low" || data.confidence === "medium" || data.source === "photo_estimate" || data.source === "text";
}
export function sumFoods(rows: { data: RecordData }[]) {
  const sums = Object.fromEntries(NUTRIENTS.map((n) => [n, 0])) as Record<Nutrient, number>;
  const unknown: Partial<Record<Nutrient, number>> = {};
  for (const { data } of rows) {
    for (const n of NUTRIENTS) {
      const value = num(data[n]);
      if (value !== null) sums[n] += value;
      else unknown[n] = (unknown[n] ?? 0) + Math.max(num(data.kcal) ?? 0, 1);
    }
  }
  for (const n of NUTRIENTS) sums[n] = round(sums[n], n === "salt_g" ? 2 : 1);
  return { sums, unknown };
}
/** The meal a time of day points to. Late nights are a snack rather than an early breakfast. */
export function mealAt(hour: number): Meal {
  if (hour >= 4 && hour < 11) return "breakfast";
  if (hour >= 11 && hour < 15) return "lunch";
  if (hour >= 17 && hour < 22) return "dinner";
  return "snack";
}
/** Where the next food most likely goes: by the clock today, and the first gap on an earlier day. */
export function likelyMeal(date: string, today: string, hour: number, entries: Row[]): Meal {
  if (date === today) return mealAt(hour);
  return MEALS.find((meal) => !entries.some((r) => r.data.meal === meal)) ?? "snack";
}
/** Foods logged this many minutes apart were eaten together. */
const TOGETHER_MINUTES = 45;
const USUAL_MINUTES: Record<Meal, number> = { breakfast: 8 * 60, lunch: 12 * 60 + 30, dinner: 19 * 60, snack: 24 * 60 };
const minutesOf = (time: unknown) => {
  const [, hours, minutes] = /^(\d{1,2}):(\d{2})$/.exec(String(time ?? "")) ?? [];
  return hours === undefined ? null : Number(hours) * 60 + Number(minutes);
};
export type Sitting = { key: string; time: string | null; meal: Meal | null; rows: Row[] };
/**
 * A day as it was eaten: foods with a time are put together when they are close, in order. Older
 * entries without one stay under the meal they were logged for, at the hour that meal usually is.
 */
export function sittings(rows: Row[]): Sitting[] {
  const known = (row: Row) => (MEALS.includes(row.data.meal as Meal) ? row.data.meal as Meal : null);
  const timed = rows.flatMap((row) => { const at = minutesOf(row.data.meal_time); return at === null ? [] : [{ row, at }]; }).sort((a, b) => a.at - b.at);
  const groups: { at: number; last: number; sitting: Sitting }[] = [];
  for (const { row, at } of timed) {
    const open = groups.at(-1);
    if (open && at - open.last <= TOGETHER_MINUTES) { open.sitting.rows.push(row); open.last = at; }
    else groups.push({ at, last: at, sitting: { key: `at-${row.id}`, time: String(row.data.meal_time), meal: known(row), rows: [row] } });
  }
  const untimed = rows.filter((row) => minutesOf(row.data.meal_time) === null);
  for (const meal of [...MEALS, null]) {
    const own = untimed.filter((row) => known(row) === meal);
    if (own.length) groups.push({ at: meal ? USUAL_MINUTES[meal] : 25 * 60, last: 0, sitting: { key: meal ?? "other", time: null, meal, rows: own } });
  }
  return groups.sort((a, b) => a.at - b.at).map((g) => g.sitting);
}
export const foodKey = (name: unknown) => matchText(name) || String(name ?? "").trim().toLowerCase();
/**
 * Every food in `rows` (newest first) once, with its newest values. `day` is being looked at: its
 * foods are listed but not counted, so suggestions keep their order while a meal is being logged.
 */
export function knownFoods(rows: Row[], day?: string): KnownFood[] {
  const foods = new Map<string, KnownFood>();
  for (const { data } of rows) {
    const name = String(data.item ?? "").trim();
    const key = foodKey(name);
    if (!key) continue;
    const { date: _date, meal: _meal, meal_time: _time, meal_zone: _zone, ...values } = data;
    void [_date, _meal, _time, _zone];
    const food = foods.get(key) ?? { key, name, data: values, count: 0, last: String(data.date), meals: {} };
    if (data.date !== day) {
      food.count++;
      const meal = data.meal as Meal;
      if (MEALS.includes(meal)) food.meals[meal] = (food.meals[meal] ?? 0) + 1;
    }
    foods.set(key, food);
  }
  return [...foods.values()].sort((a, b) => b.count - a.count || b.last.localeCompare(a.last) || a.name.localeCompare(b.name));
}
/** For each meal, the newest earlier day it was logged. `rows` are newest first. */
export function pastMeals(rows: Row[], day: string): PastMeal[] {
  return MEALS.flatMap((meal) => {
    const own = rows.filter((r) => r.data.meal === meal && String(r.data.date) < day);
    if (!own.length) return [];
    const date = String(own[0].data.date);
    return [{ date, meal, items: own.filter((r) => r.data.date === date).reverse() }];
  });
}
/** Saved meals are stored one row per food; put them back together, foods in the order they were saved. */
export function groupMeals(rows: Row[]) {
  const meals = new Map<string, Row[]>();
  for (const row of rows) {
    const name = String(row.data.name ?? "").trim();
    if (name) meals.set(name, [...(meals.get(name) ?? []), row]);
  }
  return [...meals].map(([name, items]) => ({ name, items: items.reverse(), kcal: Math.round(sumFoods(items).sums.kcal) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
