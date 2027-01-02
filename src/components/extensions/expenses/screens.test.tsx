import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NextIntlClientProvider } from "next-intl";
import messages from "../../../../messages/en.json";
import { expensesExtension } from "@/lib/extensions/bundled/expenses";
import type { BudgetsData, EntriesData, ImportData, MonthData, YearData } from "@/lib/server/extensions/expense-book";
import { BudgetsScreen } from "./BudgetsScreen";
import { Status } from "./Status";
import { Found } from "./Found";
import { ImportScreen } from "./ImportScreen";
import { MonthScreen } from "./MonthScreen";
import { Unconverted } from "./Unconverted";
import { YearScreen } from "./YearScreen";
import type { Ctx } from "./client";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => "/en/extensions/expenses", useSearchParams: () => new URLSearchParams() }));

const ctx: Ctx = { manifest: expensesExtension, locale: "en", copy: en => en, reload: vi.fn() };
const today = "2026-12-16";
const categories = [{ key: "dining", label: "Eating out", hidden: false, custom: false }] as MonthData["categories"];
const month = (at = "2026-12-01"): MonthData => ({
  screen: "month", today, month: at, first: "2026-01-01", last: "2026-12-01", home: "USD", digits: 2, rows: [], categories, incomes: [], cards: [], tags: [], shops: [],
  summary: { spent: 0, income: 0, planned: 0, unconverted: 0 }, before: null, budget: null, limits: {}, forecast: null, coming: [], owed: [], unconverted: [],
} as unknown as MonthData);
const year = (at = "2026-01-01"): YearData => ({
  screen: "year", today, year: at.slice(0, 4), home: "USD", digits: 2, first: "2023", last: "2026", months: Array.from({ length: 12 }, (_, i) => ({ month: `${at.slice(0, 4)}-${String(i + 1).padStart(2, "0")}-01`, spent: 0, income: 0, entries: 0, unconverted: 0 })),
  byCategory: {}, spent: 0, income: 0, unconverted: 0, before: null, shops: [], categories, incomes: [], cards: [], tags: [], known: [],
});

const budgets = (more: Partial<BudgetsData> = {}): BudgetsData => ({
  screen: "budgets", today, home: "USD", digits: 2, budget: 3500, alerts: null, spent: {}, usual: {}, usualTotal: null, months: 0, limits: { dining: 3500 },
  categories, incomes: [], rules: [], entries: 12, bills: [], total: 2000, ...more,
} as BudgetsData);

let asked: (string | null)[] = [], wait = 0, sent: Record<string, unknown>[] = [], fails = false, found = 1, later: (() => void) | null = null, holds = false;
/** What the budgets screen has saved so far. */
let stored: Partial<BudgetsData> = {};
beforeEach(() => {
  asked = []; wait = 0; sent = []; fails = false; found = 1; later = null; holds = false; stored = {};
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body)) as { action?: string; category?: string; monthly?: number | null; data?: Record<string, number | null> };
      sent.push(body);
      if (fails) return Response.json({}, { status: 500 });
      if (body.action === "limit") stored = { ...stored, limits: body.monthly ? { [body.category!]: body.monthly } : {} };
      if (body.data && "month_budget" in body.data) stored = { ...stored, budget: body.data.month_budget };
      return Response.json({ undo: "u", count: 3, record: {} });
    }
    const query = new URL(url, "http://localhost").searchParams, at = query.get("at");
    if (query.has("screen")) asked.push(at);
    if (wait) await new Promise(done => setTimeout(done, wait));
    if (query.get("find")) {
      if (fails) return Response.json({}, { status: 500 });
      const offset = Number(query.get("offset") ?? 0);
      if (offset && holds) await new Promise<void>(done => { later = done; });
      const row = { id: `r${offset}`, data: { date: "2026-12-02", amount: 4, merchant: `Found ${query.get("q")}${offset ? ` ${offset}` : ""}` } };
      return Response.json({ rows: [row], count: found, spent: 4, income: 0, unconverted: 0, home: "USD", digits: 2 } satisfies EntriesData);
    }
    if (query.get("screen") === "import") return Response.json({ screen: "import", today, home: "USD", categories, imports: [] });
    if (query.get("screen") === "budgets") return Response.json(budgets(stored));
    return Response.json(query.get("screen") === "year" ? year(at ?? undefined) : month(at ?? undefined));
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const press = (name: string) => act(async () => { fireEvent.click(screen.getByRole("button", { name })); });
const heading = (name: string) => waitFor(() => expect(screen.getByRole("heading", { level: 2, name })).toBeTruthy());

