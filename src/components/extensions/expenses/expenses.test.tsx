import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NextIntlClientProvider } from "next-intl";
import messages from "../../../../messages/en.json";
import { ToastProvider } from "@/components/primitives/Toast";
import { expensesExtension } from "@/lib/extensions/bundled/expenses";
import type { EntryRow } from "@/lib/extensions/expense-book";
import type { ImportData } from "@/lib/server/extensions/expense-book";
import type { Ctx } from "./client";
import { EntryList, wholeDays } from "./EntryList";
import { ImportScreen } from "./ImportScreen";
import { QuickAdd } from "./QuickAdd";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => "/en/extensions/expenses", useSearchParams: () => new URLSearchParams() }));

type Sent = { action: string; batch?: string; import?: string; data?: Record<string, unknown>; rows?: { line: number }[] };
const ctx: Ctx = { manifest: expensesExtension, locale: "en", copy: en => en, reload: vi.fn() };
const option = (key: string, label: string) => ({ key, label, color: "#336699", hidden: false }) as never;
const choices = { categories: [option("dining", "Eating out"), option("other", "Other")], incomes: [], cards: [], tags: [], home: "USD" };
const row = (id: string, date: string, amount: number, merchant = id): EntryRow => ({ id, data: { date, amount, merchant } }) as never;

