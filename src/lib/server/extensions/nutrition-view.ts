import { foodKey, knownFoods, pastMeals, RECENT_DAYS, sumFoods, num, PARTIAL_DAY_KCAL, type DayTotals, type FoodShare, type NutritionData, type Row } from "@/lib/extensions/nutrition/model";
import { MEASURE_DAYS, MEASURES, READINGS } from "@/lib/extensions/nutrition/measures";
import { addDays, matchText } from "@/lib/extensions/records";
import type { compute, ExtensionContext } from "./runtime";
import type { StoredRecord } from "./store";
type Computed = (tool: string) => ReturnType<typeof compute>;
const row = ({ id, data }: StoredRecord): Row => ({ id, data });
const byDay = (rows: StoredRecord[]) => {
  const days = new Map<string, StoredRecord[]>();
  for (const r of rows) days.set(String(r.data.date), [...(days.get(String(r.data.date)) ?? []), r]);
  return days;
};
/** Totals for every day from `from` to `to`, including days with nothing logged. */
function dayTotals(from: string, to: string, food: StoredRecord[], water: StoredRecord[], exercise: StoredRecord[]): DayTotals[] {
  const [foods, drinks, activity] = [byDay(food), byDay(water), byDay(exercise)];
  const days: DayTotals[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const eaten = foods.get(date) ?? [], drunk = drinks.get(date);
    days.push({
      date, entries: eaten.length, ...sumFoods(eaten),
      water: drunk ? drunk.reduce((a, r) => a + (num(r.data.ml) ?? 0), 0) : null,
      minutes: (activity.get(date) ?? []).reduce((a, r) => a + (num(r.data.minutes) ?? 0), 0),
    });
  }
  return days;
}
function shares(food: StoredRecord[]): FoodShare[] {
  const foods = new Map<string, StoredRecord[]>();
  for (const r of food) foods.set(foodKey(r.data.item), [...(foods.get(foodKey(r.data.item)) ?? []), r]);
  return [...foods.values()].map((rows) => ({ name: String(rows[0].data.item), count: rows.length, sums: sumFoods(rows).sums }))
    .sort((a, b) => b.sums.kcal - a.sums.kcal).slice(0, 200);
}
/**
 * What the Nutrition screens draw: the same records the view's blocks use, shaped for logging and
 * for the weekly review. `at` moves Today to an earlier day; a later one is ignored.
 */
export async function nutritionView(context: ExtensionContext, view: string, computed: Computed): Promise<NutritionData | undefined> {
  if (!["today", "week", "measurements", "foods", "goals"].includes(view)) return undefined;
  const { records, today } = context;
  const [target, daily] = await Promise.all([computed("targets"), computed("daily_goals")]);
  const base = { targets: target.ok ? target.outputs : null, missing: target.ok ? [] : target.missing, waterGoal: daily.ok ? daily.outputs.water_ml ?? null : null, today };
  const saved = async () => {
    const [foods, meals] = await Promise.all([records.list("saved_foods"), records.list("saved_meals")]);
    return { savedFoods: foods.map(row).sort((a, b) => String(a.data.name).localeCompare(String(b.data.name), undefined, { numeric: true })), savedMeals: meals.map(row) };
  };
  const recent = (day?: string) => records.list("food_entries", { from: addDays(today, 1 - RECENT_DAYS), to: today }).then((rows) => ({ rows, foods: knownFoods(rows, day) }));
  if (view === "foods") return { ...base, view, recent: (await recent()).foods, ...await saved() };
  if (view === "measurements") {
    const collections = context.manifest.collections.filter((c) => c.measures || c.id === READINGS);
    const settings = [...new Map(collections.flatMap((c) => c.measures ?? []).flatMap(({ share }) => (share ? [share.field, ...share.also ?? []].map((field) => [`${share.collection}.${field}`, { collection: share.collection, field }] as const) : [])))];
    const [lists, own, profile, shared] = await Promise.all([
      Promise.all(collections.map((c) => records.list(c.id, { from: addDays(today, 1 - MEASURE_DAYS), to: today }))), records.list(MEASURES), records.single("profile"),
      Promise.all(settings.map(([, share]) => records.single(share.collection))),
    ]);
    const readings = Object.fromEntries(collections.map((c, i) => [c.id, lists[i].map(row)]));
    const month = (readings.body_stats ?? []).filter((r) => String(r.data.date) > addDays(today, -30));
    return {
      ...base, view, readings, own: own.map(row), profile: profile?.data ?? null, weighDays: new Set(month.map((r) => r.data.date)).size,
      sharing: Object.fromEntries(settings.map(([name, share], i) => [name, shared[i]?.data[share.field] === true])),
    };
  }
  if (view === "goals") {
    const from = addDays(today, 1 - RECENT_DAYS);
    const [weights, profile, food] = await Promise.all([records.list("body_stats", { from, to: today }), records.single("profile"), records.list("food_entries", { from: addDays(today, -30), to: addDays(today, -1) })]);
    const month = weights.filter((r) => String(r.data.date) > addDays(today, -30));
    return { ...base, view, weights: weights.map(row), profile: profile?.data ?? null, logged: [...byDay(food).values()].filter((rows) => sumFoods(rows).sums.kcal >= PARTIAL_DAY_KCAL).length, weighDays: byDay(month).size };
  }
  if (view === "week") {
    // Complete days only: today is still being eaten.
    const length = context.period === 30 ? 30 : 7;
    const to = addDays(today, -1), from = addDays(today, -length), start = addDays(from, -length);
    const read = (collection: string) => records.list(collection, { from: start, to });
    const [food, water, exercise, weights] = await Promise.all([read("food_entries"), read("water"), read("exercise"), records.list("body_stats", { from: start, to: today })]);
    const days = dayTotals(start, to, food, water, exercise);
    const first = weights.findLast((r) => String(r.data.date) >= from) ?? undefined, last = weights[0];
    const before = weights.find((r) => String(r.data.date) < from), earlier = before ?? first;
    return {
      ...base, view, days: days.slice(length), before: days.slice(0, length), foods: shares(food.filter((r) => String(r.data.date) >= from)),
      weight: last && earlier && first && last.id !== earlier.id ? { from: Number(earlier.data.weight_kg), to: Number(last.data.weight_kg), ...(!before && { within: true }) } : null,
    };
  }
  const date = context.at && context.at < today ? context.at : today;
  const on = (collection: string) => records.list(collection, { from: date, to: date });
  const [entries, water, exercise, weights, known, before, activity, foods] = await Promise.all([
    on("food_entries"), on("water"), on("exercise"), records.list("body_stats", { to: date, limit: 1 }), recent(date),
    records.list("food_entries", { from: addDays(date, -14), to: addDays(date, -1) }),
    records.list("exercise", { from: addDays(today, 1 - RECENT_DAYS), to: today }), saved(),
  ]);
  const activities = [...new Map(activity.map((r) => [matchText(r.data.activity), String(r.data.activity).trim()])).values()].slice(0, 12);
  return {
    ...base, view: "today", date, entries: entries.map(row).reverse(), water: water.map(row), exercise: exercise.map(row).reverse(),
    weight: weights[0] ? { date: String(weights[0].data.date), kg: Number(weights[0].data.weight_kg) } : null,
    recent: known.foods.slice(0, 300), past: pastMeals(before.map(row), date), ...foods, activities,
  };
}