it("goes back to this month, by its button and by the arrow", async () => {
  render(<MonthScreen initial={month()} ctx={ctx} />);
  await press("Previous month"); await heading("November 2026");
  await press("Back to this month"); await heading("December 2026");
  await press("Previous month"); await heading("November 2026");
  await press("Next month"); await heading("December 2026");
  expect(asked).toEqual(["2026-11-01", null, "2026-11-01", null]);
});

it("counts every press of an arrow, however quick", async () => {
  wait = 20;
  render(<MonthScreen initial={month()} ctx={ctx} />);
  for (let i = 0; i < 3; i++) fireEvent.click(screen.getByRole("button", { name: "Previous month" }));
  await heading("September 2026");
  cleanup();
  render(<YearScreen initial={year()} ctx={ctx} />);
  // The first year is 2023, so the last two presses have nowhere to go.
  for (let i = 0; i < 5; i++) fireEvent.click(screen.getByRole("button", { name: "Previous year" }));
  await heading("2023");
  await press("Back to this year"); await heading("2026");
});

it("takes a digit off a limit without turning it into a small one, and asks when it could be two amounts", async () => {
  render(<NextIntlClientProvider locale="en" messages={messages}><BudgetsScreen initial={budgets()} ctx={ctx} /></NextIntlClientProvider>);
  const limit = screen.getByLabelText("Monthly limit for Eating out") as HTMLInputElement;
  expect(limit.value).toBe("3,500");
  fireEvent.focus(limit);
  // Taking the last 0 off now leaves 350, not "3,50".
  expect(limit.value).toBe("3500");
  fireEvent.change(limit, { target: { value: "350" } });
  await act(async () => { fireEvent.blur(limit); });
  expect(sent).toMatchObject([{ action: "limit", category: "dining", monthly: 350 }]);
  const total = screen.getByLabelText("Everything you plan to spend in a month");
  fireEvent.focus(total); fireEvent.change(total, { target: { value: "1,200" } });
  await act(async () => { fireEvent.blur(total); });
  expect(sent.at(-1)).toMatchObject({ data: { month_budget: 1200 } });
});

it.each(["Monthly limit for Eating out", "Everything you plan to spend in a month"])("keeps the focus in the field when %s is saved with Enter", async label => {
  render(<NextIntlClientProvider locale="en" messages={messages}><BudgetsScreen initial={budgets()} ctx={ctx} /></NextIntlClientProvider>);
  const field = screen.getByLabelText(label) as HTMLInputElement;
  const enter = async (value: string) => { fireEvent.change(field, { target: { value } }); await act(async () => { fireEvent.keyDown(field, { key: "Enter" }); }); };
  act(() => field.focus());
  await enter("4,200");
  await act(async () => { await new Promise(done => setTimeout(done, 20)); });
  expect(document.activeElement).toBe(screen.getByLabelText(label));
  // Without the mark for thousands, as the next digit may be taken off.
  expect(field.value).toBe("4200");
  // Saved once, also when leaving the field follows at once.
  await enter("5100");
  await act(async () => { field.blur(); });
  expect(sent).toHaveLength(2);
  await waitFor(() => expect(field.value).toBe("5,100"));
  // What couldn't be saved stays as it was typed, and can be sent again.
  act(() => field.focus());
  fails = true; await enter("6000");
  expect([field.value, document.activeElement]).toEqual(["6000", field]);
  fails = false; await act(async () => { fireEvent.keyDown(field, { key: "Enter" }); });
  await act(async () => { field.blur(); });
  expect(sent).toHaveLength(4);
  await waitFor(() => expect(field.value).toBe("6,000"));
});