let sent: Sent[] = [];
/** Answers each change in turn: "lost" reaches the server and loses its reply. */
let answers: ("ok" | "lost")[] = [];
beforeEach(() => {
  sent = []; answers = [];
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method !== "POST") return Response.json({ screen: "import", home: "USD", today: "2026-12-16", categories: choices.categories, imports: [] });
    const body = JSON.parse(String(init.body)) as Sent;
    sent.push(body);
    if (body.action !== "check" && answers.shift() === "lost") throw new TypeError("Failed to fetch");
    if (body.action === "add") return Response.json({ entry: { id: "rec_1", data: { date: "2026-12-16", ...body.data } } });
    if (body.action === "check") return Response.json({ rows: body.rows!.map(() => ({ kind: "spend", category: null, repeat: null })) });
    return Response.json({ saved: body.rows?.length ?? 0 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const quick = () => render(<QuickAdd ctx={ctx} choices={choices} shops={[{ name: "Corner Cafe", category: "dining" }] as never} today="2026-12-16" month="2026-12-01" />);
const withToasts = (month = "2026-12-01") => render(<NextIntlClientProvider locale="en" messages={messages}><ToastProvider><QuickAdd ctx={ctx} choices={choices} shops={[]} today="2026-12-16" month={month} /></ToastProvider></NextIntlClientProvider>);
const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const save = () => act(async () => { fireEvent.submit(screen.getByRole("form", { name: "Add an entry" })); });

it("saves a typed purchase once, with today's date and the shop's category", async () => {
  quick(); fill("Amount", "4.80"); fill("Where", "corner cafe");
  await act(async () => { const form = screen.getByRole("form", { name: "Add an entry" }); fireEvent.submit(form); fireEvent.submit(form); });
  expect(sent).toHaveLength(1);
  expect(sent[0].data).toEqual({ date: "2026-12-16", amount: 4.8, merchant: "corner cafe", category: "dining" });
  expect(screen.getByLabelText("Amount")).toHaveProperty("value", "");
});

it("moves from the amount to the shop on a space, so a purchase can be typed in one go", () => {
  quick(); const amount = screen.getByLabelText("Amount"); amount.focus(); fill("Amount", "12.50");
  fireEvent.keyDown(amount, { key: " " });
  expect(document.activeElement).toBe(screen.getByLabelText("Where"));
});

it("keeps an amount whole that is typed with a space inside", async () => {
  quick(); const amount = screen.getByLabelText("Amount"), where = screen.getByLabelText("Where"); amount.focus(); fill("Amount", "1");
  fireEvent.keyDown(amount, { key: " " });
  fill("Where", "250,50"); fill("Where", "250,50 ");
  expect([amount, where].map(field => (field as HTMLInputElement).value)).toEqual(["1 250,50", ""]);
  fill("Where", "Lunch"); await save();
  expect(sent[0].data).toMatchObject({ amount: 1250.5, merchant: "Lunch" });
});

it("asks before saving an amount that names another currency", async () => {
  quick(); fill("Amount", "€40"); fill("Where", "Museum"); await save();
  expect(sent).toHaveLength(0);
  expect(screen.getByRole("alert").textContent).toContain("This names another currency. Write it in USD");
});

it("saves a purchase in the currency chosen beside its amount, and the next one in the home currency", async () => {
  quick(); fill("Currency of this entry", "JPY"); fill("Amount", "1200"); fill("Where", "Ramen"); await save();
  expect(sent[0].data).toMatchObject({ amount: 1200, currency: "JPY" });
  expect(screen.getByLabelText("Currency of this entry")).toHaveProperty("value", "USD");
  fill("Currency of this entry", "JPY"); fill("Currency of this entry", "USD"); fill("Amount", "5"); fill("Where", "Tea"); await save();
  expect(sent[1].data).not.toHaveProperty("currency");
});

it("sends the same purchase under the same id after a lost reply", async () => {
  answers = ["lost"]; quick(); fill("Amount", "3"); fill("Where", "Cafe"); await save();
  expect(screen.getByRole("alert").textContent).toMatch(/won't be added twice/);
  fill("Amount", "3.50"); await save();
  expect(sent.map(s => s.batch)).toEqual([sent[0].batch, sent[0].batch]);
  // Saved now, so the next one is new.
  fill("Amount", "3.50"); fill("Where", "Cafe"); await save();
  expect(sent[2].batch).not.toBe(sent[0].batch);
});

it.each([["another shop", { Where: "Market" }], ["another shop and amount", { Amount: "20", Where: "Market" }], ["another day", { Amount: "6.50", Date: "2026-12-17" }]] as [string, Record<string, string>][])(
  "never replaces a purchase whose reply was lost with one for %s", async (_, change) => {
    answers = ["lost"]; quick(); fill("Amount", "3"); fill("Where", "Cafe"); await save();
    for (const [label, value] of Object.entries(change)) fill(label, value);
    await save();
    expect(sent[1].batch).not.toBe(sent[0].batch);
  });

it("says what a corrected amount took the place of", async () => {
  answers = ["lost"]; withToasts(); fill("Amount", "3"); fill("Where", "Cafe"); await save();
  fill("Amount", "3.50"); await save();
  expect(screen.getByText("Cafe, $3.50, saved in place of $3.00.")).toBeTruthy();
  // Undoing it would take the purchase away altogether.
  expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
});

it("stops promising that a purchase is saved once when it becomes another one", async () => {
  answers = ["lost"]; quick(); fill("Amount", "3"); fill("Where", "Cafe"); await save();
  expect(screen.getByRole("alert").textContent).toMatch(/won't be added twice/);
  fill("Where", "Cafe Nero");
  expect(screen.getByRole("alert").textContent).toMatch(/may have been saved\. Check the list/);
  fill("Where", "Cafe");
  expect(screen.getByRole("alert").textContent).toMatch(/won't be added twice/);
});

it("leaves a date alone while it is being typed", async () => {
  quick(); const date = screen.getByLabelText("Date");
  expect(date).toHaveProperty("value", "2026-12-16");
  // A date field reports nothing while the date in it is unfinished, as after the 0 of 05.
  fill("Date", ""); expect(date).toHaveProperty("value", "");
  fill("Amount", "5"); fill("Where", "Cafe"); await save();
  expect(sent).toEqual([]);
  expect(date.getAttribute("aria-invalid")).toBe("true");
  fill("Date", "2026-11-05"); await save();
  expect(sent[0].data).toMatchObject({ date: "2026-11-05", amount: 5 });
  // The next receipt from the same day.
  expect(date).toHaveProperty("value", "2026-11-05");
});

it("keeps the next purchase when it is typed while the last one is still being saved", async () => {
  const answer = fetch; let release = () => {};
  vi.stubGlobal("fetch", vi.fn(async (...args: Parameters<typeof fetch>) => { await new Promise<void>(done => { release = done; }); return answer(...args); }));
  const values = () => ["Amount", "Where", "Currency of this entry"].map(label => (screen.getByLabelText(label) as HTMLInputElement).value);
  quick(); fill("Amount", "4.80"); fill("Where", "Corner Cafe"); await save();
  const where = screen.getByLabelText("Where"); where.focus();
  fill("Currency of this entry", "EUR"); fill("Amount", "31.00"); fill("Where", "Bookshop");
  await act(async () => { release(); });
  await waitFor(() => expect(screen.getByRole("button", { name: "Save" })).toHaveProperty("disabled", false));
  expect(values()).toEqual(["31.00", "Bookshop", "EUR"]);
  expect(document.activeElement).toBe(where);
  await save(); await act(async () => { release(); });
  expect(sent[1].data).toMatchObject({ amount: 31, merchant: "Bookshop", currency: "EUR" });
  expect(sent[1].batch).not.toBe(sent[0].batch);
  // Nothing was typed this time, so the line is ready for the next one.
  await waitFor(() => expect(values()).toEqual(["", "", "USD"]));
  expect(document.activeElement).toBe(screen.getByLabelText("Amount"));
});

it("empties the line after a shop that was typed in one go with an amount that has a space in it", async () => {
  quick(); const amount = screen.getByLabelText("Amount"); amount.focus(); fill("Amount", "1");
  fireEvent.keyDown(amount, { key: " " });
  fill("Where", "250 Lunch"); await save();
  expect(sent[0].data).toMatchObject({ amount: 1250, merchant: "Lunch" });
  expect(["Amount", "Where"].map(label => (screen.getByLabelText(label) as HTMLInputElement).value)).toEqual(["", ""]);
});

it("says which day an entry went to unless that is today", async () => {
  withToasts("2026-05-01"); fill("Amount", "4.50"); fill("Where", "Coffee"); await save();
  expect(screen.getByText("Coffee, $4.50, saved under May 1, 2026.")).toBeTruthy();
  cleanup(); withToasts(); fill("Amount", "4.50"); fill("Where", "Coffee"); await save();
  expect(screen.getByText("Coffee, $4.50, saved.")).toBeTruthy();
});

it("keeps what was typed and points at the field that is wrong", async () => {
  quick(); fill("Amount", "12,5x"); fill("Where", "Cafe"); await save();
  expect(sent).toEqual([]);
  expect(screen.getByLabelText("Amount").getAttribute("aria-invalid")).toBe("true");
  expect(screen.getByLabelText("Where")).toHaveProperty("value", "Cafe");
});

it("cuts a long list between days, so each day's total is whole", () => {
  const rows = [row("a", "2026-12-03", 1), row("b", "2026-12-02", 2), row("c", "2026-12-02", 3), row("d", "2026-12-01", 4)];
  expect(wholeDays(rows, 2).map(r => r.id)).toEqual(["a", "b", "c"]);
  expect(wholeDays(rows, 3).map(r => r.id)).toEqual(["a", "b", "c"]);
  expect(wholeDays(rows, 10)).toHaveLength(4);
  render(<EntryList rows={rows} today="2026-12-16" ctx={ctx} choices={choices} shops={[]} digits={2} limit={2} />);
  expect(screen.getByText("$5.00")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Show 1 more entry" }));
  expect(screen.getAllByRole("listitem")).toHaveLength(4);
});

it("says what a shared cost came to when only what is owed was written down", () => {
  const shared = (id: string, data: Record<string, number>) => ({ id, data: { date: "2026-12-16", merchant: id, amount: 20, ...data } }) as never;
  render(<EntryList rows={[shared("Old", { owed: 40 }), shared("New", { owed: 40, paid: 70 })]} today="2026-12-16" ctx={ctx} choices={choices} shops={[]} digits={2} />);
  expect(screen.getByText("Paid $60.00 for several people")).toBeTruthy();
  expect(screen.getByText("Paid $70.00 for several people")).toBeTruthy();
});

it("closes an entry with Escape from its row as well as from its fields", () => {
  render(<EntryList rows={[row("a", "2026-12-03", 1, "Cafe")]} today="2026-12-16" ctx={ctx} choices={choices} shops={[]} digits={2} />);
  const entry = screen.getByRole("button", { name: /^Cafe/ });
  for (const from of [() => entry, () => screen.getByLabelText("Amount")]) {
    fireEvent.click(entry); expect(entry.getAttribute("aria-expanded")).toBe("true");
    fireEvent.keyDown(from(), { key: "Escape" }); expect(entry.getAttribute("aria-expanded")).toBe("false");
  }
});

it("continues a stopped import with the lines that are missing, even after the list changed", async () => {
  const lines = Array.from({ length: 250 }, (_, i) => `2026-12-${String(1 + (i % 15)).padStart(2, "0")},Shop ${i},${i + 1}.00`);
  const file = new File([["Date,Description,Amount", ...lines].join("\n")], "december.csv", { type: "text/csv" });
  const { container } = render(<ImportScreen ctx={ctx} initial={{ screen: "import", home: "USD", today: "2026-12-16", categories: choices.categories, imports: [] } as unknown as ImportData} />);
  await act(async () => { fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [file] } }); });
  fireEvent.click(await screen.findByRole("button", { name: "Check the entries" }));
  const add = await screen.findByRole("button", { name: "Add 250 entries" });
  answers = ["lost"];
  await act(async () => { fireEvent.click(add); });
  const go = await screen.findByRole("button", { name: "Continue saving" });
  const boxes = within(container).getAllByRole("checkbox", { name: /^Add Shop/ }) as HTMLInputElement[];
  expect(boxes[0].disabled).toBe(true);
  expect(boxes[120].disabled).toBe(false);
  fireEvent.click(boxes[120]);
  await act(async () => { fireEvent.click(go); });
  await waitFor(() => expect(screen.queryByRole("button", { name: "Continue saving" })).toBeNull());
  const parts = sent.filter(s => s.action === "import");
  expect(new Set(parts.map(p => p.import)).size).toBe(1);
  // Lines whose reply was lost may be saved, so they can't be changed and go again.
  expect(parts[1].rows).toEqual(parts[0].rows);
  const lines2 = parts.slice(1).flatMap(p => p.rows!.map(r => r.line));
  expect(lines2).toHaveLength(249);
  expect(new Set(lines2).size).toBe(249);
});
