import { describe, expect, it } from "vitest";
import type { RecordData } from "../records";
import { groupMeals, isEstimate, kcalFromMacros, knownFoods, likelyMeal, pastMeals, saltFromSodium, scaleFood, sumFoods, type DayTotals, type Row } from "./model";
import { reviewDays } from "./review";
import { searchFoods, suggestFoods } from "./search";
import { TYPICAL_FOODS } from "./typical-foods";

let n = 0;
const row = (data: RecordData): Row => ({ id: String(n++), data });
const food = (date: string, meal: string, item: string, kcal = 100, extra: RecordData = {}) => row({ date, meal, item, kcal, ...extra });

describe("food values", () => {
  it("scales what is known and leaves unknown values unknown", () => {
    expect(scaleFood({ item: "Rice", grams: 180, kcal: 281, protein_g: 4.9, salt_g: null }, 0.5)).toEqual({ item: "Rice", grams: 90, kcal: 141, protein_g: 2.5, salt_g: null });
  });
  it("works out calories from macros and salt from sodium", () => {
    expect(kcalFromMacros(10, 5, 20)).toBe(165);
    expect(kcalFromMacros(null, null, null)).toBeNull();
    expect(saltFromSodium(2000)).toBe(5.08);
  });
  it("says which nutrients have foods without a value", () => {
    const { sums, unknown } = sumFoods([row({ kcal: 300, protein_g: 10 }), row({ kcal: 500 })]);
    expect(sums).toMatchObject({ kcal: 800, protein_g: 10, salt_g: 0 });
    expect(unknown).toMatchObject({ protein_g: 500, salt_g: 800 });
    expect(unknown.kcal).toBeUndefined();
  });
  it("marks guesses and typical values as estimates, but not labels or typed values", () => {
    const rough: RecordData[] = [{ confidence: "low" }, { source: "photo_estimate" }, { source: "text", confidence: "medium" }];
    const known: RecordData[] = [{ source: "label", confidence: "high" }, { source: "manual" }, { source: "saved" }];
    expect(rough.map(isEstimate)).toEqual([true, true, true]);
    expect(known.map(isEstimate)).toEqual([false, false, false]);
  });
});

describe("meals", () => {
  it("follows the clock today, and the first gap on an earlier day", () => {
    expect([3, 8, 12, 16, 19, 23].map((hour) => likelyMeal("2026-12-30", "2026-12-30", hour, []))).toEqual(["snack", "breakfast", "lunch", "snack", "dinner", "snack"]);
    expect(likelyMeal("2026-12-29", "2026-12-30", 8, [food("2026-12-29", "breakfast", "Toast")])).toBe("lunch");
  });
  it("keeps the newest values of a food and doesn't count the day being logged", () => {
    const foods = knownFoods([food("2026-12-30", "lunch", "Rice", 300), food("2026-12-29", "lunch", "rice", 280), food("2026-12-28", "dinner", "RICE", 250)], "2026-12-30");
    expect(foods).toHaveLength(1);
    expect(foods[0]).toMatchObject({ name: "Rice", count: 2, last: "2026-12-30", meals: { lunch: 1, dinner: 1 }, data: { kcal: 300 } });
  });
  it("finds each meal's newest earlier day, and groups saved meals by name", () => {
    const past = pastMeals([food("2026-12-30", "lunch", "Now"), food("2026-12-28", "lunch", "Soup"), food("2026-12-28", "lunch", "Bread"), food("2026-12-27", "lunch", "Old")], "2026-12-30");
    expect(past).toEqual([{ date: "2026-12-28", meal: "lunch", items: [expect.objectContaining({ data: expect.objectContaining({ item: "Bread" }) }), expect.objectContaining({ data: expect.objectContaining({ item: "Soup" }) })] }]);
    expect(groupMeals([row({ name: "Set", item: "B", kcal: 50 }), row({ name: "Set", item: "A", kcal: 100 })])).toMatchObject([{ name: "Set", kcal: 150, items: [{ data: { item: "A" } }, { data: { item: "B" } }] }]);
  });
});

