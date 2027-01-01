import { describe, expect, it } from "vitest";
import type { ExtensionCollection } from "../manifest";
import { nutritionExtension } from "../bundled/nutrition";
import { summarize, trackers, type Reading } from "./measures";
import type { Row } from "./model";

const label = { en: "x" };
const collections: ExtensionCollection[] = [
  ...nutritionExtension.collections,
  {
    id: "glucose", label, dateField: "date",
    measures: [{ id: "glucose", fields: ["value"], unit: { field: "unit", values: { mg: 1, mmol: 18 } } }],
    fields: [{ name: "date", type: "date", label }, { name: "time", type: "string", format: "time", label }, { name: "value", type: "number", label }, { name: "unit", type: "enum", options: ["mg", "mmol"], label }],
  },
  {
    id: "pressure", label, dateField: "date", measures: [{ id: "pressure", fields: ["high", "low"] }],
    fields: [{ name: "date", type: "date", label }, { name: "high", type: "integer", label }, { name: "low", type: "integer", label }],
  },
];
let id = 0;
const row = (data: Row["data"]): Row => ({ id: `r${id++}`, data });
const find = (records: Record<string, Row[]>, name: string, own: Row[] = []) => trackers({ collections }, records, own).find((t) => t.id === name)!;
const values = (list: Reading[]) => list.map((r) => r.values);

describe("measurements", () => {
  it("draws readings in two units on one scale, the one of the newest reading", () => {
    const readings = [row({ date: "2026-12-30", value: 5.5, unit: "mmol" }), row({ date: "2026-12-29", value: 90, unit: "mg" })];
    const tracker = find({ glucose: readings }, "glucose");
    expect(tracker.unitOption).toBe("mmol");
    expect(values(tracker.readings)).toEqual([[5], [5.5]]);
    expect(values(find({ glucose: [...readings].reverse().map((r, i) => ({ ...r, data: { ...r.data, date: `2026-12-${30 - i}` } })) }, "glucose").readings)).toEqual([[99], [90]]);
  });
  it("keeps a decimal in values converted to a larger unit, also when the newest reading is a whole number", () => {
    const tracker = find({ glucose: [row({ date: "2026-12-30", value: 6, unit: "mmol" }), row({ date: "2026-12-29", value: 99, unit: "mg" }), row({ date: "2026-12-28", value: 115, unit: "mg" })] }, "glucose");
    expect(values(tracker.readings)).toEqual([[6.4], [5.5], [6]]);
    expect(tracker.places).toBe(1);
    // Whole numbers of a smaller unit need none.
    expect(find({ glucose: [row({ date: "2026-12-30", value: 95, unit: "mg" }), row({ date: "2026-12-29", value: 5.4, unit: "mmol" })] }, "glucose").places).toBe(0);
  });
  it("puts readings of one day in the order of their times, whenever they were typed in", () => {
    const tracker = find({ glucose: [row({ date: "2026-12-30", time: "07:30", value: 95, unit: "mg" }), row({ date: "2026-12-30", time: "19:00", value: 120, unit: "mg" }), row({ date: "2026-12-29", value: 100, unit: "mg" })] }, "glucose");
    expect(values(tracker.readings)).toEqual([[100], [95], [120]]);
    expect(tracker.rows.map((r) => r.data.value)).toEqual([120, 95, 100]);
  });
  it("keeps two numbers together, and leaves out a reading that lacks one", () => {
    const tracker = find({ pressure: [row({ date: "2026-12-30", high: 121, low: 79 }), row({ date: "2026-12-29", high: 130, low: null })] }, "pressure");
    expect(values(tracker.readings)).toEqual([[121, 79]]);
    expect(tracker.rows).toHaveLength(2);
  });
  it("takes the last of two weigh-ins on one day", () => {
    expect(values(find({ body_stats: [row({ date: "2026-12-30", weight_kg: 65.8 }), row({ date: "2026-12-30", weight_kg: 68.5 })] }, "weight").readings)).toEqual([[65.8]]);
  });
  it("gives each of the user's own only its own readings, by name", () => {
    const own = [row({ key: "s", name: "Sleep", unit: "h" }), row({ key: "h", name: "Heart rate", unit: "bpm" })];
    const all = trackers({ collections }, { measure_entries: [row({ measure: "s", date: "2026-12-30", value: 7.25 }), row({ measure: "h", date: "2026-12-30", value: 60 })] }, own).filter((t) => t.own);
    expect(all.map((t) => [t.id, values(t.readings), t.places])).toEqual([["own:h", [[60]], 0], ["own:s", [[7.25]], 2]]);
  });
});

describe("a trend", () => {
  const series = (...points: [string, number][]) => find({ body_stats: points.map(([date, weight_kg]) => row({ date, weight_kg })).reverse() }, "weight").readings;
  it("fits a line through everything, not just the first and last", () => {
    // Half a kilo a week, with one odd day at the end.
    const summary = summarize(series(["2026-12-01", 70], ["2026-12-08", 69.5], ["2026-12-15", 69], ["2026-12-22", 68.5], ["2026-12-29", 69.5]))!;
    expect(summary).toMatchObject({ count: 5, min: 68.5, max: 70, average: 69.3, change: -0.5, perWeek: -0.2 });
    expect([summary.first.values[0], summary.latest.values[0]]).toEqual([70, 69.5]);
  });
  it.each([
    ["three days", [["2026-12-01", 70], ["2026-12-15", 69], ["2026-12-29", 68]]],
    ["four days within a week", [["2026-12-23", 70], ["2026-12-25", 69], ["2026-12-27", 69], ["2026-12-29", 68]]],
  ] as [string, [string, number][]][])("names no direction from %s", (_, points) => {
    expect(summarize(series(...points))).toMatchObject({ change: -2, perWeek: null });
  });
  it("has nothing to say about nothing", () => { expect(summarize([])).toBeNull(); });
});
