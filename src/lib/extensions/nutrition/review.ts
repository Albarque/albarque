import { PARTIAL_DAY_KCAL, UNKNOWN_SHARE, type DayTotals, type FoodShare, type Nutrient } from "./model";
import { dayRanges, standing, TRACKED, type DayRange, type DayRanges, type Standing, type Tracked } from "./ranges";
/** What a week (or month) of logs says, and the one thing worth doing about it. */
export type NextStep =
  /** Too few whole days to say anything; `days` are the ones worth filling in. */
  | { kind: "log"; days: string[] }
  /** Losing clearly faster than planned, or at all when `low`: at or under the healthy range. */
  | { kind: "pace"; low?: true }
  | { kind: "protein" | "fibre"; missed: number; known: number; gap: number; foods: { name: string; amount: number }[] }
  | { kind: "salt"; missed: number; known: number; foods: { name: string; amount: number }[] }
  | { kind: "above" | "below"; by: number; foods: { name: string; amount: number }[] }
  /** Nothing to change. `above`: the average is over the range, at a weight where that is no reason to eat less. */
  | { kind: "steady"; above?: true }
  /** There is no profile, so there is nothing to compare with. */
  | { kind: "none" };
export type Tally = { met: number; known: number; average: number | null };
export type Review = {
  days: number;
  /** Days with a whole day's food, in date order. Averages use only these. */
  whole: DayTotals[];
  partial: string[];
  empty: string[];
  average: number | null;
  /** The change in average calories from the period before, or null when there is too little to compare. */
  change: number | null;
  inRange: number;
  ranges: DayRanges;
  /** How each amount did against its range. Water counts the days it was logged, the rest whole days. */
  tallies: Record<Tracked, Tally>;
  protein: Tally;
  fibre: Tally;
  salt: Tally;
  water: number | null;
  minutes: number;
  activeDays: number;
  step: NextStep;
};
/** Whole days needed before the review draws a conclusion. */
const ENOUGH = 3;
export const isWhole = (day: DayTotals) => day.sums.kcal >= PARTIAL_DAY_KCAL;
/** Whether foods without a value hold too much of a day for its total to mean anything. */
const vague = (day: DayTotals, field: Nutrient) => (day.unknown[field] ?? 0) / Math.max(day.sums.kcal, 1) > UNKNOWN_SHARE;
/** What the report can draw by day. */
export type Metric = Tracked | "minutes";
/** A day's amount, or null when nothing was logged. `sure` is false when the real one is likely higher. */
export function dayAmount(day: DayTotals, metric: Metric): { value: number | null; sure: boolean } {
  if (metric === "water") return { value: day.water, sure: true };
  if (metric === "minutes") return { value: day.minutes || null, sure: true };
  if (!day.entries) return { value: null, sure: true };
  return { value: day.sums[metric], sure: isWhole(day) && (metric === "kcal" || !vague(day, metric)) };
}
const mean = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);
/**
 * Where a day stood, or null when its log can't tell. Foods without a value can only make the real
 * total higher, so such a day still counts once what is known settles the question: over, or past a
 * minimum with no top.
 */
