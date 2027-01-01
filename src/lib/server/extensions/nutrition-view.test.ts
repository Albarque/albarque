// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { nutritionExtension } from "@/lib/extensions/bundled/nutrition";
import { validateManifest } from "@/lib/extensions/manifest";
import type { NutritionData } from "@/lib/extensions/nutrition/model";
import { reviewDays } from "@/lib/extensions/nutrition/review";
import { addDays, type RecordData } from "@/lib/extensions/records";
import { compute, resolveView, type ExtensionContext } from "./runtime";
import type { StoredRecord } from "./store";

vi.mock("@/lib/server/supabase-admin", () => ({ createSupabaseAdmin: () => ({}) }));

const today = "2026-12-30";
const ago = (days: number) => addDays(today, -days);

function context(rows: Record<string, RecordData[]>, extra: Partial<ExtensionContext> = {}): ExtensionContext {
  // Newest day first, as the store returns them.
  const stored = (collection: string) => (rows[collection] ?? []).map((data, i): StoredRecord => ({ id: `${collection}-${i}`, data, collection, source: null, createdAt: "", updatedAt: "" }))
    .sort((a, b) => String(b.data.date ?? "").localeCompare(String(a.data.date ?? "")));
  const records = {
    collection: (id: string) => nutritionExtension.collections.find((c) => c.id === id)!,
    single: async (id: string) => stored(id)[0],
    list: async (id: string, { from, to, limit }: { from?: string; to?: string; limit?: number } = {}) =>
      stored(id).filter(({ data }) => (!from || String(data.date) >= from) && (!to || String(data.date) <= to)).slice(0, limit),
  };
  return {
    manifest: nutritionExtension, today, timeZone: "Asia/Tokyo", records: records as unknown as ExtensionContext["records"],
    install: { extensionId: nutritionExtension.id, version: nutritionExtension.version, schemaVersion: 1, enabled: true, pinned: false, pinOrder: 0, grantedPermissions: nutritionExtension.permissions, settings: {}, installedAt: "" }, ...extra,
  };
}
const tool = (name: string) => nutritionExtension.tools.find((t) => t.name === name) as Parameters<typeof compute>[1];
async function outputs(name: string, rows: Record<string, RecordData[]>, extra: Partial<ExtensionContext> = {}) {
  const result = await compute(context(rows, extra), tool(name));
  if (!result.ok) throw new Error(result.missing.join());
  return result.outputs;
}
const person = { sex: "female", age: 34, height_cm: 166, weight_kg: 68, activity: "light", goal: "lose" };
const targets = (profile: RecordData, rows: Record<string, RecordData[]> = {}) => outputs("targets", { profile: [{ ...person, ...profile }], ...rows });
const meals = (from: number, to: number, kcal: number, extra: RecordData = {}) => Array.from({ length: from - to + 1 }, (_, i) => ({ date: ago(from - i), meal: "dinner", item: "Food", kcal, ...extra }));
const weighIns = (...pairs: [number, number][]) => pairs.map(([days, weight_kg]) => ({ date: ago(days), weight_kg }));

