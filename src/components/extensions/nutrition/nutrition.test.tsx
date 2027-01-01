import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nutritionExtension } from "@/lib/extensions/bundled/nutrition";
import type { NutritionData, Row } from "@/lib/extensions/nutrition/model";
import type { ResolvedBlock } from "@/lib/server/extensions/runtime";
import { extensionsApi } from "../extensions-client";
import { ExtensionPage } from "../ExtensionPage";

vi.mock("@/lib/client-navigation", async (original) => ({ ...await original<object>(), useAppNavigation: () => vi.fn() }));
vi.mock("@/components/manager-workspace/page-header", () => ({ WorkspacePageHeader: ({ tabs, actions }: { tabs: ReactNode; actions: ReactNode }) => <header>{tabs}{actions}</header> }));

const today = "2026-12-30";
const targets = { kcal: 1800, kcal_low: 1620, kcal_high: 1980, protein_g: 100, carbs_low: 180, carbs_high: 240, fat_low: 40, fat_high: 70, fibre_g: 25, salt_max_g: 5, weight_now: 66, plan_rate: -0.25, plan_goal_kg: 63, pace_kg_week: -0.25, goal_rate_kg_week: -0.25, healthy_min_kg: 51, weeks_to_goal: 12, pace_known: 0, pace_gap: 0, trend_kg_week: 0, resting_kcal: 1370, formula_maintenance: 1880, maintenance_kcal: 1880, observed_maintenance: 0, adaptive: 0 };
const row = (id: string, data: Row["data"]): Row => ({ id, data });
const day = (patch: object = {}): NutritionData => ({
  view: "today", today, date: today, targets, missing: [], waterGoal: 1600, entries: [], water: [], exercise: [], weight: null, past: [], activities: [], savedMeals: [],
  recent: [], savedFoods: [row("f1", { name: "Porridge", grams: 250, kcal: 320, protein_g: 11 })], ...patch,
} as NutritionData);
const post = vi.spyOn(extensionsApi, "addRecords"), patch = vi.spyOn(extensionsApi, "updateRecord"), del = vi.spyOn(extensionsApi, "deleteRecord"), single = vi.spyOn(extensionsApi, "addRecord");
const list = vi.spyOn(extensionsApi, "list"), view = vi.spyOn(extensionsApi, "view");

/** Open the real page on a view the server would send. */
async function open(nutrition: NutritionData | undefined, { blocks = [], locale = "en" }: { blocks?: ResolvedBlock[]; locale?: string } = {}) {
  const name = nutrition?.view ?? "goals";
  // An earlier day is only ever shown when the address asks for it.
  window.history.replaceState(null, "", `/extensions/nutrition?view=${name}${nutrition?.view === "today" && nutrition.date !== today ? `&date=${nutrition.date}` : ""}`);
  view.mockImplementation(async () => ({ view: name, today, blocks, missing: [{ tool: "targets", fields: ["age"] }], ...(nutrition ? { nutrition } : {}) }) as never);
  render(<NextIntlClientProvider locale={locale} messages={{}}><ExtensionPage slug="nutrition" /></NextIntlClientProvider>);
  await waitFor(() => expect(view).toHaveBeenCalled());
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 30, 12, 30) });
  localStorage.clear();
  list.mockResolvedValue({ extensions: [{ manifest: nutritionExtension, state: "ready", install: { settings: {} } }] } as never);
  post.mockImplementation(async (_id, collection, items) => ({ records: items.map((data, i) => ({ id: `new-${i}`, collection, data })) }));
  patch.mockResolvedValue({ record: {} }); del.mockResolvedValue({ ok: true }); single.mockResolvedValue({ record: {} });
});
afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); });