it("gives the focus back after choosing which amount was meant, and after editing a category", async () => {
  render(<NextIntlClientProvider locale="en" messages={messages}><BudgetsScreen initial={budgets()} ctx={ctx} /></NextIntlClientProvider>);
  const limit = screen.getByLabelText("Monthly limit for Eating out") as HTMLInputElement;
  act(() => limit.focus());
  fireEvent.change(limit, { target: { value: "1.200" } });
  await act(async () => { limit.blur(); });
  const meant = within(screen.getByRole("alert")).getAllByRole("button")[0];
  act(() => meant.focus());
  await act(async () => { fireEvent.click(meant); });
  expect(sent).toHaveLength(1);
  expect(document.activeElement).toBe(limit);
  for (const leave of [(name: HTMLElement) => fireEvent.submit(name.closest("form")!), (name: HTMLElement) => fireEvent.keyDown(name, { key: "Escape" })]) {
    await press("Edit Eating out");
    await act(async () => { leave(screen.getByLabelText("Name")); });
    await waitFor(() => expect(screen.queryByLabelText("Name")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Edit Eating out" })));
  }
});

it("keeps what is being typed in one amount when another one is saved", async () => {
  render(<NextIntlClientProvider locale="en" messages={messages}><BudgetsScreen initial={budgets()} ctx={ctx} /></NextIntlClientProvider>);
  const limit = screen.getByLabelText("Monthly limit for Eating out") as HTMLInputElement;
  act(() => limit.focus());
  fireEvent.change(limit, { target: { value: "27" } });
  stored = { limits: { dining: 900 } };
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect([limit.value, document.activeElement]).toEqual(["27", limit]);
  fireEvent.keyDown(limit, { key: "Escape" });
  expect(limit.value).toBe("900");
});

it("asks which rate was meant and shows what it makes of the user's own figures", async () => {
  render(<NextIntlClientProvider locale="en" messages={messages}><BudgetsScreen initial={budgets()} ctx={ctx} /></NextIntlClientProvider>);
  await press("Change currency");
  fireEvent.change(screen.getByLabelText("New currency"), { target: { value: "KRW" } });
  fireEvent.click(screen.getByLabelText("Convert the amounts from USD to KRW"));
  const rate = screen.getByLabelText(/1 USD/), change = screen.getAllByRole("button", { name: "Change currency" }).at(-1) as HTMLButtonElement;
  fireEvent.change(rate, { target: { value: "1,380" } });
  expect(change.disabled).toBe(true);
  await press("1 USD = 1380 KRW");
  expect(change.disabled).toBe(false);
  expect(screen.getByText(/2,000\.00 you've recorded as spending becomes about ₩2,760,000/)).toBeTruthy();
  await act(async () => { fireEvent.click(change); });
  expect(sent).toMatchObject([{ action: "currency", to: "KRW", mode: "convert", rate: 1380 }]);
});

it("doesn't show the last search's entries under a search that failed", async () => {
  const search = (q: string) => <Found query={{ q }} title="Search results" clear={vi.fn()} clearLabel="Close" today={today} ctx={ctx} choices={{ categories, incomes: [], cards: [], tags: [], home: "USD" }} />;
  const { rerender } = render(search("cafe"));
  expect(await screen.findByText("Found cafe")).toBeTruthy();
  fails = true; rerender(search("rent"));
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(screen.queryByText("Found cafe")).toBeNull();
  expect(screen.queryByText("Looking…")).toBeNull();
  fails = false; await press("Try again");
  expect(await screen.findByText("Found rent")).toBeTruthy();
});

it("doesn't mix more of the last search into the next one", async () => {
  found = 3; holds = true;
  const search = (q: string) => <Found query={{ q }} title="Search results" clear={vi.fn()} clearLabel="Close" today={today} ctx={ctx} choices={{ categories, incomes: [], cards: [], tags: [], home: "USD" }} />;
  const { rerender } = render(search("cafe"));
  expect(await screen.findByText("Found cafe")).toBeTruthy();
  await press("Show more (1 of 3 shown)");
  rerender(search("rent"));
  expect(await screen.findByText("Found rent")).toBeTruthy();
  await act(async () => { later!(); await Promise.resolve(); });
  await act(async () => { await new Promise(done => setTimeout(done, 20)); });
  expect(screen.getByText("Found rent")).toBeTruthy();
  expect(screen.queryByText(/Found cafe/)).toBeNull();
  holds = false; await press("Show more (1 of 3 shown)");
  expect(await screen.findByText("Found rent 1")).toBeTruthy();
});

it.each([[-200, true], [100, false], [700, true]])("brings chosen entries into view when they open at %i of 768", (top, scrolls) => {
  const into = vi.fn(); Element.prototype.scrollIntoView = into;
  const at = vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ top } as DOMRect);
  render(<Found query={{ q: "a" }} reveal="shop" title="Shop" clear={vi.fn()} clearLabel="Close" today={today} ctx={ctx} choices={{ categories, incomes: [], cards: [], tags: [], home: "USD" }} />);
  expect(into.mock.calls.length > 0).toBe(scrolls);
  at.mockRestore();
});

it("asks what happens to a budget or a bill when the currency changes before anything was recorded", async () => {
  render(<NextIntlClientProvider locale="en" messages={messages}><BudgetsScreen initial={budgets({ entries: 0, total: 0, limits: {}, bills: ["Rent", "Hosting"] })} ctx={ctx} /></NextIntlClientProvider>);
  await press("Change currency");
  fireEvent.change(screen.getByLabelText("New currency"), { target: { value: "EUR" } });
  expect(screen.getByRole("group", { name: "What should happen to your budget, limits and bills?" })).toBeTruthy();
  const change = screen.getAllByRole("button", { name: "Change currency" }).at(-1) as HTMLButtonElement;
  expect(change.disabled).toBe(true);
  fireEvent.click(screen.getByLabelText("Keep the numbers. They were EUR all along"));
  expect(screen.getByText(/These bills change to EUR too: Rent, Hosting\./)).toBeTruthy();
  expect(change.disabled).toBe(false);
});

it("leaves a cost paid entirely for others out of the one-by-one list and says how to convert it", () => {
  const waiting = [{ id: "a", data: { date: "2026-12-02", amount: 10, merchant: "Museum", currency: "EUR" } }, { id: "b", data: { date: "2026-12-03", amount: 0, paid: 40, owed: 40, merchant: "Tickets", currency: "EUR" } }];
  render(<Unconverted rows={waiting as never} home="USD" ctx={ctx} />);
  expect(screen.getByLabelText(/Museum/)).toBeTruthy();
  expect(screen.queryByLabelText(/Tickets/)).toBeNull();
  expect(screen.getByText("What you paid entirely for others is converted at the rate above.")).toBeTruthy();
});

it("asks what a shared cost came to in total, and keeps the user's part of it", async () => {
  const waiting = [{ id: "a", data: { date: "2026-12-02", amount: 25, paid: 100, owed: 75, merchant: "Dinner", currency: "EUR" } }];
  render(<Unconverted rows={waiting as never} home="USD" ctx={ctx} />);
  document.querySelectorAll("details").forEach(fold => { fold.open = true; });
  const one = screen.getByLabelText(/Dinner.*€100\.00 paid in total, your share €25\.00/);
  fireEvent.change(one, { target: { value: "110" } });
  await act(async () => { fireEvent.submit(one.closest("form")!); });
  const patch = vi.mocked(fetch).mock.calls.map(([, init]) => JSON.parse(String(init?.body ?? "null"))).find(body => body?.data)?.data;
  expect(patch).toMatchObject({ amount: 27.5, paid: 110, currency: "USD", original_amount: 25, original_currency: "EUR" });
});

it("goes back to the number after choosing how it was meant", async () => {
  render(<Unconverted rows={[{ id: "a", data: { date: "2026-12-02", amount: 10, merchant: "Museum", currency: "EUR" } }] as never} home="USD" ctx={ctx} />);
  document.querySelectorAll("details").forEach(fold => { fold.open = true; });
  const rate = screen.getByLabelText("1 EUR ="), one = screen.getByLabelText(/Museum/);
  fireEvent.change(rate, { target: { value: "1.234" } });
  await press("1 EUR = 1.2340 USD");
  expect(document.activeElement).toBe(rate);
  fireEvent.change(one, { target: { value: "1.250" } });
  await act(async () => { fireEvent.submit(one.closest("form")!); });
  await press("$1,250.00");
  expect(document.activeElement).toBe(one);
});

it("asks before undoing an import whose entries were changed since", async () => {
  const item = { file: "a.csv", count: 3, from: "2026-12-01", to: "2026-12-09", spent: 30 };
  render(<ImportScreen initial={{ screen: "import", today, home: "USD", categories, imports: [{ ...item, id: "one", edited: 1 }, { ...item, id: "two", file: "b.csv", edited: 0 }] } as unknown as ImportData} ctx={ctx} />);
  await press("Undo import, a.csv");
  expect(sent).toEqual([]);
  expect(screen.getByRole("alert").textContent).toBe("This also removes the entry you changed since.");
  await press("Keep them");
  expect(screen.queryByRole("alert")).toBeNull();
  await press("Undo import, b.csv");
  expect(sent).toMatchObject([{ action: "undo-import", import: "two" }]);
});

it("opens the budgets from the month, for a first budget or another currency", () => {
  const open = vi.fn();
  render(<Status ctx={{ ...ctx, open }} data={{ month: "2026-12-01", today: "2026-12-16", home: "JPY", digits: 0, budget: null, forecast: null, before: null, limits: {}, categories: [], rows: [],
    summary: { spent: 0, purchases: 0, refunds: 0, income: 0, later: 0 } } as never} />);
  fireEvent.click(screen.getByRole("button", { name: "Set a monthly budget" }));
  fireEvent.click(screen.getByRole("button", { name: "Currency: JPY" }));
  expect(open.mock.calls).toEqual([["budgets"], ["budgets"]]);
});