describe("finding a food", () => {
  const sources = {
    recent: knownFoods([food("2026-12-29", "breakfast", "Porridge", 320), food("2026-12-28", "breakfast", "Porridge", 320), food("2026-12-28", "dinner", "Rice bowl", 600)]),
    savedFoods: [row({ name: "Banana", grams: 118, kcal: 105 }), row({ name: "banana", grams: 118, kcal: 105 }), row({ name: "Banana", grams: 60, kcal: 53 })],
    savedMeals: [row({ name: "Rice set", item: "Rice", kcal: 280 })],
  };
  const none = { recent: [], savedFoods: [], savedMeals: [] };
  const names = (list: { name: string }[]) => list.map((c) => c.name);
  it("suggests only the user's own foods, those of this time of day first, each once", () => {
    expect(names(suggestFoods(sources, "breakfast", "en"))).toEqual(["Porridge", "Banana", "Banana", "Rice bowl"]);
    expect(names(suggestFoods(sources, "dinner", "en"))[0]).toBe("Rice bowl");
    expect(suggestFoods(none, "lunch", "en")).toEqual([]);
  });
  it("lists the user's own foods and meals before common ones", () => {
    const { choices, sure } = searchFoods(sources, "rice", "en");
    expect(names(choices).slice(0, 3)).toEqual(["Rice bowl", "Rice set", "White rice"]);
    expect(sure).toBe(false);
  });
  it("finds a food in any of the languages, in either kana", () => {
    expect(names(searchFoods(none, "ばなな", "ja").choices)[0]).toBe("バナナ");
    expect(names(searchFoods(none, "米饭", "en").choices)[0]).toBe("White rice");
    expect(searchFoods(none, "  ", "en")).toMatchObject({ choices: [], sure: false });
  });
  it("always marks typical values as estimates that add up", () => {
    for (const { id, per100: [kcal, protein, fat, carbs], names: titles, portions } of TYPICAL_FOODS) {
      expect(titles.length + portions.length, id).toBe(6);
      // Alcohol and fibre make the plain 4-4-9 sum differ a little.
      if (!["beer", "wine", "sake"].some((drink) => id.includes(drink))) expect(Math.abs((kcalFromMacros(protein, fat, carbs) ?? 0) - (kcal ?? 0)), id).toBeLessThan(Math.max(25, (kcal ?? 0) * 0.25));
    }
    const [rice] = searchFoods(none, "white rice", "en").choices;
    expect(rice.kind === "typical" && isEstimate(rice.data)).toBe(true);
  });
});