describe("logging on Today", () => {
  it("logs a usual food with one click, at the meal the clock points to, and can undo it", async () => {
    await open(day());
    fireEvent.click(await screen.findByRole("button", { name: /Porridge/ }));
    expect(await screen.findByText("Porridge logged, 320 kcal.")).toBeVisible();
    expect(post).toHaveBeenCalledWith(nutritionExtension.id, "food_entries", [{ item: "Porridge", grams: 250, kcal: 320, protein_g: 11, source: "saved", meal: "lunch", meal_time: expect.stringMatching(/^\d\d:\d\d$/), meal_zone: expect.any(String), date: today }], expect.stringMatching(/.{32,}/));
    fireEvent.click(button("Undo"));
    await screen.findByText("Undone.");
    expect(del).toHaveBeenCalledWith(nutritionExtension.id, "food_entries", "new-0");
  });
  it("logs a typed amount with Enter and keeps the focus in the search box", async () => {
    await open(day());
    const box = await screen.findByRole("combobox");
    box.focus();
    fireEvent.change(box, { target: { value: "100 g porridge" } });
    expect(screen.getAllByRole("option")[0]).toHaveTextContent("Porridge100 g128 kcal");
    fireEvent.keyDown(box, { key: "Enter" });
    await screen.findByText(/Porridge logged/);
    expect(post.mock.calls[0][2]).toEqual([expect.objectContaining({ item: "Porridge", grams: 100, kcal: 128, protein_g: 4.4 })]);
    expect(box).toHaveFocus();
    expect(box).toHaveValue("");
  });
  it("tries a failed save again with the same batch, so nothing is logged twice", async () => {
    post.mockRejectedValueOnce(Object.assign(new Error(), { status: 503 }));
    await open(day());
    fireEvent.click(await screen.findByRole("button", { name: /Porridge/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await screen.findByText(/Porridge logged/);
    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls[1][3]).toBe(post.mock.calls[0][3]);
  });
  it("turns a label into what was eaten", async () => {
    await open(day());
    fireEvent.click(await screen.findByRole("button", { name: "New food" }));
    type("What was it?", "Crisps");
    fireEvent.click(button("From a label"));
    type("I ate", "40");
    fireEvent.click(button("kJ"));
    type("Energy", "2,092");
    fireEvent.click(button("Label shows sodium"));
    fireEvent.change(screen.getByRole("textbox", { name: "Sodium" }), { target: { value: "500" } });
    fireEvent.click(button("Log it"));
    await screen.findByText(/Crisps logged/);
    expect(post.mock.calls[0][2]).toEqual([expect.objectContaining({ item: "Crisps", grams: 40, kcal: 200, salt_g: 0.51, protein_g: null, source: "label", confidence: "high", meal: "lunch", date: today })]);
  });
  it("asks for sodium again when it can't be read, and for nothing that isn't shown", async () => {
    await open(day());
    fireEvent.click(await screen.findByRole("button", { name: "New food" }));
    type("What was it?", "Crisps");
    fireEvent.click(button("From a label"));
    type("I ate", "50"); type("Energy", "400"); type("Salt", "a pinch");
    fireEvent.click(button("Label shows sodium"));
    const sodium = screen.getByRole("textbox", { name: "Sodium" });
    fireEvent.change(sodium, { target: { value: "800 mg" } });
    fireEvent.click(button("Log it"));
    expect(sodium).toHaveAccessibleDescription("Sodium should be a number.");
    expect(post).not.toHaveBeenCalled();
    fireEvent.change(sodium, { target: { value: "800" } });
    fireEvent.click(button("Log it"));
    await screen.findByText(/Crisps logged/);
    expect(post.mock.calls[0][2]).toEqual([expect.objectContaining({ item: "Crisps", grams: 50, kcal: 200, salt_g: 1.01 })]);
  });
  it("keeps a rough guess marked as one, and says what is missing in words", async () => {
    await open(day());
    fireEvent.change(await screen.findByRole("combobox"), { target: { value: "Aunt's stew" } });
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });
    fireEvent.click(button("Log it"));
    expect(screen.getByLabelText("Calories")).toHaveAccessibleDescription("Add the calories, or the protein, fat and carbs.");
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(button("Rough guess"));
    fireEvent.click(button(/^Large/));
    fireEvent.click(button("Log it"));
    await screen.findByText("Aunt's stew logged, ≈ 600 kcal.");
    expect(post.mock.calls[0][2]).toEqual([expect.objectContaining({ kcal: 600, confidence: "low" })]);
  });
  it("logs a whole past meal again on the chosen day only", async () => {
    await open(day({ date: "2026-12-28", entries: [row("b", { date: "2026-12-28", meal: "breakfast", item: "Toast", kcal: 200 })], past: [{ date: "2026-12-27", meal: "lunch", items: [row("p1", { date: "2026-12-27", meal: "lunch", meal_time: "12:10", item: "Soup", kcal: 300 }), row("p2", { date: "2026-12-27", meal: "lunch", item: "Bread", kcal: 100 })] }] }));
    // Breakfast is there already, so the first gap is lunch.
    fireEvent.click(await screen.findByRole("button", { name: /Same as Sun, Dec 27/ }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0][2]).toEqual([{ item: "Soup", kcal: 300, source: "manual", meal: "lunch", date: "2026-12-28" }, { item: "Bread", kcal: 100, source: "manual", meal: "lunch", date: "2026-12-28" }]);
  });
  it("rescales every value when the amount changes, and saves only what changed", async () => {
    await open(day({ entries: [row("e1", { date: today, meal: "lunch", item: "Rice", grams: 200, kcal: 300, protein_g: 5, salt_g: null, source: "manual" })] }));
    fireEvent.click(await screen.findByRole("button", { name: /^Rice/ }));
    type("Amount", "100");
    expect(screen.getByLabelText("Calories")).toHaveValue("150");
    fireEvent.click(button("Save"));
    await screen.findByText("Rice updated.");
    expect(patch).toHaveBeenCalledWith(nutritionExtension.id, "food_entries", "e1", { grams: 100, kcal: 150, protein_g: 2.5 });
    fireEvent.click(button("Undo"));
    await waitFor(() => expect(patch).toHaveBeenLastCalledWith(nutritionExtension.id, "food_entries", "e1", { grams: 200, kcal: 300, protein_g: 5 }));
  });
  it("states the day plainly, with estimates and unknown values marked", async () => {
    await open(day({ entries: [row("e1", { meal: "lunch", item: "Stew", kcal: 2300, confidence: "low" })] }));
    const summary = await screen.findByRole("region", { name: "The day so far" });
    expect(summary).toHaveTextContent("2,300kcalCalories including estimatesAbout 320 above your range. One day makes little difference.Your range 1,620–1,980 kcal");
    expect(summary).toHaveTextContent("Some foods have only calories");
    expect(summary).toHaveTextContent("FatUnknown40–70 g");
  });
  it("shows every amount against its range", async () => {
    await open(day({ targets: { ...targets, protein_high: 130 }, water: [row("w1", { ml: 1700 })], entries: [row("e1", { meal: "lunch", item: "Curry", kcal: 900, protein_g: 140, carbs_g: 120, fat_g: 45, fibre_g: 9.5, salt_g: 5.4 })] }));
    const summary = await screen.findByRole("region", { name: "The day so far" });
    // Protein past the top of its range is no reason to stop.
    for (const line of ["Room for about 720 to 1,080 more.", "Protein140gIn range100–130 g", "Carbs120g60 g to go180–240 g", "Fat45gIn range40–70 g", "Fibre9.5g16 g to go25 g or more", "Salt5.4g0.4 g overup to 5 g", "Water1,700mlReached1,600 ml or more"]) expect(summary).toHaveTextContent(line);
  });
  it("compares with general ranges until there are own ones, and says so", async () => {
    await open(day({ targets: null, waterGoal: null }));
    const summary = await screen.findByRole("region", { name: "The day so far" });
    expect(summary).toHaveTextContent("General range 1,800–2,200 kcal");
    expect(summary).toHaveTextContent("These are general ranges for an adult who eats about 2,000 kcal a day.");
    expect(summary).toHaveTextContent("Salt0g5 g leftup to 5 g");
    fireEvent.click(within(summary).getByRole("button", { name: "Work out my daily range" }));
    await waitFor(() => expect(view.mock.lastCall?.[1]).toBe("goals"));
  });
  it("says which way of logging uses no AI, where there is AI", async () => {
    await open(day());
    expect(await screen.findByRole("heading", { name: "Log food" })).toBeVisible();
    expect(screen.queryByText(/No AI is used/)).toBeNull();
    cleanup();
    list.mockResolvedValue({ extensions: [{ manifest: { ...nutritionExtension, skill: "Help with meals." }, state: "ready", install: { settings: {} } }] } as never);
    await open(day());
    expect(await screen.findByRole("heading", { name: "Log food yourself" })).toBeVisible();
    expect(screen.getByText(/No AI is used here/)).toBeVisible();
  });
  it("asks the server for another day, and offers no later one than today", async () => {
    await open(day());
    expect(await screen.findByRole("button", { name: "Next day" })).toBeDisabled();
    fireEvent.click(button("Previous day"));
    await waitFor(() => expect(view.mock.lastCall?.[4]).toBe("2026-12-29"));
  });
  it("speaks the user's language", async () => {
    await open(day(), { locale: "ja" });
    fireEvent.click(await screen.findByRole("button", { name: /Porridge/ }));
    expect(await screen.findByText("Porridgeを記録しました（320 kcal）。")).toBeVisible();
  });
});