export function dayStanding(day: DayTotals, range: DayRange): Standing | null {
  const { name } = range, value = name === "water" ? day.water : day.sums[name];
  if (value === null || (name !== "water" && !isWhole(day))) return null;
  const state = standing(range, value);
  return dayAmount(day, name).sure || state === "over" || (state === "in" && (range.high === null || range.soft)) ? state : null;
}
/** How many days stood within a range. */
function tally(days: DayTotals[], range: DayRange): Tally {
  const states = days.flatMap((day) => dayStanding(day, range) ?? []);
  const average = mean(days.flatMap((day) => { const { value, sure } = dayAmount(day, range.name); return sure && value !== null ? [value] : []; }));
  return { met: states.filter((state) => state === "in").length, known: states.length, average: average === null ? null : Math.round(average * 10) / 10 };
}
/** The foods that added the most of something over a period, with their share of the whole. */
export function topFoods(foods: FoodShare[], field: Nutrient, count = 5) {
  const all = foods.reduce((a, f) => a + f.sums[field], 0);
  return foods.filter((f) => f.sums[field] > 0).sort((a, b) => b.sums[field] - a.sums[field]).slice(0, count)
    .map((f) => ({ name: f.name, times: f.count, amount: f.sums[field], share: f.sums[field] / all }));
}
/** Where calories came from, in percent that add up to 100. Null when too few whole days have all three values. */
export function calorieSplit(days: DayTotals[]) {
  const known = days.filter((d) => isWhole(d) && !vague(d, "protein_g") && !vague(d, "carbs_g") && !vague(d, "fat_g"));
  const parts = ([["protein_g", 4], ["carbs_g", 4], ["fat_g", 9]] as const).map(([name, kcal]) => ({ name, kcal: known.reduce((a, d) => a + d.sums[name] * kcal, 0) }));
  const all = parts.reduce((a, p) => a + p.kcal, 0);
  if (!all) return null;
  const shares = parts.map((p) => ({ name: p.name, percent: Math.round((p.kcal / all) * 100) }));
  shares[1].percent = 100 - shares[0].percent - shares[2].percent;
  return { days: known.length, shares };
}
/** The user's own foods with the most of a nutrient in one go, or that added the most over the period. */
function sources(foods: FoodShare[], field: Nutrient, least: number, whole = false) {
  return foods.map((f) => ({ name: f.name, amount: whole ? f.sums[field] : f.sums[field] / Math.max(f.count, 1) }))
    .filter((f) => f.amount >= least).sort((a, b) => b.amount - a.amount).slice(0, 3).map((f) => ({ name: f.name, amount: Math.round(f.amount * (field === "salt_g" ? 10 : 1)) / (field === "salt_g" ? 10 : 1) }));
}
export function reviewDays(input: { days: DayTotals[]; before: DayTotals[]; foods: FoodShare[] }, targets: Record<string, number> | null, waterGoal: number | null = null): Review {
  const { days, foods } = input;
  const whole = days.filter(isWhole);
  const partial = days.filter((d) => d.entries > 0 && !isWhole(d)).map((d) => d.date);
  const empty = days.filter((d) => !d.entries).map((d) => d.date);
  const average = mean(whole.map((d) => d.sums.kcal));
  const earlier = input.before.filter(isWhole);
  const before = earlier.length >= ENOUGH && whole.length >= ENOUGH ? mean(earlier.map((d) => d.sums.kcal)) : null;
  const watered = days.filter((d) => d.water !== null);
  const ranges = dayRanges(targets, waterGoal);
  const tallies = Object.fromEntries(TRACKED.map((name) => [name, tally(name === "water" ? watered : whole, ranges.of[name])])) as Record<Tracked, Tally>;
  const { protein_g: protein, fibre_g: fibre, salt_g: salt } = tallies;
  const water = mean(watered.map((d) => d.water!));
  const often = (t: Tally) => t.known >= ENOUGH && t.known - t.met >= t.known / 2;
  const step = ((): NextStep => {
    if (whole.length < ENOUGH) return { kind: "log", days: [...partial, ...empty].sort().slice(-3) };
    if (!targets || average === null) return { kind: "none" };
    // At or under the healthy range, losing any weight that weigh-ins can show is too much, and eating less is never the advice.
    const low = targets.weight_now <= targets.healthy_min_kg;
    if (targets.pace_known > 0 && targets.pace_gap < (low ? -0.15 : -0.3) && targets.trend_kg_week < 0) return { kind: "pace", ...(low && { low }) };
    // Eating too little matters more than any single nutrient.
    if (average < targets.kcal_low) return { kind: "below", by: Math.round((targets.kcal_low - average) / 10) * 10, foods: sources(foods, "kcal", 150) };
    const short = (field: "protein_g" | "fibre_g", t: Tally, least: number) =>
      ({ missed: t.known - t.met, known: t.known, gap: Math.max(1, Math.round(targets[field] - (t.average ?? targets[field]))), foods: sources(foods, field, least) });
    if (often(protein) && (protein.average ?? 0) < targets.protein_g) return { kind: "protein", ...short("protein_g", protein, 8) };
    const above = average > targets.kcal_high;
    if (above && !low) return { kind: "above", by: Math.round((average - targets.kcal_high) / 10) * 10, foods: sources(foods, "kcal", 150, true) };
    if (often(salt)) return { kind: "salt", missed: salt.known - salt.met, known: salt.known, foods: sources(foods, "salt_g", 0.8) };
    if (often(fibre) && (fibre.average ?? 0) < targets.fibre_g) return { kind: "fibre", ...short("fibre_g", fibre, 2) };
    return { kind: "steady", ...(above && { above }) };
  })();
  return {
    days: days.length, whole, partial, empty, average: average === null ? null : Math.round(average / 10) * 10,
    change: average !== null && before !== null ? Math.round((average - before) / 10) * 10 : null,
    inRange: tallies.kcal.met, ranges, tallies, protein, fibre, salt, water: water === null ? null : Math.round(water / 50) * 50,
    minutes: days.reduce((a, d) => a + d.minutes, 0), activeDays: days.filter((d) => d.minutes > 0).length, step,
  };
}
