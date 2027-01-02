import { describe, expect, it } from "vitest";
import { dayRanges, fullAt, GENERAL, standing, TRACKED } from "./ranges";

const targets = { kcal_low: 1620, kcal_high: 1980, protein_g: 100, protein_high: 130, carbs_low: 180, carbs_high: 240, fat_low: 40, fat_high: 70, fibre_g: 25, salt_max_g: 5 };
describe("ranges for a day", () => {
  it("has one for everything, own or general", () => {
    for (const ranges of [dayRanges(targets, 2000), dayRanges(null, null)]) {
      expect(Object.keys(ranges.of).sort()).toEqual([...TRACKED].sort());
      for (const { low, high } of Object.values(ranges.of)) {
        expect(low !== null || high !== null).toBe(true);
        if (low !== null && high !== null) expect(low).toBeLessThan(high);
      }
    }
    expect([dayRanges(targets, 2000).own, dayRanges(null, 2000).own]).toEqual([true, false]);
    expect([dayRanges(targets, 2000).of.water.low, dayRanges(targets, null).of.water.low]).toEqual([2000, GENERAL.water_ml]);
  });
  it("counts the limits themselves as inside", () => {
    const { of } = dayRanges(targets, 2000);
    expect([1619, 1620, 1980, 1981].map((n) => standing(of.kcal, n))).toEqual(["under", "in", "in", "over"]);
    expect([0, 5, 5.1].map((n) => standing(of.salt_g, n))).toEqual(["in", "in", "over"]);
    expect([24, 25, 90].map((n) => standing(of.fibre_g, n))).toEqual(["under", "in", "in"]);
  });
  it("never calls protein too much", () => {
    expect([99, 130, 200].map((n) => standing(dayRanges(targets, 2000).of.protein_g, n))).toEqual(["under", "in", "in"]);
  });
  it("fills a drawing at the top of the range, or at the minimum", () => {
    const { of } = dayRanges(targets, 2000);
    expect([of.kcal, of.fibre_g, of.salt_g].map(fullAt)).toEqual([1980, 25, 5]);
  });
});