describe("the other screens", () => {
  const totals = (date: string, kcal: number, protein_g = 60) => ({ date, entries: kcal ? 3 : 0, sums: { kcal, protein_g, fat_g: 50, carbs_g: 200, fibre_g: 30, salt_g: 3 }, unknown: {}, water: null, minutes: 0 });
  it("names one thing to try, and opens a day from the chart", async () => {
    const days = [1700, 1750, 1800, 1700, 300, 0, 1750].map((kcal, i) => totals(`2026-12-${23 + i}`, kcal));
    await open({ view: "week", today, targets, missing: [], waterGoal: null, days, before: [], weight: null, foods: [{ name: "Tofu", count: 1, sums: { kcal: 200, protein_g: 20, fat_g: 0, carbs_g: 0, fibre_g: 0, salt_g: 0 } }] });
    expect(await screen.findByRole("heading", { name: "Add about 40 g of protein a day" })).toBeVisible();
    expect(screen.getByText(/You logged 5 whole days of the last 7, and 5 were inside your range/)).toBeVisible();
    fireEvent.click(button("Sun, Dec 27: 300 kcal, logged in part"));
    await waitFor(() => expect(view.mock.lastCall?.slice(1, 5)).toEqual(["today", "en", 7, "2026-12-27"]));
  });
  it.each([
    ["en", {}, "Your average is a little above your range. At your weight, there's no need to eat less."],
    ["en", { pace_known: 1, pace_gap: -0.3, trend_kg_week: -0.3 }, "Eating at the top of your range, or above it, is fine."],
    ["zh-CN", {}, "你的平均值略高于范围。以你目前的体重，不需要少吃。"], ["ja", {}, "平均が範囲を少し上回っています。今の体重なら、食べる量を減らす必要はありません。"],
  ])("suggests no smaller portions at or under the healthy range: %s, %j", async (locale, t, words) => {
    const days = [2300, 2350, 2400, 2300].map((kcal, i) => totals(`2026-12-${26 + i}`, kcal, 110));
    await open({ view: "week", today, targets: { ...targets, weight_now: 43, healthy_min_kg: 47.4, ...t }, missing: [], waterGoal: null, days, before: [], weight: null, foods: [{ name: "Rice", count: 4, sums: { kcal: 900, protein_g: 10, fat_g: 0, carbs_g: 0, fibre_g: 0, salt_g: 0 } }] }, { locale });
    const next = (await screen.findAllByRole("region")).find((e) => e.dataset.tour === "nutrition-next")!;
    expect(next).toHaveTextContent(words);
    expect(next).not.toHaveTextContent(/Take off|smaller|keep it up|减少|減らす$/);
  });
  it("draws any amount by day, and lists them all against their ranges", async () => {
    const days = [1700, 1750, 1800, 1700, 300, 0, 1750].map((kcal, i) => ({ ...totals(`2026-12-${23 + i}`, kcal, i === 0 ? 105 : 60), water: i < 2 ? 1700 : null, salt_g: 3 }));
    days[1] = { ...days[1], unknown: { fibre_g: 900 } };
    const foods = [{ name: "Tofu", count: 2, sums: { kcal: 200, protein_g: 30, fat_g: 0, carbs_g: 0, fibre_g: 0, salt_g: 0 } }, { name: "Rice", count: 5, sums: { kcal: 900, protein_g: 10, fat_g: 0, carbs_g: 0, fibre_g: 0, salt_g: 0 } }];
    await open({ view: "week", today, targets, missing: [], waterGoal: 1600, days, before: [], weight: null, foods });
    const table = await screen.findByRole("table"), line = (name: string) => within(within(table).getByRole("rowheader", { name }).closest("tr")!);
    expect(line("Protein").getByText("69 g")).toBeVisible();
    expect(line("Protein").getByText("1 of 5 days")).toBeVisible();
    // 30 g is past the minimum already, whatever the rest had.
    expect(line("Fibre").getByText("5 of 5 days")).toBeVisible();
    expect(line("Water").getByText("2 of 2 days")).toBeVisible();
    expect(screen.getByRole("heading", { name: "What added the most calories" })).toBeVisible();
    expect(screen.getAllByRole("listitem").find((e) => e.textContent?.startsWith("Rice"))).toHaveTextContent("Rice ×5900 kcal · 82%");
    fireEvent.click(button("Protein"));
    expect(button("Wed, Dec 23: 105 g, reached")).toBeVisible();
    expect(button("Thu, Dec 24: 60 g, 40 g short")).toBeVisible();
    expect(button("Mon, Dec 28: nothing logged")).toBeVisible();
    expect(screen.getAllByRole("listitem").find((e) => e.textContent?.startsWith("Tofu"))).toHaveTextContent("Tofu ×230 g · 75%");
    fireEvent.click(button("Fibre"));
    expect(button("Thu, Dec 24: 30 g or more, as some foods have no value for it")).toBeVisible();
  });
  it.each([
    ["en", {}, "49 kg−1 kg since the period before"], ["en", { within: true as const }, "49 kg−1 kg since your first weigh-in in this period"],
    ["zh-CN", { within: true as const }, "49 kg较本时段首次称重 −1 kg"], ["ja", { within: true as const }, "49 kgこの期間の最初の記録から −1 kg"],
  ])("says what the weight is compared with: %s, %j", async (locale, which, words) => {
    await open({ view: "week", today, targets, missing: [], waterGoal: null, days: [totals("2026-12-29", 1700)], before: [], weight: { from: 50, to: 49, ...which }, foods: [] }, { locale });
    expect(await screen.findByText(words.slice(5))).toBeVisible();
    expect(screen.getByText(words.slice(5)).closest("dd")).toHaveTextContent(words);
  });
  it("says where the calories came from, in parts that add up", async () => {
    const days = [1700, 1750, 1800].map((kcal, i) => totals(`2026-12-${27 + i}`, kcal));
    await open({ view: "week", today, targets, missing: [], waterGoal: null, days, before: [], weight: null, foods: [] });
    const card = await screen.findByRole("region", { name: "Where your calories came from" });
    // 240, 800 and 450 kcal a day.
    expect(card).toHaveTextContent("Protein16%Carbs54%range 40–53%Fat30%range 20–35%");
  });
  it("won't save a second usual food under the same name", async () => {
    await open({ view: "foods", today, targets, missing: [], waterGoal: null, recent: [], savedFoods: [row("f1", { name: "Granola", kcal: 200 })], savedMeals: [] });
    fireEvent.click(await screen.findByRole("button", { name: "New usual food" }));
    type("What was it?", "granola");
    type("Calories", "210");
    fireEvent.click(button("Save food"));
    expect(screen.getByLabelText("What was it?")).toHaveAccessibleDescription(/already have this one/);
    expect(post).not.toHaveBeenCalled();
  });
  const about = { sex: "female", age: 34, height_cm: 166, weight_kg: 54, activity: "light", goal: "maintain" };
  const goals = (t: object, profile: object = about) => open({ view: "goals", today, targets: { ...targets, healthy_min_kg: 40, plan_goal_kg: 0, weeks_to_goal: 0, resting_kcal: 1250, formula_maintenance: 1720, adaptive: 0, ...t }, missing: [], waterGoal: null, weights: [], profile, logged: 0, weighDays: 0 } as unknown as NutritionData);
  const measurements = (patch: object = {}) => open({ view: "measurements", today, targets, missing: [], waterGoal: null, readings: { body_stats: [], measure_entries: [] }, own: [], sharing: {}, profile: about, weighDays: 4, ...patch } as unknown as NutritionData);
  const weights = (t: object) => measurements({ targets: { ...targets, ...t }, readings: { body_stats: [row("w1", { date: today, weight_kg: 68 })] } });
  it("lists a range for everything, with where it comes from, and offers goals beyond weight", async () => {
    await goals({ protein_high: 130 });
    const card = await screen.findByRole("region", { name: "Your daily range" });
    for (const line of ["Protein100–130 gabout 1.5 g for each kg you weigh", "Fat40–70 g20–35% of your calories", "Saltup to 5 gthe World Health Organization's limit", "Water1,600 ml or more"]) expect(card).toHaveTextContent(line);
    expect(card).toHaveTextContent("Worked out on this device from published formulas, without AI.");
    fireEvent.click(button("Edit"));
    for (const [name, words] of [["Body recomposition", /build muscle and lose fat/], ["Endurance training", /more carbohydrate, less fat/], ["Eat healthier", /No weight to reach/]] as const) {
      fireEvent.click(button(name));
      expect(screen.getByText(words)).toBeVisible();
    }
  });
  it("draws a measurement of one's own with its target, and moves through it with the keys", async () => {
    const own = [row("m1", { key: "hr", name: "Resting heart rate", unit: "bpm", low: 50, high: 60, share: false })];
    const reading = (id: string, date: string, value: number) => row(id, { measure: "hr", date, value });
    await measurements({ own, readings: { measure_entries: [reading("a", "2026-12-28", 58), reading("b", "2026-12-20", 61), reading("c", "2026-10-15", 66), reading("d", "2026-03-01", 70), row("e", { measure: "other", date: today, value: 1 })] } });
    const card = await screen.findByRole("region", { name: "Resting heart rate" });
    expect(card).toHaveTextContent("58 bpm Dec 28");
    // Three months to start with, so the reading from March isn't in it.
    expect(card).toHaveTextContent("Your target is 50–60 bpm. 1 of 3 readings were inside it.");
    expect(card).toHaveTextContent("Change−8 bpm");
    const chart = within(card).getByRole("group", { name: /^Resting heart rate from 66 bpm on Oct 15 to 58 bpm on Dec 28/ });
    fireEvent.focus(chart);
    expect(chart).toHaveTextContent("58 bpm, Mon, Dec 28");
    fireEvent.keyDown(chart, { key: "ArrowLeft" });
    expect(chart).toHaveTextContent("61 bpm, Sun, Dec 20");
    fireEvent.click(button("1 year"));
    expect(card).toHaveTextContent("1 of 4 readings were inside it.");
    fireEvent.click(button("30 days"));
    expect(card).toHaveTextContent("1 of 2 readings were inside it.");
  });
  it("won't take a second measurement of the same name, or a target that ends before it starts", async () => {
    await measurements({ own: [row("m1", { key: "sleep", name: "Sleep", unit: "h", share: false })] });
    fireEvent.click(await screen.findByRole("button", { name: "Something of your own" }));
    for (const [label, value] of [[/^Name/, "sleep"], [/^Target from/, "9"], [/^Target to/, "7"]] as const) fireEvent.change(screen.getByLabelText(label), { target: { value } });
    fireEvent.click(button("Start tracking"));
    expect(screen.getByLabelText(/^Name/)).toHaveAccessibleDescription("You already have this one.");
    expect(screen.getByLabelText(/^Target to/)).toHaveAccessibleDescription("This should be more than where the target starts.");
    expect(post).not.toHaveBeenCalled();
  });
  it("says a target above what someone uses would add weight, not hold it steady", async () => {
    await goals({ weight_now: 45, maintenance_kcal: 924, kcal: 1200, kcal_low: 1200, kcal_high: 1320, plan_rate: -0.5, goal_rate_kg_week: -0.5, pace_kg_week: 0.25, plan_goal_kg: 41 }, { ...about, age: 85, height_cm: 145, weight_kg: 45, goal: "lose", goal_weight_kg: 41 });
    expect(await screen.findByText(/expect to gain about 0.25 kg a week rather than lose/)).toBeVisible();
    expect(screen.queryByText(/hold steady/)).toBeNull();
    expect(screen.queryByText(/For your pace/)).toBeNull();
    expect(screen.getByText(/under the lowest amount suggested here, so the target is 1,200 kcal/)).toBeInTheDocument();
  });
  const reached = { weight_now: 45, maintenance_kcal: 1022, kcal: 1200, kcal_low: 1200, kcal_high: 1320, plan_rate: 0, goal_rate_kg_week: -0.5, pace_kg_week: 0.16, plan_goal_kg: 46 };
  it("doesn't call a range steady that starts above what someone uses", async () => {
    await goals(reached, { ...about, weight_kg: 45, goal_weight_kg: 46 });
    expect(await screen.findByText("You're already at or below your goal weight.")).toBeVisible();
    expect(screen.getByText("The lowest amount suggested here, 1,200 kcal, is more than the 1,020 kcal or so you use in a day, so expect to gain about 0.16 kg a week.")).toBeVisible();
    cleanup();
    await goals({ ...reached, maintenance_kcal: 1500, kcal: 1500, kcal_low: 1350, pace_kg_week: 0 }, { ...about, goal_weight_kg: 46 });
    expect(await screen.findByText("You're already at or below your goal weight, so this range keeps your weight steady.")).toBeVisible();
    expect(screen.queryByText(/expect to gain/)).toBeNull();
  });
  it("gives no time to a goal when the weight would hold steady", async () => {
    await goals({ ...reached, maintenance_kcal: 1218, plan_rate: -0.5, pace_kg_week: -0.02, weeks_to_goal: 10 });
    expect(await screen.findByText(/your weight would hold steady/)).toBeVisible();
    expect(screen.queryByText(/At this pace/)).toBeNull();
  });
  it("never says a losing plan adds calories because of rounding", async () => {
    await goals({ ...reached, maintenance_kcal: 1195, plan_rate: -0.5, pace_kg_week: 0 });
    expect(await screen.findByText("Nothing is added or taken off, so your weight holds steady.")).toBeInTheDocument();
    expect(screen.queryByText(/For your pace/)).toBeNull();
  });
  it.each([
    [-0.25, 0, "higher"], [-0.25, 0.05, "higher"], [-0.25, -0.55, "lower"], [-0.25, -0.2, "close"], [-0.25, -0.35, "close"],
    [0.25, 0, "lower"], [0.25, 0.2, "close"], [-0.5, -0.3, "close"], [-0.5, 0, "higher"], [-1, -0.75, "close"], [-1, -0.6, "higher"], [0, 0.25, "close"], [0, 0.35, "higher"],
    // Weigh-ins can't show a difference this small.
    [-0.07, -0.03, "close"], [-0.07, -0.13, "close"], [-0.12, 0.05, "higher"],
  ])("compares a plan of %d kg a week with %d", async (pace, trend, verdict) => {
    await weights({ pace_known: 1, plan_rate: pace, goal_rate_kg_week: pace, pace_kg_week: pace, trend_kg_week: trend, pace_gap: Math.round((trend - pace) * 100) / 100 });
    const text = await screen.findByText(/^Over the last 30 days/);
    expect(text).toHaveTextContent({ close: "That's close to plan.", lower: "That's lower than planned.", higher: "That's higher than planned." }[verdict]!);
    if (pace === -0.25) expect(text).toHaveTextContent("aims for −0.25.");
  });
  it.each([[0, 0.5, null], [0, -0.26, "lower"], [0, -0.1, null], [0.21, 0.5, null]])("doesn't call gaining a slip, or losing on track, under the healthy range: %d, %d", async (pace, trend, verdict) => {
    await weights({ weight_now: 43, healthy_min_kg: 47.4, pace_known: 1, plan_rate: pace, goal_rate_kg_week: -0.5, pace_kg_week: pace, trend_kg_week: trend, pace_gap: Math.round((trend - pace) * 100) / 100 });
    const text = await screen.findByText(/^Over the last 30 days/);
    if (verdict) expect(text).toHaveTextContent("Eating nearer the top of your range is fine."); else expect(text.textContent).toMatch(/aims (for [^ ]+|to keep it steady)\.$/);
  });
  it("mentions the lowest amount only when it changed the target", async () => {
    const steady = { plan_rate: 0, goal_rate_kg_week: 0, pace_kg_week: 0, weight_now: 54, maintenance_kcal: 1715, kcal: 1720, kcal_low: 1550, kcal_high: 1890 };
    await goals(steady);
    expect(await screen.findByText(/your weight holds steady/)).toBeInTheDocument();
    expect(screen.queryByText(/^That is under the lowest amount/)).toBeNull();
    cleanup();
    await goals({ ...steady, maintenance_kcal: 1100, kcal: 1200, kcal_low: 1200, pace_kg_week: 0.09 });
    expect(await screen.findByText(/^That is under the lowest amount/)).toBeInTheDocument();
  });
  it("logs a new profile weight as a weigh-in, because the targets follow the newest one", async () => {
    const profile = { sex: "female", age: 34, height_cm: 166, weight_kg: 68, activity: "light", goal: "lose_slow", goal_weight_kg: 63 };
    await open({ view: "goals", today, targets, missing: [], waterGoal: null, weights: [row("w1", { date: "2026-12-20", weight_kg: 66 })], profile, logged: 3, weighDays: 1 });
    const about = await screen.findByRole("region", { name: "About you" });
    fireEvent.click(within(about).getByRole("button", { name: "Edit" }));
    const weight = within(about).getByLabelText("Weight");
    expect(weight).toHaveValue("66");
    fireEvent.change(weight, { target: { value: "65.5" } });
    fireEvent.click(within(about).getByRole("button", { name: "Save" }));
    await screen.findByText("Saved. 65.5 kg is also logged as today's weight.");
    expect(single).toHaveBeenCalledWith(nutritionExtension.id, "profile", { weight_kg: 65.5 });
    expect(post).toHaveBeenCalledWith(nutritionExtension.id, "body_stats", [{ date: today, weight_kg: 65.5 }], expect.any(String));
  });
});