describe("Nutrition targets", () => {
  it("follows Mifflin-St Jeor, the activity factor and the goal pace", async () => {
    // 10 × 68 + 6.25 × 166 − 5 × 34 − 161 = 1386.5; × 1.375; − 550 kcal is over 25%, so − 477.
    expect(await targets({})).toMatchObject({ resting_kcal: 1387, formula_maintenance: 1907, maintenance_kcal: 1907, kcal: 1430, pace_kg_week: -0.43 });
  });
  it("never suggests less than the floor, and says what pace that leaves", async () => {
    const t = await targets({ age: 80, height_cm: 160, weight_kg: 50, activity: "sedentary" });
    expect(t.maintenance_kcal).toBeLessThan(1200);
    expect(t).toMatchObject({ kcal: 1200, kcal_low: 1200, kcal_high: 1320, weeks_to_goal: 0 });
    expect(t.pace_kg_week).toBeGreaterThan(0);
  });
  it.each([
    ["the goal is reached", { goal_weight_kg: 70 }, 0],
    ["the weight is already at the healthy minimum", { weight_kg: 50 }, 0],
    ["a gaining goal is already passed", { goal: "gain", goal_weight_kg: 60 }, 0],
    ["the goal is still ahead", { goal_weight_kg: 60 }, -0.5],
    ["there is no goal weight", { goal: "gain" }, 0.5],
  ])("plans no change once %s", async (_name, profile, rate) => {
    const t = await targets(profile);
    expect(t.plan_rate).toBe(rate);
    if (!rate) expect(t).toMatchObject({ weeks_to_goal: 0, kcal: Math.max(1200, Math.round(t.maintenance_kcal / 10) * 10) });
  });
  it("stops a plan at a BMI of 18.5", async () => {
    expect(await targets({ goal_weight_kg: 45 })).toMatchObject({ healthy_min_kg: 51, plan_goal_kg: 51, to_goal_kg: -17 });
  });
  it("doesn't scale protein with weight above a BMI of 30", async () => {
    expect((await targets({ weight_kg: 400 })).protein_g).toBe((await targets({ weight_kg: 90 })).protein_g);
  });
  it("shows a trend only after four weigh-ins over two weeks", async () => {
    expect((await targets({}, { body_stats: weighIns([2, 69], [1, 68], [0, 67]) })).pace_known).toBeLessThanOrEqual(0);
    expect((await targets({}, { body_stats: weighIns([15, 69], [10, 68.7], [5, 68.4], [0, 68]) })).pace_known).toBeGreaterThan(0);
  });
  it("leaves days logged only in part out of the maintenance estimate", async () => {
    const body_stats = weighIns([20, 68], [14, 68], [7, 68], [0, 68]);
    const whole = await targets({}, { body_stats, food_entries: meals(20, 1, 2000) });
    expect(whole).toMatchObject({ adaptive: 1, observed_maintenance: 2000 });
    expect(await targets({}, { body_stats, food_entries: [...meals(20, 1, 2000), ...meals(27, 21, 200)] })).toMatchObject({ observed_maintenance: 2000, kcal: whole.kcal });
    expect((await targets({}, { body_stats, food_entries: [...meals(13, 1, 2000), ...meals(20, 14, 200)] })).adaptive).toBe(0);
  });
});

describe("goals and their ranges", () => {
  const steady = { goal: "maintain" };
  it("keeps the weight and raises protein for recomposition", async () => {
    const [keep, recomp] = await Promise.all([targets(steady), targets({ goal: "recomp" })]);
    expect(recomp).toMatchObject({ kcal: keep.kcal, plan_rate: 0, protein_g: 136, protein_high: 163 });
    expect(keep).toMatchObject({ protein_g: 95, protein_high: 122 });
  });
  it("moves calories from fat to carbohydrate for endurance", async () => {
    const [keep, endurance] = await Promise.all([targets(steady), targets({ goal: "endurance" })]);
    expect(endurance.kcal).toBe(keep.kcal);
    expect(endurance.carbs_g).toBeGreaterThan(keep.carbs_g);
    for (const [t, top] of [[keep, 0.35], [endurance, 0.3]] as const) expect(t.fat_high).toBe(Math.round(t.kcal * top / 9));
    expect([endurance.fat_low < endurance.fat_g, endurance.fat_g < endurance.fat_high]).toEqual([true, true]);
  });
  it("gives a wider calorie range when there is no weight to reach", async () => {
    const t = await targets({ goal: "healthy" });
    expect([t.kcal_low, t.kcal_high]).toEqual([0.85, 1.15].map((n) => Math.round((t.kcal * n) / 10) * 10));
  });
  it("has every number for every goal", async () => {
    const goals = nutritionExtension.collections.find((c) => c.id === "profile")!.fields.find((f) => f.name === "goal")!;
    for (const goal of goals.options!) {
      const t = await targets({ goal });
      for (const [low, high] of [["kcal_low", "kcal_high"], ["protein_g", "protein_high"], ["carbs_low", "carbs_high"], ["fat_low", "fat_high"]]) expect(t[low], `${goal} ${low}`).toBeLessThan(t[high]);
      expect(goals.optionLabels![goal]).toMatchObject({ en: expect.any(String), "zh-CN": expect.any(String), ja: expect.any(String) });
    }
  });
});

