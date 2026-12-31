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
  window.history.replaceState(null, "", `/extensions/nutrition?view=${name}`);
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
    expect(summary).toHaveTextContent("2,300 kcal including estimates");
    expect(summary).toHaveTextContent("About 320 above your range. One day makes little difference.");
    expect(summary).toHaveTextContent("Some foods have only calories");
    expect(summary).toHaveTextContent("FatUnknown");
    expect(summary).not.toHaveTextContent("0 g /");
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
    await open({ view: "goals", today, targets: { ...targets, pace_known: 1, plan_rate: pace, goal_rate_kg_week: pace, pace_kg_week: pace, trend_kg_week: trend, pace_gap: Math.round((trend - pace) * 100) / 100 }, missing: [], waterGoal: null, weights: [row("w1", { date: today, weight_kg: 68 })], profile: about, logged: 20, weighDays: 4 });
    const text = await screen.findByText(/^Over the last 30 days/);
    expect(text).toHaveTextContent({ close: "That's close to plan.", lower: "That's lower than planned.", higher: "That's higher than planned." }[verdict]!);
    if (pace === -0.25) expect(text).toHaveTextContent("aims for −0.25.");
  });
  it.each([[0, 0.5, null], [0, -0.26, "lower"], [0, -0.1, null], [0.21, 0.5, null]])("doesn't call gaining a slip, or losing on track, under the healthy range: %d, %d", async (pace, trend, verdict) => {
    await open({ view: "goals", today, targets: { ...targets, weight_now: 43, healthy_min_kg: 47.4, pace_known: 1, plan_rate: pace, goal_rate_kg_week: -0.5, pace_kg_week: pace, trend_kg_week: trend, pace_gap: Math.round((trend - pace) * 100) / 100 }, missing: [], waterGoal: null, weights: [row("w1", { date: today, weight_kg: 43 })], profile: about, logged: 20, weighDays: 4 });
    const text = await screen.findByText(/^Over the last 30 days/);
    if (verdict) expect(text).toHaveTextContent("Eating nearer the top of your range is fine."); else expect(text.textContent).toMatch(/aims for [^ ]+\.$/);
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
    expect(single).toHaveBeenCalledWith(nutritionExtension.id, "profile", expect.objectContaining({ weight_kg: 65.5, goal: "lose_slow" }));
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