describe("the page around it", () => {
  it("offers another try when a view fails", async () => {
    await open(day());
    await screen.findByRole("combobox");
    view.mockRejectedValueOnce(new Error());
    act(() => { window.dispatchEvent(new Event("focus")); });
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(screen.getByRole("combobox")).toBeVisible();
  });
  it("keeps what is being typed when the page refreshes itself", async () => {
    await open(day());
    fireEvent.change(await screen.findByRole("combobox"), { target: { value: "half a wor" } });
    const calls = view.mock.calls.length;
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(view.mock.calls.length).toBeGreaterThan(calls);
    expect(screen.getByRole("combobox")).toHaveValue("half a wor");
  });
  it("draws blocks these screens don't replace, and only blocks when there is no Nutrition data", async () => {
    const extra: ResolvedBlock = { type: "markdown", text: "From another edition" };
    await open(day(), { blocks: [{ type: "callout", tone: "info", text: "Replaced" }, extra] });
    expect(await screen.findByText("From another edition")).toBeVisible();
    expect(screen.queryByText("Replaced")).toBeNull();
  });
  it("falls back to the plain blocks without the data", async () => {
    await open(undefined, { blocks: [{ type: "callout", tone: "info", text: "Plain block" }] });
    expect(await screen.findByText("Plain block")).toBeVisible();
    expect(screen.getByText(/Targets need/)).toBeVisible();
  });
});
