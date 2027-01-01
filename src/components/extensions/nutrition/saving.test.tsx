import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nutritionExtension } from "@/lib/extensions/bundled/nutrition";
import { groupMeals, knownFoods, type Row } from "@/lib/extensions/nutrition/model";
import type { MoreFood } from "@/lib/extensions/nutrition/more-foods";
import type { RecordData } from "@/lib/extensions/records";
import { extensionsApi } from "../extensions-client";
import { ExtensionPage } from "../ExtensionPage";

// An edition can know more foods, and these tests add ones that no list has.
const more = vi.hoisted(() => ({ foods: [] as MoreFood[] }));
vi.mock("@/lib/extensions/nutrition/more-foods", () => ({ moreFoods: (name: string) => more.foods.filter((food) => food.data.item.toLowerCase().includes(name.toLowerCase())) }));
vi.mock("@/lib/client-navigation", async (original) => ({ ...await original<object>(), useAppNavigation: () => vi.fn() }));
vi.mock("@/components/manager-workspace/page-header", () => ({ WorkspacePageHeader: ({ tabs, actions }: { tabs: ReactNode; actions: ReactNode }) => <header>{tabs}{actions}</header> }));

const post = vi.spyOn(extensionsApi, "addRecords"), patch = vi.spyOn(extensionsApi, "updateRecord"), del = vi.spyOn(extensionsApi, "deleteRecord"), single = vi.spyOn(extensionsApi, "addRecord");
const list = vi.spyOn(extensionsApi, "list"), view = vi.spyOn(extensionsApi, "view");
let today = "2026-12-30";
/** What the server holds: records by collection, and the batches it has already saved. */
let store: Record<string, Row[]>, batches: Set<string>, profile: RecordData | null, sharing: Record<string, boolean>, slow: number, loading: number, next: number;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const wait = () => sleep(slow);
/** Long enough for everything in flight to arrive and be drawn. */
const settle = (ms = 60) => act(async () => { await sleep(ms); });
const rows = (collection: string) => (store[collection] ??= []);
const put = (collection: string, ...items: object[]) => { for (const data of items as RecordData[]) rows(collection).push({ id: `${collection}-${next++}`, data }); };
const eaten = () => rows("food_entries").map((r) => r.data);

function answer(name: string, at?: string) {
  const base = { targets: null, missing: [], waterGoal: null, today }, date = at && at < today ? at : today;
  const newest = [...rows("food_entries")].reverse().sort((a, b) => String(b.data.date).localeCompare(String(a.data.date)));
  if (name === "goals") return { ...base, view: "goals", weights: [...rows("body_stats")].reverse(), profile, logged: 0, weighDays: 0, targets: profile ? { kcal: 1800, kcal_low: 1620, kcal_high: 1980 } : null };
  if (name === "measurements") return { ...base, view: "measurements", readings: Object.fromEntries(["body_stats", "measure_entries", "tape", "range"].map((c) => [c, [...rows(c)].reverse()])), own: rows("measures"), sharing, profile, weighDays: 0 };
  const saved = { savedFoods: rows("saved_foods"), savedMeals: [...rows("saved_meals")].reverse() };
  if (name === "foods") return { ...base, view: "foods", recent: knownFoods(newest), ...saved };
  const on = (collection: string) => rows(collection).filter((r) => r.data.date === date);
  return { ...base, view: "today", date, entries: on("food_entries"), water: on("water"), exercise: on("exercise"), weight: null, recent: knownFoods(newest, date), past: [], activities: [], ...saved };
}
async function open(name = "today", { locale = "en", at }: { locale?: string; at?: string } = {}) {
  window.history.replaceState(null, "", `/extensions/nutrition?view=${name}`);
  view.mockImplementation(async (...args) => { if (loading) await sleep(loading); return { view: args[1], today, blocks: [], missing: [], nutrition: structuredClone(answer(String(args[1]), args[4] as string | undefined)) } as never; });
  render(<NextIntlClientProvider locale={locale} messages={{}}><ExtensionPage slug="nutrition" /></NextIntlClientProvider>);
  await waitFor(() => expect(view).toHaveBeenCalled());
  if (at) for (let day = today; day !== at; ) { fireEvent.click(await screen.findByRole("button", { name: "Previous day" })); const before = view.mock.calls.length; await waitFor(() => expect(view.mock.calls.length).toBeGreaterThanOrEqual(before)); day = String(view.mock.lastCall?.[4]); await screen.findByRole("button", { name: "Back to today" }); }
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });
/** The input with this label. A section can carry the same name, as Weight does. */
const input = (label: string) => screen.getAllByLabelText(label).find((e) => e.tagName === "INPUT") as HTMLInputElement;
const type = (label: string, value: string) => fireEvent.change(input(label), { target: { value } });
/** Type into the search box and press Enter. */
async function enter(text: string) {
  const box = await screen.findByRole("combobox");
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: "Enter" });
  await act(async () => { await wait(); });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 30, 12, 30) });
  localStorage.clear();
  today = "2026-12-30"; store = {}; batches = new Set(); profile = null; sharing = {}; more.foods = []; slow = 0; loading = 0; next = 0;
  list.mockResolvedValue({ extensions: [{ manifest: nutritionExtension, state: "ready", install: { settings: {} } }] } as never);
  post.mockImplementation(async (_id, collection, items, batch) => {
    await wait();
    const seen = batches.has(`${collection}:${batch}`);
    batches.add(`${collection}:${batch}`);
    // Like the server: a batch it already has is not saved again, and comes back as null.
    return { records: items.map((data) => { if (seen) return null; put(collection, data as object); return { ...rows(collection).at(-1)!, collection }; }) } as never;
  });
  patch.mockImplementation(async (_id, collection, id, data) => { await wait(); const row = rows(collection).find((r) => r.id === id); if (!row) throw Object.assign(new Error(), { status: 404 }); row.data = { ...row.data, ...data as RecordData }; return { record: row } as never; });
  del.mockImplementation(async (_id, collection, id) => { await wait(); store[collection] = rows(collection).filter((r) => r.id !== id); return { ok: true } as never; });
  single.mockImplementation(async (_id, collection, data) => { await wait(); /* Like the server: a single record keeps what a save leaves out. */ if (collection === "profile") profile = { ...profile, ...data as RecordData }; else put(collection, data); return { record: {} } as never; });
});
afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); });
const down = () => Object.assign(new Error(), { status: 503 });
const offline = () => post.mockRejectedValueOnce(down());
/** The records are stored, but the answer never arrives. */
const lost = () => post.mockImplementationOnce(async (_id, collection, items, batch) => { put(collection, ...items); batches.add(`${collection}:${batch}`); throw down(); });
const failing = () => within(screen.getAllByRole("status").find((s) => within(s).queryByRole("button", { name: "Dismiss" }))!);
const newFood = async (name: string, kcal: string) => { fireEvent.click(await screen.findByRole("button", { name: "New food" })); type("What was it?", name); type("Calories", kcal); };

describe("a typed amount, saved with Enter", () => {
  it.each([
    ["en", "2 eggs", "Boiled egg", 100], ["en", "3 cookies", "Chocolate chip cookies", 45], ["en", "½ avocado", "Avocado", 75], ["en", "8 sushi", "Sushi", 240], ["en", "2 apples", "Apple", 364],
    ["en", "1/2 banana", "Banana", 59], ["en", "1 kg watermelon", "Watermelon", 1000], ["en", "8 oz salmon", "Salmon, grilled or baked", 226.8], ["en", "1,000 ml cola", "Cola", 1000], ["en", "2 slices white bread", "White bread", 60],
    ["ja", "卵2個", "ゆで卵", 100], ["ja", "バナナ1本", "バナナ", 118], ["zh-CN", "2个鸡蛋", "水煮蛋", 100], ["zh-CN", "6个煎饺", "煎饺", 120],
  ])("%s: %s", async (locale, text, item, grams) => {
    await open("today", { locale });
    await enter(text);
    expect(eaten()).toEqual([expect.objectContaining({ item, grams })]);
  });
  it.each(["tea", "oil", "10 ml oil", "cheese", "30 g cheese", "ham", "butter", "milk", "water", "6 dumplings", "10 almonds", "20 grapes", "0 eggs"])("%s: asks or offers, and saves nothing", async (text) => {
    await open();
    await enter(text);
    expect(eaten()).toEqual([]);
  });
  it("asks when the food has no weight of its own", async () => {
    put("saved_foods", { name: "Lasagne home", kcal: 800 });
    await open();
    await enter("100 g lasagne home");
    expect(eaten()).toEqual([]);
    expect(screen.getByRole("group", { name: "How much Lasagne home?" })).toHaveTextContent("100 g");
    fireEvent.click(button(/values for 100 g/));
    expect(screen.getByLabelText("What was it?")).toHaveValue("Lasagne home");
    expect(screen.getByLabelText(/^Amount/)).toHaveValue("100");
  });
  describe("a food that comes without a usual portion", () => {
    beforeEach(() => { more.foods = [{ id: "oil", data: { item: "Olive oil", grams: 100, kcal: 884, source: "text", confidence: "medium" } }, { id: "bar", portion: "1 bar", data: { item: "Oat bar", grams: 40, kcal: 180, source: "text", confidence: "medium" } }]; });
    it.each([["Enter", "olive oil"], ["a click", "olive"]])("asks how much after only its name and %s, and offers 100 g", async (how, typed) => {
      await open();
      if (how === "Enter") await enter(typed); else {
        fireEvent.change(await screen.findByRole("combobox"), { target: { value: typed } });
        const option = screen.getByRole("option", { name: /^Olive oil/ });
        expect(option).toHaveTextContent("choose an amount");
        expect(option).not.toHaveTextContent("884");
        fireEvent.click(option);
      }
      const ask = within(screen.getByRole("group", { name: "How much Olive oil?" }));
      expect(eaten()).toEqual([]);
      expect(ask.getByLabelText("Amount")).toHaveFocus();
      fireEvent.click(ask.getByRole("button", { name: "100 g · ≈ 884 kcal" }));
      await screen.findByText(/Olive oil logged/);
      expect(eaten()).toEqual([expect.objectContaining({ item: "Olive oil", grams: 100 })]);
    });
    it("logs the weight that is typed then, and another food by its portion with one Enter", async () => {
      await open();
      await enter("olive oil");
      type("Amount", "14");
      fireEvent.click(button("Log it"));
      await screen.findByText(/Olive oil logged/);
      await enter("oat bar");
      expect(eaten().map((e) => [e.item, e.grams, e.kcal])).toEqual([["Olive oil", 14, 124], ["Oat bar", 40, 180]]);
    });
    it("asks before it goes into a saved meal too", async () => {
      put("saved_meals", { name: "Salad", item: "Leaves", kcal: 10 });
      await open("foods");
      fireEvent.click(await screen.findByRole("button", { name: /^Salad/ }));
      fireEvent.click(button("Add a food"));
      type("Which food?", "olive oil");
      fireEvent.click(button(/^Olive oil/));
      expect(screen.getByRole("group", { name: "How much Olive oil?" })).toBeVisible();
      expect(rows("saved_meals")).toHaveLength(1);
    });
  });
  it("carries a typed weight into the form for a new food", async () => {
    await open();
    await enter("150 g moussaka");
    expect(screen.getByLabelText("What was it?")).toHaveValue("moussaka");
    expect(screen.getByLabelText(/^Amount/)).toHaveValue("150");
  });
});

