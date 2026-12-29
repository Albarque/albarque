import { PARTIAL_DAY_KCAL, type DayTotals, type FoodShare, type Nutrient } from "./model";
/** What a week (or month) of logs says, and the one thing worth doing about it. */
export type NextStep =
  /** Too few whole days to say anything; `days` are the ones worth filling in. */
  | { kind: "log"; days: string[] }
  /** Losing clearly faster than planned. */
  | { kind: "pace" }
  | { kind: "protein" | "fibre"; missed: number; known: number; gap: number; foods: { name: string; amount: number }[] }
  | { kind: "salt"; missed: number; known: number; foods: { name: string; amount: number }[] }
  | { kind: "above" | "below"; by: number; foods: { name: string; amount: number }[] }
  | { kind: "steady" }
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
/** Foods without a value may hold up to this share of a day's calories before the day counts as unknown. */
const UNKNOWN_SHARE = 0.15;
export const isWhole = (day: DayTotals) => day.sums.kcal >= PARTIAL_DAY_KCAL;
const mean = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);
/**
 * How many days met a minimum (or stayed under a maximum). Foods without a value can only make the
 * real total higher, so such a day still counts once its known total settles the question.
 */
function tally(days: DayTotals[], field: Nutrient, limit: number | undefined, most = false): Tally {
  let met = 0, known = 0;
  const values: number[] = [];
  for (const day of days) {
    const unknown = (day.unknown[field] ?? 0) / Math.max(day.sums.kcal, 1) > UNKNOWN_SHARE;
    const value = day.sums[field];
    if (!unknown) values.push(value);
    if (limit === undefined) continue;
    const settled = value >= limit && !(most && value === limit);
    if (unknown && !settled) continue;
    known++;
    if (most ? value <= limit : value >= limit) met++;
  }
  const average = mean(values);
  return { met, known, average: average === null ? null : Math.round(average * 10) / 10 };
}
/** The user's own foods with the most of a nutrient in one go, or that added the most over the period. */
function sources(foods: FoodShare[], field: Nutrient, least: number, whole = false) {
  return foods.map((f) => ({ name: f.name, amount: whole ? f.sums[field] : f.sums[field] / Math.max(f.count, 1) }))
    .filter((f) => f.amount >= least).sort((a, b) => b.amount - a.amount).slice(0, 3).map((f) => ({ name: f.name, amount: Math.round(f.amount * (field === "salt_g" ? 10 : 1)) / (field === "salt_g" ? 10 : 1) }));
}
export function reviewDays(input: { days: DayTotals[]; before: DayTotals[]; foods: FoodShare[] }, targets: Record<string, number> | null): Review {
  const { days, foods } = input;
  const whole = days.filter(isWhole);
  const partial = days.filter((d) => d.entries > 0 && !isWhole(d)).map((d) => d.date);
  const empty = days.filter((d) => !d.entries).map((d) => d.date);
  const average = mean(whole.map((d) => d.sums.kcal));
  const earlier = input.before.filter(isWhole);
  const before = earlier.length >= ENOUGH && whole.length >= ENOUGH ? mean(earlier.map((d) => d.sums.kcal)) : null;
  const protein = tally(whole, "protein_g", targets?.protein_g);
  const fibre = tally(whole, "fibre_g", targets?.fibre_g);
  const salt = tally(whole, "salt_g", targets?.salt_max_g, true);
  const watered = days.filter((d) => d.water !== null);
  const water = mean(watered.map((d) => d.water!));
  const often = (t: Tally) => t.known >= ENOUGH && t.known - t.met >= t.known / 2;
  const step = ((): NextStep => {
    if (whole.length < ENOUGH) return { kind: "log", days: [...partial, ...empty].sort().slice(-3) };
    if (!targets || average === null) return { kind: "none" };
    if (targets.pace_known > 0 && targets.pace_gap < -0.3 && targets.trend_kg_week < 0) return { kind: "pace" };
    // Eating too little matters more than any single nutrient.
    if (average < targets.kcal_low) return { kind: "below", by: Math.round((targets.kcal_low - average) / 10) * 10, foods: sources(foods, "kcal", 150) };
    const short = (field: "protein_g" | "fibre_g", t: Tally, least: number) =>
      ({ missed: t.known - t.met, known: t.known, gap: Math.max(1, Math.round(targets[field] - (t.average ?? targets[field]))), foods: sources(foods, field, least) });
    if (often(protein) && (protein.average ?? 0) < targets.protein_g) return { kind: "protein", ...short("protein_g", protein, 8) };
    if (average > targets.kcal_high) return { kind: "above", by: Math.round((average - targets.kcal_high) / 10) * 10, foods: sources(foods, "kcal", 150, true) };
    if (often(salt)) return { kind: "salt", missed: salt.known - salt.met, known: salt.known, foods: sources(foods, "salt_g", 0.8) };
    if (often(fibre) && (fibre.average ?? 0) < targets.fibre_g) return { kind: "fibre", ...short("fibre_g", fibre, 2) };
    return { kind: "steady" };
  })();
  return {
    days: days.length, whole, partial, empty, average: average === null ? null : Math.round(average / 10) * 10,
    change: average !== null && before !== null ? Math.round((average - before) / 10) * 10 : null,
    inRange: targets ? whole.filter((d) => d.sums.kcal >= targets.kcal_low && d.sums.kcal <= targets.kcal_high).length : 0,
    protein, fibre, salt, water: water === null ? null : Math.round(water / 50) * 50,
    minutes: days.reduce((a, d) => a + d.minutes, 0), activeDays: days.filter((d) => d.minutes > 0).length, step,
  };
}