describe("the Nutrition report", () => {
  it("counts exactly 5 g of salt as within the limit, and unknown salt as unknown", async () => {
    const food_entries = [...meals(3, 3, 1500, { salt_g: 5 }), ...meals(2, 2, 1500, { salt_g: 5.1 }), ...meals(1, 1, 1500)];
    expect(await outputs("report", { profile: [person], food_entries })).toMatchObject({ logged: 3, salt_days: 2, salt_over: 1, protein_days: 0 });
  });
  it("averages whole days only", async () => {
    expect(await outputs("report", { profile: [person], food_entries: [...meals(4, 2, 1800), ...meals(1, 1, 250)] })).toMatchObject({ avg_kcal: 1800, logged: 4, whole_days: 3, logged_before: 0 });
  });
  it("gives no average when no day was logged whole, rather than 0 kcal", async () => {
    const report = await outputs("report", { profile: [person], food_entries: [...meals(3, 1, 400, { protein_g: 20 }), ...meals(10, 8, 1800)] });
    expect(report).toMatchObject({ logged: 3, whole_days: 0, logged_before: 3 });
    for (const name of ["avg_kcal", "avg_protein", "kcal_change"]) expect(report).not.toHaveProperty(name);
  });
  it("averages protein over the same days as calories", async () => {
    const food_entries = [...meals(3, 2, 1800, { protein_g: 90 }), ...meals(1, 1, 250, { protein_g: 10 })];
    expect(await outputs("report", { profile: [person], food_entries })).toMatchObject({ avg_kcal: 1800, avg_protein: 90, whole_days: 2 });
  });
  it("gives a change only when the period before had a whole day", async () => {
    expect(await outputs("report", { profile: [person], food_entries: [...meals(3, 1, 1800), ...meals(10, 8, 300)] })).not.toHaveProperty("kcal_change");
    expect(await outputs("report", { profile: [person], food_entries: [...meals(3, 1, 1800), ...meals(10, 8, 2000)] })).toMatchObject({ kcal_change: -200, logged_before: 3 });
  });
  it("counts protein, fibre and salt only on days with enough known values, unless those settle it", async () => {
    const guess = meals(7, 1, 1000), known = meals(7, 1, 400, { protein_g: 25, fibre_g: 6, salt_g: 1.2 });
    const unclear = await outputs("report", { profile: [person], food_entries: [...known, ...guess] });
    expect(unclear).toMatchObject({ avg_kcal: 1400, whole_days: 7, protein_ok: 0, protein_days: 0, fibre_ok: 0, fibre_days: 0, salt_over: 0, salt_days: 0 });
    expect(unclear).not.toHaveProperty("avg_protein");
    // 130 g of protein and 5.2 g of salt can only turn out to be more.
    const settled = await outputs("report", { profile: [person], food_entries: [...known, ...guess, { date: ago(1), meal: "lunch", item: "Steak", kcal: 500, protein_g: 105, salt_g: 4 }] });
    expect(settled).toMatchObject({ protein_ok: 1, protein_days: 1, salt_over: 1, salt_days: 1, fibre_days: 0 });
    // A guess that is a small part of the day doesn't hide the rest.
    expect(await outputs("report", { profile: [person], food_entries: [...meals(2, 1, 1700, { protein_g: 90, salt_g: 3 }), ...meals(2, 1, 100)] })).toMatchObject({ avg_protein: 90, protein_days: 2, salt_days: 2, salt_over: 0 });
  });
  it("says the same as the Report screen", async () => {
    const mixed = Array.from({ length: 60 }, (_, i): RecordData => ({ date: ago(1 + (i * 5) % 14), meal: "lunch", item: `Food ${i % 9}`, kcal: 90 + (i * 137) % 900,
      ...(i % 8 ? { protein_g: (i * 13) % 60 } : {}), ...(i % 11 ? { fibre_g: (i * 5) % 17 } : {}), ...(i % 13 ? { salt_g: ((i * 7) % 25) / 10 } : {}) }));
    const rows = { profile: [person], food_entries: mixed, water: meals(5, 3, 1).map(({ date }) => ({ date, ml: 1500 })), body_stats: weighIns([12, 69], [5, 68.4], [2, 68.1]) };
    const report = await outputs("report", rows);
    const { nutrition } = await resolveView(context(rows), "week", "en");
    if (nutrition?.view !== "week") throw new Error("wrong view");
    const screen = reviewDays(nutrition, nutrition.targets);
    expect(report).toMatchObject({
      whole_days: screen.whole.length, logged: screen.whole.length + screen.partial.length, kcal_ok: screen.inRange, avg_protein: Math.round(screen.protein.average!),
      protein_ok: screen.protein.met, protein_days: screen.protein.known, fibre_ok: screen.fibre.met, fibre_days: screen.fibre.known, salt_over: screen.salt.known - screen.salt.met, salt_days: screen.salt.known,
      avg_water: Math.round(screen.water! / 50) * 50, weight_change: -0.9,
    });
    expect(Math.abs(report.avg_kcal - screen.average!)).toBeLessThanOrEqual(5);
    expect(nutrition.weight).toEqual({ from: 69, to: 68.1 });
    // Enough of everything that the numbers above can't all be 0.
    expect([report.protein_ok, report.protein_days - report.protein_ok, report.salt_over, screen.whole.length - screen.protein.known].every((n) => n > 0)).toBe(true);
  });
  it("leaves out water and weight when nothing says how they went", async () => {
    const report = await outputs("report", { profile: [person], food_entries: meals(7, 1, 1800), body_stats: weighIns([3, 68]) });
    for (const name of ["avg_water", "weight_change"]) expect(report).not.toHaveProperty(name);
  });
  it.each([
    ["within the period, when there is nothing before it", [[6, 69], [1, 68]], -1],
    ["from the last weigh-in before it", [[9, 70], [8, 69.5], [6, 69], [1, 68]], -1.5],
    ["up to today", [[9, 70], [0, 68.5]], -1.5],
    ["back to where it was", [[6, 68], [1, 68]], 0],
  ] as [string, [number, number][], number][])("gives the weight change %s", async (_name, weights, change) => {
    const rows = { profile: [person], body_stats: weighIns(...weights) };
    expect(await outputs("report", rows)).toMatchObject({ weight_change: change });
    const { nutrition } = await resolveView(context(rows), "week", "en");
    const weight = nutrition?.view === "week" ? nutrition.weight : null;
    expect(Math.round((weight!.to - weight!.from) * 10) / 10 + 0).toBe(change);
  });
  it("counts only last month's weigh-ins for last month", async () => {
    const rows = { profile: [person], body_stats: [{ date: "2026-10-20", weight_kg: 70 }, { date: "2026-11-20", weight_kg: 69 }, { date: today, weight_kg: 66 }] };
    expect(await outputs("report", rows, { period: "last_month" })).toMatchObject({ weight_change: -1 });
    expect(await outputs("report", rows, { period: "month" })).toMatchObject({ weight_change: -3 });
  });
  it("takes a day of exactly 5 g of salt or 800 kcal at its word", async () => {
    const day = (field: string, values: number[], extra: RecordData = {}) => values.map((v) => ({ date: ago(1), meal: "lunch", item: "Food", kcal: 600, ...extra, [field]: v }));
    expect(await outputs("report", { profile: [person], food_entries: day("salt_g", [0.2, 0.4, 4.4]) })).toMatchObject({ salt_over: 0, salt_days: 1 });
    expect(await outputs("report", { profile: [person], food_entries: day("kcal", [0.8, 513.8, 285.4]) })).toMatchObject({ whole_days: 1, avg_kcal: 800 });
  });
  it("gives the averages without a profile, and leaves out what needs targets", async () => {
    const report = await outputs("report", { food_entries: meals(3, 1, 1800, { protein_g: 90, salt_g: 6 }) });
    expect(report).toMatchObject({ avg_kcal: 1800, avg_protein: 90, whole_days: 3 });
    for (const name of ["kcal_ok", "protein_ok", "protein_days", "fibre_days", "salt_over", "salt_days"]) expect(report).not.toHaveProperty(name);
  });
  it("doesn't count days against a limit that is itself unknown", async () => {
    const manifest = structuredClone(nutritionExtension), report = manifest.tools.find((t) => t.name === "report") as unknown as { aggregates: Record<string, object> };
    manifest.tools.unshift({ kind: "compute", name: "usual", input: "profile", description: "x", aggregates: { before: { collection: "food_entries", op: "daily_avg", field: "kcal", range: "prev_period", orUnknown: true } }, formulas: [["usual_kcal", "before"]] } as never);
    Object.assign(report.aggregates.days_kcal_ok, { high: { compute: "usual", output: "usual_kcal" } });
    const result = await compute(context({ profile: [person], food_entries: meals(2, 1, 5000) }, { manifest }), report as never);
    expect(result.ok && result.outputs).not.toHaveProperty("kcal_ok");
  });
  it("refuses the settings behind this where they would mean nothing", () => {
    const changed = (patch: object) => { const manifest = structuredClone(nutritionExtension); Object.assign((manifest.tools.find((t) => t.name === "report") as unknown as { aggregates: Record<string, object> }).aggregates.protein_now, patch); return () => validateManifest(manifest); };
    expect(changed({})).not.toThrow();
    expect(changed({ minDay: undefined })).toThrow(/minDayOf needs minDay/);
    expect(changed({ minDayOf: "item" })).toThrow(/minDayOf needs minDay and a number field/);
    expect(changed({ op: "sum", minDay: undefined, minDayOf: undefined })).toThrow(/orUnknown is for daily_avg/);
    for (const maxUnknown of [{ of: "item", share: 0.1 }, { of: "kcal", share: 1 }, { of: "kcal", share: -0.1 }]) expect(changed({ maxUnknown })).toThrow(/maxUnknown needs/);
    expect(changed({ op: "sum", minDay: undefined, minDayOf: undefined, orUnknown: undefined })).toThrow(/maxUnknown needs/);
    expect(changed({ op: "change", minDay: undefined, minDayOf: undefined, orUnknown: undefined, maxUnknown: undefined, range: "30d" })).toThrow(/compares periods/);
  });
});