describe("when the text doesn't say which food, or how much", () => {
  const box = () => screen.getByRole("combobox");
  const options = () => screen.getAllByRole("option");
  it("selects nothing by itself, and says so when Enter is pressed", async () => {
    await open();
    await enter("ham");
    expect(options().map((o) => o.getAttribute("aria-selected"))).not.toContain("true");
    expect(box()).not.toHaveAttribute("aria-activedescendant");
    expect(screen.getByText(/^Nothing is logged yet/)).toBeVisible();
    // The pointer resting on the list is no choice either.
    fireEvent.mouseEnter(options()[0]); fireEvent.mouseOver(options()[0]);
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(eaten()).toEqual([]);
    fireEvent.keyDown(box(), { key: "ArrowDown" });
    expect(options()[0]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(box(), { key: "Enter" });
    await screen.findByText(/Hamburger logged/);
    expect(eaten()).toEqual([expect.objectContaining({ item: "Hamburger", grams: 110 })]);
  });
  it("counts the food that was chosen from the list", async () => {
    await open();
    await enter("6 dumplings");
    expect(options()[0]).toHaveTextContent("Dumplings, pan-fried6 pieces · 120 g");
    fireEvent.click(options()[1]);
    await screen.findByText(/Dumplings, steamed logged/);
    expect(eaten()).toEqual([expect.objectContaining({ item: "Dumplings, steamed", grams: 120, kcal: 136 })]);
  });
  it("shows how a count was worked out", async () => {
    await open();
    fireEvent.change(await screen.findByRole("combobox"), { target: { value: "3 dumplings" } });
    expect(options()[0]).toHaveTextContent("3 × 20 g · 60 g");
  });
  it("asks for the weight, the portion or that many portions", async () => {
    await open();
    await enter("3 mangoes");
    const ask = screen.getByRole("group", { name: "How much Mango?" });
    expect(within(ask).getAllByRole("button").map((b) => b.textContent)).toEqual(["Log it", "1 cup, sliced · 165 g · ≈ 99 kcal", "Cancel"]);
    const grams = within(ask).getByRole("textbox");
    expect(grams).toHaveFocus();
    for (const wrong of ["", "0", "6000", "x"]) { fireEvent.change(grams, { target: { value: wrong } }); fireEvent.submit(grams); expect(grams).toHaveAccessibleDescription("Use a number from 1 to 5,000."); }
    expect(eaten()).toEqual([]);
    fireEvent.change(grams, { target: { value: "400" } });
    fireEvent.submit(grams);
    await screen.findByText(/Mango logged/);
    expect(eaten()).toEqual([expect.objectContaining({ item: "Mango", grams: 400, kcal: 240 })]);
    expect(box()).toHaveValue("");
  });
  it("offers a very large count instead of saving it, and doesn't offer ten handfuls of almonds", async () => {
    await open();
    await enter("5 ramen");
    expect(eaten()).toEqual([]);
    expect(button(/^5 × 1 bowl/)).toBeVisible();
    fireEvent.click(button("Cancel"));
    expect(box()).toHaveValue("5 ramen");
    await enter("10 almonds");
    expect(screen.queryByRole("button", { name: /^10 ×/ })).toBeNull();
    fireEvent.click(button(/^1 handful/));
    await screen.findByText(/Almonds logged/);
    expect(eaten()).toEqual([expect.objectContaining({ item: "Almonds", grams: 28 })]);
  });
  it("uses the same rule when a food is added to a saved meal", async () => {
    put("saved_meals", { name: "Breakfast set", item: "Toast", kcal: 100 });
    await open("foods");
    fireEvent.click(await screen.findByRole("button", { name: /^Breakfast set/ }));
    fireEvent.click(button("Add a food"));
    const add = async (text: string) => { type("Which food?", text); fireEvent.submit(input("Which food?")); await act(async () => { await wait(); }); };
    await add("ham");
    expect(rows("saved_meals")).toHaveLength(1);
    await add("2 eggs");
    expect(rows("saved_meals").at(-1)!.data).toMatchObject({ name: "Breakfast set", item: "Boiled egg", grams: 100 });
    await add("10 almonds");
    expect(rows("saved_meals")).toHaveLength(2);
    expect(screen.getByRole("group", { name: "How much Almonds?" })).toBeVisible();
  });
});

describe("saving once", () => {
  it("saves one copy when a button is clicked twice", async () => {
    put("food_entries", { date: "2026-12-29", meal: "breakfast", item: "Toast", kcal: 200 }, { date: "2026-12-29", meal: "breakfast", item: "Jam", kcal: 50 });
    slow = 20;
    await open("today", { at: "2026-12-29" });
    const twice = async (name: string | RegExp) => { const b = button(name); fireEvent.click(b); fireEvent.click(b); await act(async () => { await new Promise((r) => setTimeout(r, 60)); }); };
    await twice("Copy to today");
    expect(eaten().filter((e) => e.date === today)).toHaveLength(2);
    fireEvent.click(button("Save as a meal"));
    await twice("Save meal");
    expect(rows("saved_meals")).toHaveLength(2);
    fireEvent.click(button("Remove Jam"));
    await screen.findByText("Jam removed.");
    await twice("Undo");
    expect(eaten().filter((e) => e.date !== today)).toHaveLength(2);
    fireEvent.click(button("Log weight"));
    type("Weight", "66");
    await twice("Save");
    expect(rows("body_stats")).toHaveLength(1);
    fireEvent.click(button("Add exercise"));
    type("Activity", "Run"); type("Minutes", "30");
    await twice("Add");
    expect(rows("exercise")).toHaveLength(1);
  });
  it("doesn't copy a meal again when the second click comes just after the first has finished", async () => {
    put("food_entries", { date: "2026-12-29", meal: "breakfast", item: "Toast", kcal: 200 });
    await open("today", { at: "2026-12-29" });
    fireEvent.click(button("Copy to today"));
    await screen.findByText("Breakfast copied to today.");
    fireEvent.click(button("Copy to today"));
    await act(async () => { await wait(); });
    expect(eaten().filter((e) => e.date === today)).toHaveLength(1);
  });
  it.each([
    ["a new food", async () => { fireEvent.click(await screen.findByRole("button", { name: "New food" })); type("What was it?", "Crisps"); type("Calories", "210"); fireEvent.click(button("Log it")); }, "What was it?", "food_entries"],
    ["exercise", async () => { fireEvent.click(await screen.findByRole("button", { name: "Add exercise" })); type("Activity", "Run"); type("Minutes", "30"); fireEvent.click(button("Add")); }, "Activity", "exercise"],
    ["a weigh-in", async () => { fireEvent.click(await screen.findByRole("button", { name: "Log weight" })); type("Weight", "66"); fireEvent.click(button("Save")); }, "Weight", "body_stats"],
  ] as const)("closes the form of %s once Try again has worked", async (_what, fill, field, collection) => {
    offline();
    await open();
    await fill();
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await waitFor(() => expect(rows(collection)).toHaveLength(1));
    await waitFor(() => expect(screen.queryAllByLabelText(field).filter((e) => e.tagName === "INPUT")).toEqual([]));
  });
  it("saves one copy when the form's own button is pressed after a save that did arrive", async () => {
    await open();
    lost();
    fireEvent.click(await screen.findByRole("button", { name: "Add exercise" }));
    type("Activity", "Run"); type("Minutes", "30");
    fireEvent.click(button("Add"));
    await screen.findByText("Run didn't save.");
    fireEvent.click(button("Add"));
    await waitFor(() => expect(screen.queryByLabelText("Activity")).toBeNull());
    expect(rows("exercise")).toHaveLength(1);
  });
  it("says when only part was saved, and finishes the rest on another try", async () => {
    await open();
    await enter("Stew");
    type("Calories", "600");
    fireEvent.click(screen.getByLabelText("Keep as a usual food"));
    const works = post.getMockImplementation()!;
    post.mockImplementationOnce(works).mockRejectedValueOnce(Object.assign(new Error(), { status: 503 }));
    fireEvent.click(button("Log it"));
    await screen.findByText("Only part of Stew was saved.");
    fireEvent.click(button("Try again"));
    await screen.findByText(/kept as a usual food/);
    expect([eaten().length, rows("saved_foods").length]).toEqual([1, 1]);
    fireEvent.click(button("Undo"));
    await screen.findByText("Undone.");
    expect([eaten().length, rows("saved_foods").length]).toEqual([0, 0]);
  });
  it("can log the same food again a moment later", async () => {
    put("saved_foods", { name: "Coffee", kcal: 5 });
    await open();
    fireEvent.click(await screen.findByRole("button", { name: /Coffee/ }));
    await screen.findByText(/Coffee logged/);
    await waitFor(() => expect(screen.getAllByRole("button", { name: /Coffee/ })[0]).not.toHaveAttribute("aria-disabled"));
    fireEvent.click(screen.getAllByRole("button", { name: /Coffee/ })[0]);
    await waitFor(() => expect(eaten()).toHaveLength(2));
  });
  it("copies two meals clicked one right after the other", async () => {
    put("food_entries", { date: "2026-12-29", meal: "breakfast", item: "Toast", kcal: 200 }, { date: "2026-12-29", meal: "lunch", item: "Soup", kcal: 300 });
    await open("today", { at: "2026-12-29" });
    for (const copy of screen.getAllByRole("button", { name: "Copy to today" })) fireEvent.click(copy);
    await waitFor(() => expect(eaten().filter((e) => e.date === today)).toHaveLength(2));
  });
  it("takes back the logged food and the usual food together", async () => {
    await open();
    await enter("Stew");
    type("Calories", "600");
    fireEvent.click(screen.getByLabelText("Keep as a usual food"));
    fireEvent.click(button("Log it"));
    await screen.findByText(/Stew logged and kept as a usual food/);
    expect([eaten().length, rows("saved_foods").length]).toEqual([1, 1]);
    fireEvent.click(button("Undo"));
    await screen.findByText("Undone.");
    expect([eaten().length, rows("saved_foods").length]).toEqual([0, 0]);
  });
});

describe("filling in an earlier day", () => {
  it("keeps the meal while several foods are added", async () => {
    put("saved_foods", { name: "Toast", kcal: 200 }, { name: "Coffee", kcal: 5 });
    await open("today", { at: "2026-12-29" });
    for (const name of [/^Toast/, /^Coffee/]) { fireEvent.click(button(name)); await screen.findByText(name.source.includes("Toast") ? /Toast logged/ : /Coffee logged/); }
    expect(eaten().map((e) => e.meal)).toEqual(["breakfast", "breakfast"]);
    // Nobody said when, so it isn't made up.
    expect(eaten().every((e) => !e.meal_time)).toBe(true);
  });
  it("opens the typed day only when it is finished", async () => {
    await open();
    const day = await screen.findByLabelText("Go to a day"), calls = () => view.mock.calls.map((c) => c[4]).filter(Boolean);
    fireEvent.keyDown(day, { key: "1" }); fireEvent.change(day, { target: { value: "2026-12-01" } });
    fireEvent.keyDown(day, { key: "5" }); fireEvent.change(day, { target: { value: "2026-12-15" } });
    expect(calls()).toEqual([]);
    fireEvent.keyDown(day, { key: "Enter" });
    await screen.findByRole("heading", { name: "Tuesday, December 15" });
    expect(calls()).toEqual(["2026-12-15"]);
    // Picking in the calendar has no typing before it, so it opens at once.
    fireEvent.change(screen.getByLabelText("Go to a day"), { target: { value: "2026-12-20" } });
    await screen.findByRole("heading", { name: "Sunday, December 20" });
  });
  it("goes back one day for each click, however quick", async () => {
    await open();
    const back = await screen.findByRole("button", { name: "Previous day" });
    act(() => { back.click(); }); act(() => { back.click(); }); act(() => { back.click(); });
    await screen.findByRole("heading", { name: "Sunday, December 27" });
  });
  it("leaves a message behind on the day it belongs to", async () => {
    put("saved_foods", { name: "Toast", kcal: 200 });
    await open();
    fireEvent.click(await screen.findByRole("button", { name: /^Toast/ }));
    await screen.findByText(/Toast logged/);
    fireEvent.click(button("Previous day"));
    await screen.findByRole("button", { name: "Back to today" });
    expect(screen.queryByText(/Toast logged/)).toBeNull();
  });
});

describe("editing a food", () => {
  const rice = { date: "2026-12-30", meal: "lunch", item: "Rice", grams: 150, kcal: 195, protein_g: 3.6 };
  const edit = async (data: RecordData = rice) => { put("food_entries", data); await open(); fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^${String(data.item)}`) })); };
  it("keeps the values when the amount is cleared one character at a time", async () => {
    await edit();
    for (const value of ["15", "1", ""]) type("Amount", value);
    fireEvent.click(button("Save"));
    await screen.findByText("Rice updated.");
    expect(eaten()).toEqual([{ ...rice, grams: null }]);
  });
  it("changes every value with the portion buttons, typed ones too", async () => {
    await edit({ ...rice, item: "Stew", grams: 300, kcal: 600, protein_g: 20 });
    type("Calories", "480");
    fireEvent.click(button("2 times this amount"));
    expect([screen.getByLabelText("Amount"), screen.getByLabelText("Calories"), screen.getByLabelText("Protein")].map((e) => (e as HTMLInputElement).value)).toEqual(["600", "960", "40"]);
  });
  it("won't move a food to a day that hasn't come", async () => {
    await edit();
    type("Date", "2027-12-30");
    fireEvent.click(button("Save"));
    expect(screen.getByLabelText("Date")).toHaveAccessibleDescription("Pick today or an earlier day.");
    expect(patch).not.toHaveBeenCalled();
  });
  it("won't move a weigh-in there either", async () => {
    put("body_stats", { date: "2026-12-20", weight_kg: 66 });
    await open("measurements");
    fireEvent.click(await screen.findByRole("button", { name: "See readings (1)" }));
    fireEvent.click(screen.getByRole("button", { name: /66 kg/ }));
    const dates = screen.getAllByLabelText("Date");
    fireEvent.change(dates.at(-1)!, { target: { value: "2027-12-20" } });
    fireEvent.submit(dates.at(-1)!);
    expect(dates.at(-1)!).toHaveAccessibleDescription("Pick today or an earlier day.");
    expect(patch).not.toHaveBeenCalled();
  });
  it("drops the ≈ once the real calories are typed", async () => {
    await edit({ ...rice, item: "Stew", kcal: 600, source: "manual", confidence: "low" });
    expect(button(/^Stew/)).toHaveTextContent("≈ 600 kcal");
    type("Calories", "480");
    fireEvent.click(button("Save"));
    await screen.findByText("Stew updated.");
    await waitFor(() => expect(button(/^Stew/)).toHaveTextContent(/[^≈] ?480 kcal/));
    expect(button(/^Stew/)).not.toHaveTextContent("≈");
  });
  it("puts the focus back on the food after saving and cancelling", async () => {
    await edit();
    fireEvent.click(button("Cancel"));
    await waitFor(() => expect(button(/^Rice/)).toHaveFocus());
    fireEvent.click(button(/^Rice/));
    type("Amount", "100");
    fireEvent.click(button("Save"));
    await screen.findByText("Rice updated.");
    await waitFor(() => expect(button(/^Rice/)).toHaveFocus());
  });
  it("puts the focus on Undo after deleting, and keeps it there after Undo", async () => {
    put("food_entries", rice);
    await open();
    // On the page before anything has happened, or screen readers miss the first message.
    expect(await screen.findAllByRole("status")).not.toEqual([]);
    fireEvent.click(await screen.findByRole("button", { name: "Remove Rice" }));
    await waitFor(() => expect(button("Undo")).toHaveFocus());
    fireEvent.click(button("Undo"));
    // There is no further Undo, so the second half of a double click can't delete it again.
    const back = (await screen.findByText("Put back.")).closest("[role=status]");
    await waitFor(() => expect(back).toHaveFocus());
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });
  it("counts a typed amount as the amount the portion buttons change", async () => {
    await edit();
    type("Amount", "200");
    fireEvent.click(button("½ times this amount"));
    expect([input("Amount").value, input("Calories").value]).toEqual(["100", "130"]);
    fireEvent.click(button("2 times this amount"));
    expect([input("Amount").value, input("Calories").value]).toEqual(["400", "520"]);
    type("Amount", "");
    expect(input("Calories").value).toBe("520");
  });
  it("doesn't rescale from the first digit of an amount that wasn't known", async () => {
    await edit({ ...rice, item: "Stew", grams: null, kcal: 600 });
    for (const value of ["3", "30", "300"]) type("Amount", value);
    expect(input("Calories").value).toBe("600");
    fireEvent.click(button("2 times this amount"));
    expect([input("Amount").value, input("Calories").value]).toEqual(["600", "1200"]);
  });
});

describe("saved meals and weigh-ins", () => {
  it("shows every saved meal where it can be logged with one click", async () => {
    const names = ["Bento", "Curry night", "Office lunch", "Pasta night", "Usual breakfast", "Weekend brunch"];
    put("saved_meals", ...names.flatMap((name) => [{ name, item: "A", kcal: 100 }, { name, item: "B", kcal: 100 }]));
    expect(groupMeals(rows("saved_meals"))).toHaveLength(6);
    await open();
    for (const name of names) expect(await screen.findByRole("button", { name: new RegExp(name) })).toBeVisible();
  });
  it("doesn't turn an old profile weight into today's weigh-in", async () => {
    profile = { sex: "female", age: 34, height_cm: 166, weight_kg: 68, activity: "light", goal: "maintain" };
    await open("goals");
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    type("Age", "35");
    fireEvent.click(within(screen.getByRole("region", { name: "About you" })).getByRole("button", { name: "Save" }));
    await screen.findByText("Saved.");
    expect(profile).toMatchObject({ age: 35 });
    expect(rows("body_stats")).toEqual([]);
  });
  it("starts the next weigh-in on today again, also after midnight", async () => {
    await open("measurements");
    fireEvent.click(await screen.findByRole("button", { name: "Add a reading" }));
    type("Date", "2026-12-20");
    const weight = within(screen.getByRole("region", { name: "Weight" }));
    fireEvent.change(weight.getByRole("textbox", { name: "Weight" }), { target: { value: "66" } });
    fireEvent.click(weight.getByRole("button", { name: "Save" }));
    await screen.findByText(/66 kg saved for Dec 20/);
    fireEvent.click(await screen.findByRole("button", { name: "Add a reading" }));
    expect(screen.getByLabelText("Date")).toHaveValue("2026-12-30");
    today = "2026-12-31";
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await waitFor(() => expect(screen.getByLabelText("Date")).toHaveValue("2026-12-31"));
  });
});

describe("a save that fails", () => {
  it("is reported on another day and another tab, with its food and day, until it is tried again", async () => {
    slow = 30;
    await open();
    offline();
    post.mockImplementationOnce(async () => { await wait(); throw down(); });
    post.mockReset().mockImplementationOnce(async () => { await sleep(30); throw down(); }).mockImplementation(async (_id, collection, items) => { put(collection, ...items); return { records: rows(collection).slice(-items.length) } as never; });
    fireEvent.change(await screen.findByRole("combobox"), { target: { value: "2 eggs" } });
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });
    fireEvent.click(button("Previous day"));
    await screen.findByText("Wed, Dec 30: Boiled egg didn't save.");
    fireEvent.click(button("Foods"));
    await screen.findByRole("heading", { name: /Usual foods/ });
    expect(screen.getByText("Wed, Dec 30: Boiled egg didn't save.")).toBeVisible();
    fireEvent.click(button("Try again"));
    await screen.findByText(/^Wed, Dec 30: Boiled egg logged/);
    expect(eaten()).toEqual([expect.objectContaining({ item: "Boiled egg", grams: 100, date: today })]);
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });
  it("stays while other things are saved, and until it is dismissed", async () => {
    await open();
    offline();
    await enter("2 eggs");
    await screen.findByText("Boiled egg didn't save.");
    await enter("banana");
    await screen.findByText(/Banana logged/);
    expect(screen.getByText("Boiled egg didn't save.")).toBeVisible();
    fireEvent.click(failing().getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText("Boiled egg didn't save.")).toBeNull();
    // It was given up on, so typing it again is a new one.
    await enter("2 eggs");
    expect(eaten().map((e) => e.item)).toEqual(["Banana", "Boiled egg"]);
  });
  it("says that a food wasn't removed", async () => {
    put("food_entries", { date: today, meal: "lunch", item: "Rice", kcal: 195 });
    await open();
    del.mockRejectedValueOnce(down());
    fireEvent.click(await screen.findByRole("button", { name: "Remove Rice" }));
    await screen.findByText("Rice wasn't removed.");
    fireEvent.click(button("Try again"));
    await screen.findByText("Rice removed.");
    expect(eaten()).toEqual([]);
  });
  it("keeps the page when the list of extensions can't be read again", async () => {
    put("saved_foods", { name: "Toast", kcal: 200 });
    await open();
    fireEvent.click(await screen.findByRole("button", { name: "Add exercise" }));
    type("Activity", "Run");
    list.mockRejectedValueOnce(down());
    fireEvent.click(button(/^Toast/));
    await screen.findByText(/Toast logged/);
    await settle();
    expect(input("Activity")).toHaveValue("Run");
  });
  it("offers no second try for a value that can't be stored", async () => {
    await open();
    post.mockRejectedValueOnce(Object.assign(new Error(), { status: 400 }));
    await enter("2 eggs");
    expect(await screen.findByText("Boiled egg didn't save. One of the values is outside what can be stored.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });
});

describe("one form, one record", () => {
  const half = async () => {
    await newFood("Stew", "600");
    fireEvent.click(screen.getByLabelText("Keep as a usual food"));
    post.mockImplementationOnce(post.getMockImplementation()!).mockRejectedValueOnce(down());
    fireEvent.click(button("Log it"));
    await screen.findByText("Only part of Stew was saved.");
  };
  it.each([
    ["the tick is taken out", () => { fireEvent.click(screen.getByLabelText("Keep as a usual food")); }, 600, 0],
    ["the calories are corrected", () => type("Calories", "650"), 650, 1],
    ["water is added in between", async () => { fireEvent.click(button("+250 ml")); await screen.findByText("250 ml added."); }, 600, 1],
  ] as const)("finishes a half-saved food when %s", async (_what, change, kcal, usual) => {
    await open();
    await half();
    await change();
    fireEvent.click(button("Log it"));
    await waitFor(() => expect(screen.queryByLabelText("What was it?")).toBeNull());
    expect(eaten().map((e) => [e.item, e.kcal])).toEqual([["Stew", kcal]]);
    expect(rows("saved_foods").map((r) => r.data.kcal)).toEqual(usual ? [kcal] : []);
  });
  it("saves what was corrected after a try that never arrived", async () => {
    await open();
    offline();
    await newFood("Stew", "600");
    fireEvent.click(button("Log it"));
    await screen.findByText("Stew didn't save.");
    type("Calories", "650");
    fireEvent.click(button("Log it"));
    await screen.findByText(/Stew logged, 650 kcal/);
    expect(eaten()).toEqual([expect.objectContaining({ item: "Stew", kcal: 650 })]);
    fireEvent.click(button("Undo"));
    await screen.findByText("Undone.");
    expect(eaten()).toEqual([]);
  });
  it("adds nothing, and says so, when the first try had arrived with other values", async () => {
    await open();
    lost();
    await newFood("Stew", "600");
    fireEvent.click(button("Log it"));
    await screen.findByText("Stew didn't save.");
    type("Calories", "650");
    fireEvent.click(button("Log it"));
    await screen.findByText(/^Stew had been saved by the first try after all/);
    expect(eaten()).toEqual([expect.objectContaining({ item: "Stew", kcal: 600 })]);
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });
  it("tries again with what the form shows now", async () => {
    await open();
    offline();
    fireEvent.click(await screen.findByRole("button", { name: "Add exercise" }));
    type("Activity", "Run"); type("Minutes", "30");
    fireEvent.click(button("Add"));
    await screen.findByText("Run didn't save.");
    type("Minutes", "45");
    fireEvent.click(button("Try again"));
    await screen.findByText("Run added.");
    expect(rows("exercise").map((r) => r.data.minutes)).toEqual([45]);
  });
  it("forgets a failed try when its form is cancelled", async () => {
    await open();
    offline();
    await newFood("Stew", "600");
    fireEvent.click(button("Log it"));
    await screen.findByText("Stew didn't save.");
    fireEvent.click(button("Cancel"));
    expect(screen.queryByText("Stew didn't save.")).toBeNull();
  });
  it("closes only the form that was saved", async () => {
    put("food_entries", { date: today, meal: "lunch", item: "Rice", kcal: 195 }, { date: today, meal: "lunch", item: "Soup", kcal: 90 });
    slow = 30;
    await open();
    fireEvent.click(await screen.findByRole("button", { name: /^Rice/ }));
    type("Calories", "200");
    fireEvent.click(button("Save"));
    fireEvent.click(button(/^Soup/));
    type("Calories", "333");
    await screen.findByText("Rice updated.");
    await settle();
    expect(input("Calories")).toHaveValue("333");
    // The same row, changed again while it was being saved, stays open too.
    type("Calories", "340");
    fireEvent.click(button("Save"));
    type("Food", "Miso soup");
    await screen.findByText("Soup updated.");
    await settle();
    expect(input("Food")).toHaveValue("Miso soup");
    fireEvent.click(button("Save"));
    await waitFor(() => expect(eaten().map((e) => [e.item, e.kcal])).toEqual([["Rice", 200], ["Miso soup", 340]]));
  });
  it("keeps the next new food open when the one before it is saved", async () => {
    slow = 30;
    await open();
    await newFood("Stew", "600");
    fireEvent.click(button("Log it"));
    fireEvent.click(button("Cancel"));
    await newFood("Moussaka", "450");
    await screen.findByText(/Stew logged/);
    await settle();
    expect(input("What was it?")).toHaveValue("Moussaka");
    fireEvent.click(button("Log it"));
    await screen.findByText(/Moussaka logged/);
    expect(eaten()).toHaveLength(2);
  });
  it("keeps one food's editor open when another food is removed", async () => {
    put("food_entries", { date: today, meal: "lunch", item: "Rice", kcal: 195 }, { date: today, meal: "lunch", item: "Soup", kcal: 90 });
    await open();
    fireEvent.click(await screen.findByRole("button", { name: /^Rice/ }));
    type("Calories", "333");
    fireEvent.click(button("Remove Soup"));
    await screen.findByText("Soup removed.");
    await settle();
    expect(input("Calories")).toHaveValue("333");
  });
  it("stores the weigh-in when the profile is saved again after only part of it was", async () => {
    profile = { sex: "female", age: 34, height_cm: 166, weight_kg: 68, activity: "light", goal: "maintain" };
    await open("goals");
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    const about = within(screen.getByRole("region", { name: "About you" })), save = () => fireEvent.click(about.getByRole("button", { name: "Save" }));
    fireEvent.change(about.getByLabelText("Weight"), { target: { value: "66" } });
    offline();
    save();
    await screen.findByText("Only part of Your details was saved.");
    await settle();
    save();
    await screen.findByText(/66 kg is also logged as today's weight/);
    expect(rows("body_stats").map((r) => r.data)).toEqual([{ date: today, weight_kg: 66 }]);
  });
  it("doesn't log the weight a profile form was opened with", async () => {
    profile = { sex: "female", age: 34, height_cm: 166, weight_kg: 68, activity: "light", goal: "maintain" };
    put("body_stats", { date: "2026-12-20", weight_kg: 68 });
    await open("goals");
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    type("Age", "35");
    // Logged somewhere else while this form is open.
    put("body_stats", { date: today, weight_kg: 66 });
    await act(async () => { window.dispatchEvent(new Event("focus")); await sleep(20); });
    fireEvent.click(within(screen.getByRole("region", { name: "About you" })).getByRole("button", { name: "Save" }));
    await screen.findByText("Saved.");
    expect(rows("body_stats").map((r) => r.data.weight_kg)).toEqual([68, 66]);
  });
  it("finishes a rename that was only partly saved", async () => {
    put("saved_meals", { name: "Breakfast set", item: "Toast", kcal: 100 }, { name: "Breakfast set", item: "Jam", kcal: 50 });
    await open("foods");
    fireEvent.click(await screen.findByRole("button", { name: /^Breakfast set/ }));
    fireEvent.click(button("Rename"));
    type("Name", "Morning");
    patch.mockImplementationOnce(patch.getMockImplementation()!).mockRejectedValueOnce(down());
    fireEvent.click(button("Rename"));
    await screen.findByText("Only part of the change to “Breakfast set” was saved.");
    await settle();
    fireEvent.click(button("Rename"));
    await screen.findByText("Renamed to “Morning”.");
    expect(new Set(rows("saved_meals").map((r) => r.data.name))).toEqual(new Set(["Morning"]));
  });
  it("says so when there is already a usual food with that name", async () => {
    put("saved_foods", { name: "Stew", kcal: 500 });
    await open();
    await newFood("Stew", "600");
    fireEvent.click(screen.getByLabelText("Keep as a usual food"));
    fireEvent.click(button("Log it"));
    await screen.findByText(/You already have a usual food with this name, which keeps its values/);
    expect(rows("saved_foods").map((r) => r.data.kcal)).toEqual([500]);
  });
});

describe("keys and clicks that mean nothing", () => {
  const rice = { date: "2026-12-30", meal: "lunch", item: "Rice", kcal: 195 };
  it("doesn't take the keyboard from someone who is typing when a delete finishes", async () => {
    put("food_entries", rice);
    slow = 30;
    await open();
    fireEvent.click(await screen.findByRole("button", { name: "Remove Rice" }));
    const box = screen.getByRole("combobox");
    box.focus();
    fireEvent.change(box, { target: { value: "fried" } });
    await screen.findByText("Rice removed.");
    await settle();
    expect(box).toHaveFocus();
    expect(box).toHaveValue("fried");
  });
  it("doesn't take the keyboard to an old message when its day is opened again", async () => {
    put("food_entries", { ...rice, date: "2026-12-29" });
    await open("today", { at: "2026-12-29" });
    fireEvent.click(button("Remove Rice"));
    await screen.findByText("Rice removed.");
    const back = button("Previous day");
    back.focus();
    fireEvent.click(back);
    await screen.findByRole("heading", { name: "Monday, December 28" });
    fireEvent.click(button("Next day"));
    await screen.findByText("Rice removed.");
    expect(button("Undo")).not.toHaveFocus();
  });
  it("takes the second half of a double click for nothing where it would hit another row", async () => {
    put("food_entries", rice, { ...rice, item: "Soup" });
    await open();
    fireEvent.click(await screen.findByRole("button", { name: "Remove Rice" }), { detail: 1 });
    await screen.findByText("Rice removed.");
    fireEvent.click(await screen.findByRole("button", { name: "Remove Soup" }), { detail: 2 });
    await settle();
    expect(eaten().map((e) => e.item)).toEqual(["Soup"]);
  });
  it("ignores a key that is held down", async () => {
    put("food_entries", rice);
    await open();
    const box = await screen.findByRole("combobox");
    // fireEvent answers false when the key's own effect was stopped.
    expect(fireEvent.keyDown(button("Remove Rice"), { key: "Enter", repeat: true })).toBe(false);
    expect(fireEvent.keyDown(button("Remove Rice"), { key: "Enter" })).toBe(true);
    expect(fireEvent.keyDown(box, { key: " ", repeat: true })).toBe(true);
    fireEvent.change(box, { target: { value: "2 eggs" } });
    fireEvent.keyDown(box, { key: "Enter", repeat: true });
    await settle();
    expect(eaten()).toHaveLength(1);
  });
  it.each([["still composing", { isComposing: true }], ["Safari's Enter after it", { keyCode: 229 }]])("leaves keys that belong to a Japanese or Chinese keyboard alone: %s", async (_what, key) => {
    await open("today", { locale: "ja" });
    const box = await screen.findByRole("combobox");
    fireEvent.change(box, { target: { value: "卵" } });
    fireEvent.keyDown(box, { key: "Enter", ...key });
    await settle();
    expect(eaten()).toEqual([]);
    fireEvent.click(button("新しい食品"));
    const name = screen.getByLabelText("何を食べましたか？");
    fireEvent.keyDown(name, { key: "Escape", ...key });
    expect(name).toBeInTheDocument();
    fireEvent.keyDown(name, { key: "Escape" });
    expect(name).not.toBeInTheDocument();
  });
  it("doesn't put the keyboard on an answer that logs", async () => {
    put("saved_foods", { name: "Lasagne home", kcal: 800 });
    await open();
    await enter("3 lasagne home");
    const ask = screen.getByRole("group", { name: "How much Lasagne home?" });
    expect(ask).toHaveFocus();
    expect(within(ask).getAllByRole("button")).not.toEqual([]);
  });
  it("keeps the arrow keys on the food they went to when the list changes", async () => {
    await open();
    await enter("dumplings");
    fireEvent.click(screen.getByRole("option", { name: /Dumplings, steamed/ }));
    loading = 40;
    const box = screen.getByRole("combobox");
    fireEvent.change(box, { target: { value: "dumplings" } });
    fireEvent.keyDown(box, { key: "ArrowDown" });
    const chosen = () => screen.getAllByRole("option").find((o) => o.getAttribute("aria-selected") === "true")?.textContent;
    expect(chosen()).toMatch(/^Dumplings, pan-fried/);
    await settle(120);
    expect(chosen()).toMatch(/^Dumplings, pan-fried/);
  });
});

describe("while another day is opening", () => {
  it("logs to the day that was asked for, and says so there", async () => {
    put("saved_foods", { name: "Toast", kcal: 200 });
    await open();
    await screen.findByRole("button", { name: /^Toast/ });
    loading = 40;
    fireEvent.click(button("Previous day"));
    expect(screen.getByRole("heading", { name: "Tuesday, December 29" })).toBeVisible();
    fireEvent.click(button(/^Toast/));
    await screen.findByText(/^Toast logged/);
    await screen.findByRole("button", { name: "Remove Toast" });
    expect(eaten().map((e) => e.date)).toEqual(["2026-12-29"]);
  });
  it("logs to a typed date when a food is clicked straight after it", async () => {
    put("saved_foods", { name: "Toast", kcal: 200 });
    await open();
    const toast = await screen.findByRole("button", { name: /^Toast/ }), day = screen.getByLabelText("Go to a day");
    day.focus();
    fireEvent.keyDown(day, { key: "1" }); fireEvent.change(day, { target: { value: "2026-12-15" } });
    const before = view.mock.calls.length;
    fireEvent.pointerDown(toast); fireEvent.blur(day);
    await settle();
    // The page is still the one that is being clicked.
    expect(view.mock.calls.length).toBe(before);
    expect(toast).toBeInTheDocument();
    fireEvent.pointerUp(toast); fireEvent.click(toast);
    await screen.findByRole("heading", { name: "Tuesday, December 15" });
    await screen.findByText(/^Toast logged/);
    expect(eaten().map((e) => e.date)).toEqual(["2026-12-15"]);
    expect(view.mock.lastCall?.[4]).toBe("2026-12-15");
  });
  it("counts an arrow pressed straight after a typed date from that date", async () => {
    await open();
    const day = await screen.findByLabelText("Go to a day"), back = button("Previous day");
    fireEvent.keyDown(day, { key: "1" }); fireEvent.change(day, { target: { value: "2026-12-15" } });
    fireEvent.pointerDown(back); fireEvent.blur(day); fireEvent.pointerUp(back); fireEvent.click(back);
    await settle(150);
    expect(screen.getByRole("heading", { name: "Monday, December 14" })).toBeVisible();
    expect(view.mock.lastCall?.[4]).toBe("2026-12-14");
  });
  it("keeps the day of a form that is open at midnight, and moves on otherwise", async () => {
    await open();
    await newFood("Stew", "600");
    vi.setSystemTime(new Date(2026, 11, 31, 0, 1)); today = "2026-12-31";
    fireEvent(window, new Event("focus"));
    await screen.findByRole("button", { name: "Back to today" });
    expect(input("What was it?")).toHaveValue("Stew");
    fireEvent.click(button("Log it"));
    await screen.findByText(/Stew logged/);
    expect(eaten()).toEqual([expect.objectContaining({ date: "2026-12-30", meal: "lunch" })]);
    fireEvent.click(button("Back to today"));
    await screen.findByRole("heading", { name: "Today, Thursday, December 31" });
    vi.setSystemTime(new Date(2027, 0, 1, 0, 1)); today = "2027-01-01";
    fireEvent(window, new Event("focus"));
    await screen.findByRole("heading", { name: "Today, Friday, January 1" });
  });
});

describe("the time of day", () => {
  const time = (hour: number, minute: number) => { vi.setSystemTime(new Date(2026, 11, 30, hour, minute)); fireEvent(window, new Event("focus")); return settle(); };
  it("files food by the clock, without asking for a meal", async () => {
    put("saved_foods", { name: "Toast", kcal: 200 });
    await open();
    await screen.findByRole("combobox");
    expect(screen.queryByRole("group", { name: "Meal" })).toBeNull();
    await time(18, 5);
    fireEvent.click(button(/^Toast/));
    await screen.findByText(/Toast logged/);
    expect(eaten()).toEqual([expect.objectContaining({ item: "Toast", meal: "dinner", meal_time: "18:05", date: today })]);
  });
  it("shows the day as it was eaten, and keeps older entries under their meal", async () => {
    put("food_entries", { date: today, meal: "dinner", meal_time: "19:10", item: "Curry", kcal: 700 }, { date: today, meal: "dinner", meal_time: "19:40", item: "Lassi", kcal: 150 },
      { date: today, meal: "lunch", item: "Rice", kcal: 195 }, { date: today, meal: "breakfast", meal_time: "07:30", item: "Toast", kcal: 200 });
    await open();
    const meals = within(await screen.findByRole("region", { name: "Meals today" }));
    expect(meals.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["07:30", "Lunch", "19:10"]);
    expect(within(meals.getByRole("region", { name: "19:10" })).getAllByRole("listitem")).toHaveLength(2);
  });
  it("corrects the part of the day along with the time", async () => {
    put("food_entries", { date: today, meal: "lunch", meal_time: "12:30", item: "Rice", kcal: 195 });
    await open();
    fireEvent.click(await screen.findByRole("button", { name: /^Rice/ }));
    type("Time optional", "19:15");
    fireEvent.click(button("Save"));
    await screen.findByText("Rice updated.");
    expect(patch).toHaveBeenCalledWith(nutritionExtension.id, "food_entries", expect.any(String), expect.objectContaining({ meal_time: "19:15", meal: "dinner" }));
  });
});

describe("dates and amounts in the forms", () => {
  it("refuses a year typed with two digits", async () => {
    put("food_entries", { date: today, meal: "lunch", item: "Rice", kcal: 195 });
    await open();
    fireEvent.click(await screen.findByRole("button", { name: /^Rice/ }));
    type("Date", "0026-12-29");
    fireEvent.click(button("Save"));
    expect(input("Date")).toHaveAccessibleDescription("Use a year from 2000 on.");
    expect(patch).not.toHaveBeenCalled();
  });
  it.each([
    [[["Calories", "250"], 2, ["Amount", "200"]], ["200", "250", "10"]],
    [[["Amount", "100"], ["Calories", "180"], 2, ["Amount", "100"]], ["100", "180", "5"]],
    [[2, ["Calories", "700"], ["Amount", "200"]], ["200", "700", "10"]],
  ] as [(number | [string, string])[], string[]][])("scales typed values again after a portion button: %j", async (steps, shown) => {
    put("food_entries", { date: today, meal: "lunch", item: "Stew", grams: 200, kcal: 300, protein_g: 10 });
    await open();
    fireEvent.click(await screen.findByRole("button", { name: /^Stew/ }));
    for (const step of steps) if (typeof step === "number") fireEvent.click(button(`${step} times this amount`)); else type(...step);
    expect(["Amount", "Calories", "Protein"].map((l) => input(l).value)).toEqual(shown);
  });
});

describe("where the keyboard goes", () => {
  it("follows a food that moved to another time", async () => {
    put("food_entries", { date: today, meal: "lunch", item: "Rice", kcal: 195 });
    await open();
    fireEvent.click(await screen.findByRole("button", { name: /^Rice/ }));
    type("Time optional", "19:00");
    fireEvent.click(button("Save"));
    await screen.findByText("Rice updated.");
    await settle();
    expect(button("Undo")).toHaveFocus();
  });
  it("goes back to what opened a form on the Foods page", async () => {
    put("saved_meals", { name: "Breakfast set", item: "Toast", kcal: 100 });
    await open("foods");
    const back = async (name: string, close: () => void) => { fireEvent.click(await screen.findByRole("button", { name })); close(); await waitFor(() => expect(button(name)).toHaveFocus()); };
    await back("New meal", () => fireEvent.click(button("Cancel")));
    await back("New usual food", () => fireEvent.click(button("Cancel")));
    fireEvent.click(button(/^Breakfast set/));
    await back("Add a food", () => fireEvent.keyDown(input("Which food?"), { key: "Escape" }));
    await back("Rename", () => fireEvent.click(button("Cancel")));
    fireEvent.click(button("Rename"));
    type("Name", "Morning");
    fireEvent.click(button("Rename"));
    await screen.findByText("Renamed to “Morning”.");
    await settle();
    expect(button("Undo")).toHaveFocus();
  });
});

describe("a second try after something else changed", () => {
  const again = () => fireEvent.click(failing().getByRole("button", { name: "Try again" }));
  const rice = () => put("food_entries", { date: today, meal: "lunch", item: "Rice", kcal: 195, protein_g: 4 });
  const correct = async (label: string, value: string) => { fireEvent.click(await screen.findByRole("button", { name: /^Rice/ })); type(label, value); fireEvent.click(button("Save")); };
  it("adds a food once when its form was cancelled while it was being saved", async () => {
    slow = 20;
    await open();
    await newFood("Stew", "600");
    fireEvent.click(screen.getByLabelText("Keep as a usual food"));
    post.mockImplementationOnce(post.getMockImplementation()!).mockRejectedValueOnce(down());
    fireEvent.click(button("Log it"));
    fireEvent.click(button("Cancel"));
    await screen.findByText("Only part of Stew was saved.");
    again();
    await screen.findByText(/kept as a usual food/);
    expect([eaten().length, rows("saved_foods").length]).toEqual([1, 1]);
  });
  it("adds a food once when its message was dismissed during another try", async () => {
    put("saved_foods", { name: "Coffee", kcal: 5 });
    await open();
    lost();
    fireEvent.click(await screen.findByRole("button", { name: /^Coffee/ }));
    await screen.findByText("Coffee didn't save.");
    post.mockImplementationOnce(async () => { await sleep(30); throw down(); });
    again();
    fireEvent.click(failing().getByRole("button", { name: "Dismiss" }));
    await settle();
    again();
    await settle();
    expect(eaten()).toHaveLength(1);
  });
  it("doesn't put older values back over newer ones", async () => {
    rice();
    await open();
    patch.mockRejectedValueOnce(down());
    await correct("Calories", "250");
    await screen.findByText("The change to Rice didn't save.");
    fireEvent.click(button(/^Rice/));
    await correct("Calories", "300");
    await screen.findByText("Rice updated.");
    expect(screen.queryByText("The change to Rice didn't save.")).toBeNull();
    expect(eaten()[0].kcal).toBe(300);
  });
  it("still saves the part of an older change that nothing replaced", async () => {
    rice();
    await open();
    patch.mockRejectedValueOnce(down());
    fireEvent.click(await screen.findByRole("button", { name: /^Rice/ }));
    type("Calories", "250"); type("Protein", "9");
    fireEvent.click(button("Save"));
    await screen.findByText("The change to Rice didn't save.");
    fireEvent.click(button(/^Rice/));
    await correct("Calories", "300");
    await screen.findByText("Rice updated.");
    again();
    await waitFor(() => expect(eaten()[0]).toMatchObject({ kcal: 300, protein_g: 9 }));
  });
  it("sends only what was changed in the form, not a value that has changed elsewhere", async () => {
    rice();
    await open();
    fireEvent.click(await screen.findByRole("button", { name: /^Rice/ }));
    rows("food_entries")[0].data = { ...rows("food_entries")[0].data, kcal: 260 };
    fireEvent(window, new Event("focus"));
    await settle();
    type("Food", "Brown rice");
    fireEvent.click(button("Save"));
    await screen.findByText("Rice updated.");
    expect(eaten()[0]).toMatchObject({ item: "Brown rice", kcal: 260 });
  });
  const details = { sex: "female", age: 34, height_cm: 166, weight_kg: 68, activity: "light", goal: "lose", goal_weight_kg: 55 };
  const edit = async () => { fireEvent.click(await screen.findByRole("button", { name: "Edit" })); return within(screen.getByRole("region", { name: "About you" })); };
  it("leaves a goal that was changed elsewhere while the profile was open", async () => {
    profile = details;
    await open("goals");
    const about = await edit();
    profile = { ...details, goal: "maintain", goal_weight_kg: null };
    fireEvent(window, new Event("focus"));
    await settle();
    type("Age", "36");
    fireEvent.click(about.getByRole("button", { name: "Save" }));
    await screen.findByText("Saved.");
    expect(single.mock.calls.map((c) => c[2])).toEqual([{ age: 36 }]);
    expect(profile).toEqual({ ...details, age: 36, goal: "maintain", goal_weight_kg: null });
  });
  it("sends nothing when the profile is saved as it was opened", async () => {
    profile = details;
    put("body_stats", { date: "2026-12-20", weight_kg: 66 });
    await open("goals");
    fireEvent.click((await edit()).getByRole("button", { name: "Save" }));
    await screen.findByRole("button", { name: "Edit" });
    expect(single).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });
  it("doesn't put an older profile value back over a newer one", async () => {
    profile = details;
    await open("goals");
    let about = await edit();
    type("Age", "35"); type("Height", "167");
    single.mockRejectedValueOnce(down());
    fireEvent.click(about.getByRole("button", { name: "Save" }));
    await screen.findByText("Your details didn't save.");
    fireEvent.click(button("Foods"));
    await screen.findByText("Your details didn't save.");
    fireEvent.click(button("Goals"));
    about = await edit();
    type("Age", "40");
    fireEvent.click(about.getByRole("button", { name: "Save" }));
    await screen.findByText("Saved.");
    again();
    await waitFor(() => expect(profile).toEqual({ ...details, age: 40, height_cm: 167 }));
    expect(screen.queryByText("Your details didn't save.")).toBeNull();
  });
  it("leaves a target and a sharing choice that were changed elsewhere while a measurement was open", async () => {
    const own = { key: "hr", name: "Heart rate", unit: "bpm", low: null, high: 70, share: false };
    put("measures", own);
    await open("measurements");
    fireEvent.click(await screen.findByRole("button", { name: "Edit Heart rate" }));
    rows("measures")[0].data = { ...own, high: 80, share: true };
    fireEvent(window, new Event("focus"));
    await settle();
    type("Name", "Resting heart rate");
    fireEvent.click(button("Save"));
    await screen.findByText("Saved.");
    expect(rows("measures")[0].data).toEqual({ ...own, name: "Resting heart rate", high: 80, share: true });
  });
  it("sends a value that was typed back after a try whose answer was lost", async () => {
    rice();
    await open();
    patch.mockImplementationOnce(async () => { rows("food_entries")[0].data = { ...rows("food_entries")[0].data, kcal: 250 }; throw down(); });
    await correct("Calories", "250");
    await screen.findByText("The change to Rice didn't save.");
    // The page has read the records again.
    await screen.findByRole("button", { name: /^Rice.*250 kcal/ });
    type("Calories", "195");
    fireEvent.click(button("Save"));
    await screen.findByText("Rice updated.");
    expect(eaten()[0].kcal).toBe(195);
  });
  it("says that a food is gone instead of offering another try", async () => {
    rice();
    await open();
    fireEvent.click(await screen.findByRole("button", { name: /^Rice/ }));
    store.food_entries = [];
    type("Calories", "250");
    fireEvent.click(button("Save"));
    await screen.findByText("Rice had been removed in the meantime, so nothing was changed.");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Remove Rice" })).toBeNull());
  });
  it("forgets a failed change once the food is removed", async () => {
    rice();
    await open();
    patch.mockRejectedValueOnce(down());
    await correct("Calories", "250");
    await screen.findByText("The change to Rice didn't save.");
    fireEvent.click(button("Remove Rice"));
    await screen.findByText("Rice removed.");
    expect(screen.queryByText("The change to Rice didn't save.")).toBeNull();
  });
  it("corrects a food that was changed while it was being saved", async () => {
    slow = 30;
    await open();
    await newFood("Stew", "600");
    fireEvent.click(button("Log it"));
    type("Calories", "650");
    await screen.findByText(/^Stew logged, 600 kcal/);
    // Longer than the second half of a double click.
    await settle(600);
    fireEvent.click(button("Log it"));
    await screen.findByText(/^Stew logged, 650 kcal/);
    expect(eaten().map((e) => e.kcal)).toEqual([650]);
  });
  it("logs a food again when it was removed before its form was finished", async () => {
    await open();
    await newFood("Stew", "600");
    fireEvent.click(screen.getByLabelText("Keep as a usual food"));
    post.mockImplementationOnce(post.getMockImplementation()!).mockRejectedValueOnce(down());
    fireEvent.click(button("Log it"));
    await screen.findByText("Only part of Stew was saved.");
    fireEvent.click(await screen.findByRole("button", { name: "Remove Stew" }));
    await screen.findByText("Stew removed.");
    fireEvent.click(button("Log it"));
    await screen.findByText(/kept as a usual food/);
    expect([eaten().length, rows("saved_foods").length]).toEqual([1, 1]);
  });
  it("names what the first try had stored, and says when the rest was saved now", async () => {
    await open();
    lost();
    await newFood("Stew", "600");
    fireEvent.click(screen.getByLabelText("Keep as a usual food"));
    fireEvent.click(button("Log it"));
    await screen.findByText("Stew didn't save.");
    type("What was it?", "Moussaka");
    fireEvent.click(button("Log it"));
    await screen.findByText("Stew had been saved by the first try after all, with the values from then. The rest was saved now.");
  });
  it("answers an Undo pressed for another day", async () => {
    await open();
    offline();
    await enter("2 eggs");
    await screen.findByText("Boiled egg didn't save.");
    fireEvent.click(button("Previous day"));
    await screen.findByText("Wed, Dec 30: Boiled egg didn't save.");
    again();
    await screen.findByText(/^Wed, Dec 30: Boiled egg logged/);
    fireEvent.click(button("Undo"));
    await screen.findByText("Wed, Dec 30: Undone.");
    expect(eaten()).toEqual([]);
    fireEvent.click(button("Dismiss"));
    expect(screen.queryByText("Wed, Dec 30: Undone.")).toBeNull();
  });
});

describe("weigh-ins on Measurements", () => {
  beforeEach(() => { profile = { sex: "female" }; });
  const weigh = async (kg: string, date: string) => {
    await screen.findByRole("region", { name: "Weight" });
    const add = screen.queryByRole("button", { name: "Add a reading" });
    if (add) fireEvent.click(add);
    type("Weight", kg); type("Date", date);
  };
  const saved = () => rows("body_stats").map((r) => [r.data.date, r.data.weight_kg]);
  it("saves the one that failed and the next one", async () => {
    await open("measurements");
    offline();
    await weigh("66", "2026-12-28");
    fireEvent.click(button("Save"));
    await screen.findByText("The reading of 66 kg didn't save.");
    await weigh("67", "2026-12-30");
    fireEvent.click(button("Try again"));
    await screen.findByText(/^66 kg saved for Dec 28/);
    expect(input("Weight")).toHaveValue("67");
    fireEvent.click(button("Save"));
    await screen.findByText(/^67 kg saved for Dec 30/);
    expect(saved()).toEqual([["2026-12-28", 66], ["2026-12-30", 67]]);
  });
  it("saves the next one after a dismissed one had arrived", async () => {
    await open("measurements");
    lost();
    await weigh("66", "2026-12-29");
    fireEvent.click(button("Save"));
    await screen.findByText("The reading of 66 kg didn't save.");
    fireEvent.click(failing().getByRole("button", { name: "Dismiss" }));
    await weigh("67", "2026-12-30");
    fireEvent.click(button("Save"));
    await screen.findByText(/^67 kg saved for Dec 30/);
    expect(saved()).toEqual([["2026-12-29", 66], ["2026-12-30", 67]]);
  });
  it("tries the failed change again after its row was closed and opened", async () => {
    put("body_stats", { date: "2026-12-20", weight_kg: 66 });
    await open("measurements");
    fireEvent.click(await screen.findByRole("button", { name: "See readings (1)" }));
    const entry = screen.getByRole("button", { name: /^Dec 20/ }), row = entry.closest("li")!;
    fireEvent.click(entry);
    fireEvent.change(within(row).getByLabelText("Weight"), { target: { value: "67" } });
    patch.mockRejectedValueOnce(down());
    fireEvent.click(within(row).getByRole("button", { name: "Save" }));
    await screen.findByText(/^The change to the reading of Dec 20 didn't save/);
    fireEvent.click(entry); fireEvent.click(entry);
    fireEvent.click(button("Try again"));
    await screen.findByText("Reading updated.");
    expect(saved()).toEqual([["2026-12-20", 67]]);
  });
  it("keeps a new measurement that failed to save, and adds it once", async () => {
    await open("measurements");
    fireEvent.click(await screen.findByRole("button", { name: "Something of your own" }));
    fireEvent.click(button("Resting heart rate"));
    offline();
    fireEvent.click(button("Start tracking"));
    await screen.findByText("Resting heart rate didn't save.");
    expect(input("Name")).toHaveValue("Resting heart rate");
    fireEvent.click(button("Try again"));
    const card = within(await screen.findByRole("region", { name: "Resting heart rate" }));
    const [{ data }] = rows("measures");
    expect(rows("measures")).toHaveLength(1);
    fireEvent.change(card.getByLabelText("Resting heart rate"), { target: { value: "61" } });
    fireEvent.click(card.getByRole("button", { name: "Save" }));
    await screen.findByText("61 bpm saved for Dec 30.");
    expect(rows("measure_entries").map((r) => r.data)).toEqual([{ measure: data.key, date: today, value: 61, time: expect.stringMatching(/^\d\d:\d\d$/) }]);
  });
  it("asks before a measurement goes with all its readings, and offers no undo", async () => {
    put("measures", { key: "hr", name: "Heart rate", unit: "bpm", share: false });
    put("measure_entries", { measure: "hr", date: today, value: 60 });
    await open("measurements");
    fireEvent.click(await screen.findByRole("button", { name: "Edit Heart rate" }));
    fireEvent.click(button("Delete…"));
    expect(del).not.toHaveBeenCalled();
    expect(screen.getByText("Delete Heart rate and all its readings? This can't be undone.")).toBeVisible();
    fireEvent.click(button("Delete"));
    await screen.findByText("Heart rate deleted.");
    expect(del.mock.calls.map((c) => c[1])).toEqual(["measures"]);
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    await waitFor(() => expect(screen.queryByRole("region", { name: "Heart rate" })).toBeNull());
  });
});

describe("measurements that an edition declares", () => {
  const label = (en: string) => ({ en }), date = { name: "date", type: "date" as const, required: true, label: label("Date") };
  const length = (name: string, en: string) => ({ name, type: "number" as const, unit: "cm", min: 1, max: 999, label: label(en) });
  const share = { collection: "sharing", field: "sizes", also: ["tailor"] };
  const declared = { ...nutritionExtension, collections: [...nutritionExtension.collections,
    { id: "tape", dateField: "date", label: label("Tape"), measures: [{ id: "arm", fields: ["arm_cm"], share }, { id: "calf", fields: ["calf_cm"], share }], fields: [date, length("arm_cm", "Arm"), length("calf_cm", "Calf")] },
    { id: "range", dateField: "date", label: label("Reach"), measures: [{ id: "reach", fields: ["far", "near"], descending: true, label: label("Reach") }], fields: [date, { ...length("far", "Far"), required: true }, { ...length("near", "Near"), required: true }] },
    { id: "sharing", single: true, label: label("Sharing"), fields: [{ name: "sizes", type: "boolean" as const, label: label("Share sizes") }, { name: "tailor", type: "boolean" as const, label: label("Share sizes with a tailor") }] },
  ], skill: "Made up, so that there is an assistant." };
  const card = async (name: string) => within(await screen.findByRole("region", { name }));
  beforeEach(() => { list.mockResolvedValue({ extensions: [{ manifest: declared, state: "ready", install: { settings: {} } }] } as never); });
  it("keeps the one being filled in when another is picked", async () => {
    await open("measurements");
    fireEvent.click(await screen.findByRole("button", { name: "Arm" }));
    fireEvent.change((await card("Arm")).getByLabelText("Arm"), { target: { value: "31" } });
    fireEvent.click(button("Calf"));
    expect((await card("Calf")).getByLabelText("Calf")).toBeVisible();
    expect((await card("Arm")).getByLabelText("Arm")).toHaveValue("31");
  });
  it("still says that the first reading of one didn't save after another was picked, or after another tab", async () => {
    await open("measurements");
    fireEvent.click(await screen.findByRole("button", { name: "Arm" }));
    fireEvent.change((await card("Arm")).getByLabelText("Arm"), { target: { value: "31" } });
    offline(); slow = 30;
    fireEvent.click((await card("Arm")).getByRole("button", { name: "Save" }));
    fireEvent.click(button("Calf"));
    await screen.findByText("The reading of 31 cm didn't save.");
    fireEvent.click(button("Foods"));
    await screen.findByText("The reading of 31 cm didn't save.");
    fireEvent.click(button("Measurements"));
    await card("Weight");
    await screen.findByText("The reading of 31 cm didn't save.");
    fireEvent.click(button("Try again"));
    await screen.findByText("31 cm saved for Dec 30.");
    expect(rows("tape").map((r) => r.data)).toEqual([{ date: today, arm_cm: 31 }]);
  });
  it("offers Undo after the only reading was removed", async () => {
    put("tape", { date: "2026-12-20", arm_cm: 31 });
    await open("measurements");
    fireEvent.click((await card("Arm")).getByRole("button", { name: "See readings (1)" }));
    fireEvent.click(button("Remove the reading of Dec 20"));
    await screen.findByText("Reading removed.");
    await settle();
    fireEvent.click(button("Undo"));
    await screen.findByText("Put back.");
    expect(rows("tape").map((r) => r.data)).toEqual([{ date: "2026-12-20", arm_cm: 31 }]);
  });
  it("asks for the higher number first, beside the field, when a reading is added or changed", async () => {
    put("range", { date: "2026-12-20", far: 90, near: 60 });
    await open("measurements");
    const reach = await card("Reach");
    fireEvent.click(reach.getByRole("button", { name: "Add a reading" }));
    fireEvent.change(reach.getByLabelText("Far"), { target: { value: "60" } }); fireEvent.change(reach.getByLabelText("Near"), { target: { value: "60" } });
    fireEvent.click(reach.getByRole("button", { name: "Save" }));
    expect(reach.getByLabelText("Far")).toHaveAccessibleDescription(/Far should be higher than near\./);
    fireEvent.change(reach.getByLabelText("Far"), { target: { value: "91" } });
    fireEvent.click(reach.getByRole("button", { name: "Save" }));
    await screen.findByText("91/60 cm saved for Dec 30.");
    fireEvent.click(reach.getByRole("button", { name: "See readings (2)" }));
    fireEvent.click(reach.getByRole("button", { name: /^Dec 20/ }));
    fireEvent.change(reach.getByLabelText("Near"), { target: { value: "95" } });
    fireEvent.click(reach.getByRole("button", { name: "Save" }));
    expect(reach.getByLabelText("Far")).toHaveAccessibleDescription(/Far should be higher than near\./);
    expect(patch).not.toHaveBeenCalled();
    expect(rows("range").map((r) => [r.data.far, r.data.near])).toEqual([[90, 60], [91, 60]]);
  });
  it.each([[true, "Alba no longer reads this when you ask about it, but “Share sizes with a tailor” is still on in Settings."], [false, "Alba can no longer read this."]])("says what can still be read once sharing is off: %s", async (tailor, words) => {
    put("tape", { date: "2026-12-20", arm_cm: 31 });
    sharing = { "sharing.sizes": true, "sharing.tailor": tailor };
    await open("measurements");
    fireEvent.click((await card("Arm")).getByRole("checkbox", { name: "Share sizes" }));
    expect(await screen.findByText(words)).toBeVisible();
    expect(single).toHaveBeenCalledWith(declared.id, "sharing", { sizes: false });
  });
});
describe("saving and renaming a meal in more than one try", () => {
  const lunch = (...names: string[]) => put("food_entries", ...names.map((item) => ({ date: today, meal: "lunch", item, kcal: 100 })));
  const start = async (name: string) => { fireEvent.click(await screen.findByRole("button", { name: "Save as a meal" })); type("Name for this meal", name); };
  const meals = () => groupMeals(rows("saved_meals")).map((m) => [m.name, m.items.map((r) => String(r.data.item)).sort()]);
  it("saves the foods the meal has by then", async () => {
    lunch("Rice", "Soup");
    await open();
    offline();
    await start("Meal X");
    fireEvent.click(button("Save meal"));
    await screen.findByText("“Meal X” didn't save.");
    lunch("Toast");
    fireEvent(window, new Event("focus"));
    await screen.findByRole("button", { name: "Remove Toast" });
    fireEvent.click(button("Save meal"));
    await screen.findByText(/^Saved as “Meal X”/);
    expect(meals()).toEqual([["Meal X", ["Rice", "Soup", "Toast"]]]);
  });
  it("leaves out a food that was removed since the first try", async () => {
    lunch("Rice", "Soup", "Oops");
    await open();
    offline();
    await start("Meal X");
    fireEvent.click(button("Save meal"));
    await screen.findByText("“Meal X” didn't save.");
    fireEvent.click(button("Remove Oops"));
    await screen.findByText("Oops removed.");
    await settle();
    fireEvent.click(button("Save meal"));
    await screen.findByText(/^Saved as “Meal X”/);
    expect(meals()).toEqual([["Meal X", ["Rice", "Soup"]]]);
  });
  it("finishes a meal that was only partly renamed while it was saved", async () => {
    lunch("Rice", "Soup");
    await open();
    offline();
    await start("Meal X");
    fireEvent.click(button("Save meal"));
    await screen.findByText("“Meal X” didn't save.");
    type("Name for this meal", "Meal Y");
    patch.mockImplementationOnce(patch.getMockImplementation()!).mockRejectedValueOnce(down());
    fireEvent.click(button("Save meal"));
    await screen.findByText("Only part of “Meal Y” was saved.");
    await settle();
    fireEvent.click(button("Try again"));
    await screen.findByText(/^Saved as “Meal Y”/);
    expect(meals()).toEqual([["Meal Y", ["Rice", "Soup"]]]);
  });
  const halfRenamed = async () => {
    put("saved_meals", { name: "Breakfast set", item: "Toast", kcal: 100 }, { name: "Breakfast set", item: "Jam", kcal: 50 });
    await open("foods");
    fireEvent.click(await screen.findByRole("button", { name: /^Breakfast set/ }));
    fireEvent.click(button("Rename"));
    type("Name", "Morning");
    patch.mockImplementationOnce(patch.getMockImplementation()!).mockRejectedValueOnce(down());
    fireEvent.click(button("Rename"));
    await screen.findByText("Only part of the change to “Breakfast set” was saved.");
    await settle();
  };
  it("renames every food when a half-done rename gets another name", async () => {
    await halfRenamed();
    type("Name", "Brunch");
    fireEvent.click(button("Rename"));
    await screen.findByText("Renamed to “Brunch”.");
    expect(meals()).toEqual([["Brunch", ["Jam", "Toast"]]]);
  });
  it("can still finish a half-done rename after its form is cancelled", async () => {
    await halfRenamed();
    fireEvent.click(button("Cancel"));
    fireEvent.click(button("Try again"));
    await screen.findByText("Renamed to “Morning”.");
    expect(meals()).toEqual([["Morning", ["Jam", "Toast"]]]);
  });
});

describe("going to another day", () => {
  const typeDate = (day: HTMLElement, value: string) => { fireEvent.keyDown(day, { key: "1" }); fireEvent.change(day, { target: { value } }); };
  it("keeps what is typed while the day is loading", async () => {
    await open();
    const day = await screen.findByLabelText("Go to a day");
    loading = 60;
    typeDate(day, "2026-12-15");
    fireEvent.blur(day);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "miso soup" } });
    await settle(150);
    expect(screen.getByRole("heading", { name: "Tuesday, December 15" })).toBeVisible();
    expect(screen.getByRole("combobox")).toHaveValue("miso soup");
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });
    await screen.findByText(/^Miso soup logged/);
    expect(eaten().map((e) => e.date)).toEqual(["2026-12-15"]);
    fireEvent.click(button("Previous day"));
    await newFood("Stew", "600");
    await settle(150);
    expect(input("What was it?")).toHaveValue("Stew");
  });
  it("shows no other day's foods when the day can't be loaded", async () => {
    put("food_entries", { date: today, meal: "lunch", item: "Rice", kcal: 195 });
    put("saved_foods", { name: "Toast", kcal: 200 });
    await open();
    await screen.findByRole("button", { name: "Remove Rice" });
    view.mockRejectedValueOnce(down()).mockRejectedValueOnce(down());
    fireEvent.click(button("Previous day"));
    await screen.findByRole("alert");
    expect(screen.getByRole("heading", { name: "Tuesday, December 29" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Remove Rice" })).toBeNull();
    fireEvent.click(button(/^Toast/));
    await screen.findByText(/^Toast logged/);
    expect(eaten().at(-1)!.date).toBe("2026-12-29");
    fireEvent(window, new Event("focus"));
    await screen.findByRole("button", { name: "Remove Toast" });
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("puts the shown day back after a date that hasn't come", async () => {
    await open();
    const day = await screen.findByLabelText("Go to a day");
    typeDate(day, "2027-01-05");
    fireEvent.keyDown(day, { key: "Enter" });
    expect(day).toHaveValue("2026-12-30");
  });
  it.each([[{ key: " " }], [{ key: "F4" }], [{ key: "ArrowDown", altKey: true }]])("opens a day picked in the calendar that %j opened", async (key) => {
    await open();
    const day = await screen.findByLabelText("Go to a day");
    fireEvent.keyDown(day, key);
    fireEvent.change(day, { target: { value: "2026-12-28" } });
    await screen.findByRole("heading", { name: "Monday, December 28" });
  });
  it("keeps the day in the address", async () => {
    await open();
    fireEvent.click(await screen.findByRole("button", { name: "Previous day" }));
    expect(window.location.search).toBe("?view=today&date=2026-12-29");
    fireEvent.click(button("Back to today"));
    expect(window.location.search).toBe("?view=today");
  });
  it.each([["while it is open", 0], ["while it is loading", 40]])("is on today again when the Today tab is clicked %s", async (_when, ms) => {
    put("saved_foods", { name: "Toast", kcal: 200 });
    await open();
    await screen.findByRole("button", { name: /^Toast/ });
    loading = ms;
    fireEvent.click(button("Previous day"));
    if (!ms) await settle();
    fireEvent.click(button("Today"));
    expect(screen.getByRole("heading", { name: "Today, Wednesday, December 30" })).toBeVisible();
    await settle(120);
    expect(screen.getByRole("heading", { name: "Today, Wednesday, December 30" })).toBeVisible();
    expect(document.querySelector("[aria-busy=true]")).toBeNull();
    fireEvent.click(button(/^Toast/));
    await screen.findByText(/^Toast logged/);
    expect(eaten().map((e) => e.date)).toEqual(["2026-12-30"]);
  });
  it("is on today again when the Today tab is clicked after a day that couldn't be loaded", async () => {
    put("saved_foods", { name: "Toast", kcal: 200 });
    await open();
    await screen.findByRole("button", { name: /^Toast/ });
    view.mockRejectedValueOnce(down());
    fireEvent.click(button("Previous day"));
    await screen.findByRole("alert");
    fireEvent.click(button("Today"));
    await screen.findByRole("heading", { name: "Today, Wednesday, December 30" });
    fireEvent.click(button(/^Toast/));
    await screen.findByText(/^Toast logged/);
    expect(eaten().map((e) => e.date)).toEqual(["2026-12-30"]);
  });
  it("stays on another tab that was clicked straight after a typed date", async () => {
    await open();
    const day = await screen.findByLabelText("Go to a day"), foods = button("Foods");
    typeDate(day, "2026-12-15");
    fireEvent.pointerDown(foods); fireEvent.blur(day); fireEvent.pointerUp(foods); fireEvent.click(foods);
    await settle(150);
    expect(window.location.search).toBe("?view=foods");
    expect(view.mock.lastCall?.slice(1)).toEqual(["foods", "en", 7, undefined]);
  });
  it("does nothing when the open tab is clicked", async () => {
    await open();
    await newFood("Stew", "600");
    fireEvent.click(button("Today"));
    await settle();
    expect(input("What was it?")).toHaveValue("Stew");
    expect(screen.queryByText("Loading…")).toBeNull();
  });
  it("moves on to the next part of the day while nobody touches the page", async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(2026, 11, 30, 14, 58) });
    put("saved_foods", { name: "Toast", kcal: 200 });
    await open();
    await screen.findByRole("button", { name: /^Toast/ });
    await act(async () => { await vi.advanceTimersByTimeAsync(3 * 60_000); });
    fireEvent.click(button(/^Toast/));
    await screen.findByText(/Toast logged/);
    expect(eaten()).toEqual([expect.objectContaining({ item: "Toast", meal: "snack" })]);
  });
});