describe("the review", () => {
  const targets = { kcal: 1800, kcal_low: 1620, kcal_high: 1980, protein_g: 100, fibre_g: 25, salt_max_g: 5, pace_known: 0, pace_gap: 0, trend_kg_week: 0 };
  const day = (i: number, sums: Partial<DayTotals["sums"]>, unknown: DayTotals["unknown"] = {}): DayTotals => ({
    date: `2026-12-${String(i + 10).padStart(2, "0")}`, entries: sums.kcal === 0 ? 0 : 3, water: null, minutes: 0, unknown,
    sums: { kcal: 1800, protein_g: 110, fat_g: 60, carbs_g: 200, fibre_g: 28, salt_g: 4, ...sums },
  });
  const week = (sums: Partial<DayTotals["sums"]>, count = 5) => Array.from({ length: 7 }, (_, i) => day(i, i < count ? sums : { kcal: 0 }));
  const foods = [{ name: "Tofu", count: 2, sums: { kcal: 400, protein_g: 40, fat_g: 0, carbs_g: 0, fibre_g: 2, salt_g: 0 } }, { name: "Crisps", count: 4, sums: { kcal: 1200, protein_g: 8, fat_g: 0, carbs_g: 0, fibre_g: 4, salt_g: 6 } }];
  const review = (days: DayTotals[], t: Record<string, number> | null = targets) => reviewDays({ days, before: [], foods }, t);

  it("leaves days logged in part out of the average", () => {
    const r = review([...week({ kcal: 1800 }, 4).slice(0, 4), day(4, { kcal: 300 }), day(5, { kcal: 0 })]);
    expect(r).toMatchObject({ average: 1800, partial: ["2026-12-14"], empty: ["2026-12-15"], inRange: 4 });
  });
  it("asks for more days before it concludes anything", () => {
    expect(review(week({}, 2)).step).toEqual({ kind: "log", days: ["2026-12-14", "2026-12-15", "2026-12-16"] });
    expect(review(week({}, 5), null).step).toEqual({ kind: "none" });
  });
  it("names one thing, starting with eating too little", () => {
    expect(review(week({ kcal: 1300, protein_g: 40, salt_g: 9 })).step).toMatchObject({ kind: "below", by: 320 });
    expect(review(week({ protein_g: 70, salt_g: 9 })).step).toMatchObject({ kind: "protein", gap: 30, missed: 5, known: 5, foods: [{ name: "Tofu", amount: 20 }] });
    expect(review(week({ kcal: 2300, salt_g: 9 })).step).toMatchObject({ kind: "above", by: 320, foods: [{ name: "Crisps", amount: 1200 }, { name: "Tofu", amount: 400 }] });
    expect(review(week({ salt_g: 6.5 })).step).toMatchObject({ kind: "salt", foods: [{ name: "Crisps", amount: 1.5 }] });
    expect(review(week({ fibre_g: 15 })).step).toMatchObject({ kind: "fibre", gap: 10 });
    expect(review(week({})).step).toEqual({ kind: "steady" });
  });
  it("puts losing weight too fast before everything else", () => {
    expect(review(week({ kcal: 1300 }), { ...targets, pace_known: 1, pace_gap: -0.6, trend_kg_week: -1.1 }).step).toEqual({ kind: "pace" });
  });
  it("never suggests eating less at or under the healthy range, and takes any loss there seriously", () => {
    const low = { ...targets, healthy_min_kg: 51 }, losing = { pace_known: 1, pace_gap: -0.2, trend_kg_week: -0.2 };
    for (const weight_now of [43, 51]) {
      expect(review(week({ kcal: 2300 }), { ...low, weight_now }).step).toEqual({ kind: "steady", above: true });
      expect(review(week({ kcal: 2300, salt_g: 9 }), { ...low, weight_now }).step).toMatchObject({ kind: "salt" });
      expect(review(week({ kcal: 2300 }), { ...low, ...losing, weight_now }).step).toEqual({ kind: "pace", low: true });
      expect(review(week({}), { ...low, weight_now }).step).toEqual({ kind: "steady" });
    }
    expect(review(week({ kcal: 2300 }), { ...low, weight_now: 51.1 }).step).toMatchObject({ kind: "above" });
    expect(review(week({}), { ...low, ...losing, weight_now: 60 }).step).toEqual({ kind: "steady" });
  });
  it("doesn't call a day short of protein when some foods have no value", () => {
    const days = Array.from({ length: 5 }, (_, i) => day(i, { protein_g: 40 }, { protein_g: 900 }));
    expect(review(days)).toMatchObject({ protein: { known: 0, average: null }, step: { kind: "steady" } });
    // Known foods alone already reach the minimum, or go over the limit.
    expect(review(Array.from({ length: 5 }, (_, i) => day(i, { protein_g: 120, salt_g: 7 }, { protein_g: 900, salt_g: 900 })))).toMatchObject({ protein: { met: 5, known: 5 }, salt: { met: 0, known: 5 } });
  });
  it("treats exactly 5 g of salt as within the limit", () => expect(review(week({ salt_g: 5 })).salt).toMatchObject({ met: 5, known: 5 }));
});