describe("the Nutrition screens' data", () => {
  const rows = {
    food_entries: [
      { date: today, meal: "breakfast", item: "Porridge", kcal: 320 }, { date: ago(1), meal: "lunch", item: "Soup", kcal: 900 }, { date: ago(1), meal: "lunch", item: "Bread", kcal: 100 },
      { date: ago(9), meal: "lunch", item: "Soup", kcal: 900 }, { date: addDays(today, 3), meal: "lunch", item: "Later", kcal: 500 },
    ],
    water: [{ date: today, ml: 250 }, { date: ago(1), ml: 1000 }], body_stats: weighIns([9, 68], [1, 67.5]),
    saved_foods: [{ name: "Bar 10", kcal: 100 }, { name: "Bar 2", kcal: 100 }],
  };
  const view = async <V extends NutritionData["view"]>(name: V, extra: Partial<ExtensionContext> = {}, data: Record<string, RecordData[]> = rows) => {
    const { nutrition } = await resolveView(context(data, extra), name, "en");
    if (nutrition?.view !== name) throw new Error("wrong view");
    return nutrition as Extract<NutritionData, { view: V }>;
  };
  it("shows today, without a profile and without later entries", async () => {
    const data = await view("today");
    expect(data).toMatchObject({ date: today, targets: null, water: [{ data: { ml: 250 } }], weight: { kg: 67.5, date: ago(1) }, past: [{ meal: "lunch", date: ago(1) }] });
    expect(data.missing).toContain("sex");
    expect(data.entries.map((r) => r.data.item)).toEqual(["Porridge"]);
    expect(data.recent.map((f) => f.name)).not.toContain("Later");
  });
  it("shows an earlier day as it was, and ignores a later one", async () => {
    const data = await view("today", { at: ago(1) });
    expect(data).toMatchObject({ date: ago(1), today, weight: { date: ago(1) }, past: [{ date: ago(9) }] });
    expect(data.entries).toHaveLength(2);
    expect((await view("today", { at: ago(5) })).weight).toMatchObject({ kg: 68 });
    expect((await view("today", { at: addDays(today, 3) })).date).toBe(today);
  });
  it("lists every day of the period up to yesterday, and compares weights across it", async () => {
    const data = await view("week");
    expect(data.days.map((d) => d.date)).toEqual([7, 6, 5, 4, 3, 2, 1].map(ago));
    expect(data.days.at(-1)).toMatchObject({ entries: 2, water: 1000, sums: { kcal: 1000 } });
    expect(data.days[0]).toMatchObject({ entries: 0, water: null });
    expect(data.before).toHaveLength(7);
    expect(data.weight).toEqual({ from: 68, to: 67.5 });
    expect((await view("week", { period: 30 })).days).toHaveLength(30);
  });
  it("says when the weight is compared with a weigh-in of the same period, as there is none before it", async () => {
    expect((await view("week", {}, { body_stats: weighIns([5, 50], [1, 49]) })).weight).toEqual({ from: 50, to: 49, within: true });
  });
  it("sorts foods the way people count, and counts whole days for the plan", async () => {
    expect((await view("foods")).savedFoods.map((r) => r.data.name)).toEqual(["Bar 2", "Bar 10"]);
    expect(await view("goals")).toMatchObject({ logged: 2, weighDays: 2, profile: null });
  });
  it("has a year of readings, the user's own measurements and which of them are shared", async () => {
    const collections = nutritionExtension.collections.map((c) => c.id === "body_stats" ? { ...c, measures: [{ ...c.measures![0], share: { collection: "settings", field: "share_weight", also: ["share_all"] } }] } : c);
    const manifest = { ...nutritionExtension, collections };
    const own = { key: "hr", name: "Heart rate", unit: "bpm", share: true };
    const data = await view("measurements", { manifest }, {
      ...rows, settings: [{ share_weight: true }], measures: [own],
      body_stats: [...weighIns([364, 70], [365, 71], [40, 69], [3, 68], [1, 67.5])], measure_entries: [{ measure: "hr", date: ago(2), value: 60 }, { measure: "hr", date: addDays(today, 1), value: 61 }],
    });
    expect(data.readings.body_stats.map((r) => r.data.weight_kg)).toEqual([67.5, 68, 69, 70]);
    expect(data.readings.measure_entries).toHaveLength(1);
    expect(data).toMatchObject({ own: [{ data: own }], sharing: { "settings.share_weight": true, "settings.share_all": false }, weighDays: 2, profile: null });
  });
  it("adds nothing to other extensions or unknown views", async () => {
    const manifest = { ...nutritionExtension, views: [...nutritionExtension.views, { id: "extra", label: { en: "Extra" }, blocks: [] }] };
    expect(await resolveView(context(rows, { manifest }), "extra", "en")).not.toHaveProperty("nutrition");
  });
});
