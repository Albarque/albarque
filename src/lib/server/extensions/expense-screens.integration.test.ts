// @vitest-environment node
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { EXPENSE_BOOK } from "@/lib/extensions/bills";
import { expensesExtension } from "@/lib/extensions/bundled/expenses";
import type { ExtensionTool } from "@/lib/extensions/manifest";
import type { RecordData } from "@/lib/extensions/records";
import { createLocalSupabaseClient } from "@/lib/server/local-db/client";
import { openLocalDatabase, type LocalDatabase } from "@/lib/server/local-db/database";
import { billOverview } from "./bills";
import {
  addEntry, changeHome, checkStatement, convertEntries, deleteEntries, expenseScreen, findEntries, saveStatement, setLimit, undoConversion, undoDelete, undoImport,
  type BudgetsData, type ImportData, type MonthData, type StatementEntry, type YearData,
} from "./expense-book";
import { compute, openExtension, resolveView, type ExtensionContext } from "./runtime";
import { installExtension } from "./store";

const ANA = "00000000-0000-4000-8000-0000000000e1", LEE = "00000000-0000-4000-8000-0000000000e2";
const NOON = "2026-12-16T03:00:00Z";
let database: LocalDatabase, db: SupabaseClient;
let book: ExtensionContext;

const open = (user = ANA, now = NOON, timeZone = "Asia/Tokyo") => openExtension(user, EXPENSE_BOOK, { timeZone, now: new Date(now) }, db);
const month = async (c = book, at?: string) => await expenseScreen(c, "month", at, "en") as MonthData;
const add = async (data: RecordData, c = book) => (await c.records.insert("expenses", data)).id;
const all = async (c = book) => (await c.records.list("expenses")).map(r => r.data);
const settings = (data: RecordData, c = book) => c.records.insert("settings", data);
const line = (n: number, data: Partial<StatementEntry>): StatementEntry & { line: number } => ({ line: n, date: "2026-12-10", amount: 10, merchant: "Corner Cafe", kind: "spend", currency: null, category: null, ...data });
const batch = (id: string, rows: (StatementEntry & { line: number })[]) => ({ import: id, file: "december.csv", at: "2026-12-16T03:00:00.000Z", rows });

beforeAll(async () => {
  database = await openLocalDatabase({ migrationsDir: path.join(process.cwd(), "db/migrations") });
  db = createLocalSupabaseClient("service_role", async () => database) as unknown as SupabaseClient;
  for (const [id, email] of [[ANA, "ana@example.test"], [LEE, "lee@example.test"]]) {
    await database.pg.query("insert into auth.users(id, email) values ($1, $2)", [id, email]);
    await installExtension(id, expensesExtension, {}, db);
  }
}, 120_000);
afterAll(async () => { await database?.close(); });
beforeEach(async () => {
  await database.pg.query("delete from public.extension_records");
  book = await open();
  await settings({ currency: "USD" });
});

describe("totals", () => {
  it("counts every entry, past the two thousand a single read returns", async () => {
    const at = "2026-12-01T00:00:00.000Z";
    await book.records.restore(Array.from({ length: 2300 }, (_, i) => ({ id: `rec_many_${i}`, collection: "expenses", source: null, createdAt: at, updatedAt: at,
      data: { date: `2026-${i < 200 ? "11" : "12"}-${String(1 + (i % 16)).padStart(2, "0")}`, amount: 0.1, merchant: `Shop ${i % 7}`, kind: "spend", category: i % 2 ? "dining" : "groceries" } })));
    const data = await month();
    expect(data.rows).toHaveLength(2100);
    expect(data.summary).toMatchObject({ spent: 210, purchases: 2100 });
    const year = await expenseScreen(book, "year", undefined, "en") as YearData;
    expect(year.spent).toBe(230);
    expect(year.months.map(m => m.spent)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 20, 210]);
    expect((year.byCategory.dining[11] * 100 + year.byCategory.groceries[11] * 100) / 100).toBe(210);
    const found = await findEntries(book, { q: "shop 3" }, "en");
    expect(found.rows).toHaveLength(200);
    expect(found.count).toBe(2300 / 7 > 328 ? 329 : 328);
    expect((await findEntries(book, { q: "shop 3", offset: 300 }, "en")).rows).toHaveLength(found.count - 300);
  });

  it("leaves out later days, unconverted amounts, income and transfers, and nets refunds", async () => {
    await add({ date: "2026-12-01", amount: 100, merchant: "A" });
    await add({ date: "2026-12-16", amount: -30, merchant: "A" });
    await add({ date: "2026-12-17", amount: 45, merchant: "Later" });
    await add({ date: "2026-12-02", amount: 999, merchant: "Abroad", currency: "EUR" });
    await add({ date: "2026-12-03", amount: 2000, merchant: "Work", kind: "income" });
    await add({ date: "2026-12-04", amount: 500, merchant: "Savings", kind: "transfer" });
    await add({ date: "2026-11-30", amount: 7, merchant: "Before" });
    const { summary, unconverted } = await month();
    expect(summary).toEqual({ spent: 70, income: 2000, refunds: 30, purchases: 1, later: 45, unconverted: 1 });
    expect(unconverted).toHaveLength(1);
  });

  it("keeps an entry in another currency in view after its month has ended", async () => {
    await add({ date: "2026-05-02", amount: 40, merchant: "Musee", currency: "EUR" });
    await add({ date: "2026-05-03", amount: 40, merchant: "Kept in the note", note: "eur" });
    expect((await month()).unconverted.map(r => r.data.merchant)).toEqual(["Kept in the note", "Musee"]);
  });

  it("follows the device's own day at midnight and at the end of a month", async () => {
    await add({ date: "2026-12-31", amount: 5, merchant: "A" });
    await add({ date: "2027-01-01", amount: 9, merchant: "B" });
    const instant = "2026-12-31T16:00:00Z";
    expect(await month(await open(ANA, instant, "Asia/Tokyo"))).toMatchObject({ today: "2027-01-01", month: "2027-01-01", summary: { spent: 9 } });
    expect(await month(await open(ANA, instant, "America/Los_Angeles"))).toMatchObject({ today: "2026-12-31", month: "2026-12-01", summary: { spent: 5, later: 0 } });
  });

  it("traces a figure back to exactly the entries it is made of", async () => {
    await add({ date: "2026-12-01", amount: 12.5, merchant: "Corner Cafe", category: "dining", card: "Visa" });
    await add({ date: "2026-12-02", amount: 4.25, merchant: "corner  cafe", card: "visa" });
    // A category that has since been removed.
    const market = await add({ date: "2026-12-03", amount: 8, merchant: "Market" });
    await database.pg.query("update public.extension_records set data = data || '{\"category\":\"gone\"}'::jsonb where id = $1", [market]);
    const cafe = await findEntries(book, { group: "shop", key: "cornercafe", from: "2026-12-01", to: "2026-12-31" }, "en");
    expect(cafe).toMatchObject({ count: 2, spent: 16.75 });
    expect(await findEntries(book, { group: "category", key: "other" }, "en")).toMatchObject({ count: 2, spent: 12.25 });
    expect(await findEntries(book, { group: "card", key: "visa" }, "en")).toMatchObject({ count: 2 });
    expect(await findEntries(book, { q: "12.5" }, "en")).toMatchObject({ count: 1 });
  });

  it("shows one person nothing of another's", async () => {
    const id = await add({ date: "2026-12-01", amount: 12, merchant: "Private" });
    const lee = await open(LEE);
    expect((await month(lee)).rows).toEqual([]);
    expect((await findEntries(lee, { q: "private" }, "en")).count).toBe(0);
    await expect(deleteEntries(lee, [id])).rejects.toThrow();
    const { undo } = await deleteEntries(book, [id]);
    await expect(undoDelete(lee, undo)).rejects.toThrow();
    await undoDelete(book, undo);
    expect(await all()).toHaveLength(1);
  });
});

describe("where the month is heading", () => {
  it("counts a rent paid on the first once, on the page and in the assistant's answer", async () => {
    for (const m of ["09", "10", "11"]) {
      await add({ date: `2026-${m}-01`, amount: 1500, merchant: "Rent" });
      await add({ date: `2026-${m}-20`, amount: 300, merchant: "Market" });
    }
    await add({ date: "2026-12-01", amount: 1500, merchant: "Rent" });
    await add({ date: "2026-12-10", amount: 200, merchant: "Market" });
    await settings({ month_budget: 1900 });
    const { forecast, before } = await month();
    expect(forecast).toEqual({ amount: 2000, basis: "usual", months: 3, known: 0 });
    expect(before).toMatchObject({ from: "2026-11-01", to: "2026-11-16", spent: 1500 });
    const tool = book.manifest.tools.find((t): t is Extract<ExtensionTool, { kind: "compute" }> => t.name === "month_status")!;
    expect((await compute(book, tool)).outputs).toMatchObject({ projected: 2000, projected_gap: 100 });
  });
});

describe("adding, deleting and undoing", () => {
  it("saves a purchase once however often it is sent", async () => {
    const first = await addEntry(book, "batch-0001", { amount: 9.5, merchant: "Cafe" });
    const again = await addEntry(book, "batch-0001", { amount: 9.5, merchant: "Cafe" });
    expect(again.id).toBe(first.id);
    expect(first.data).toMatchObject({ date: "2026-12-16", amount: 9.5, source: "manual" });
    // Corrected before trying again: the correction is what stays.
    await addEntry(book, "batch-0001", { amount: 8.5, merchant: "Cafe" });
    expect((await all()).map(r => r.amount)).toEqual([8.5]);
  });

  it("puts a deleted entry back exactly as it was, and only once", async () => {
    const { id } = await addEntry(book, "batch-0002", { amount: 30, merchant: "Dinner", paid: 90, owed: 60, category: "dining" });
    const before = await book.records.get("expenses", id);
    const { undo, count } = await deleteEntries(book, [id]);
    expect(count).toBe(1);
    expect(await all()).toEqual([]);
    await undoDelete(book, undo);
    const after = await book.records.get("expenses", id);
    expect({ ...after, updatedAt: "" }).toEqual({ ...before, updatedAt: "" });
    await expect(undoDelete(book, undo)).rejects.toThrow();
    await expect(deleteEntries(book, ["rec_missing"])).rejects.toThrow();
  });
});

describe("statements", () => {
  it("finds what is already recorded and files the rest as before, without saving anything", async () => {
    await add({ date: "2026-12-09", amount: 10, merchant: "CORNER CAFE", category: "dining" });
    await add({ date: "2026-12-10", amount: 25, merchant: "Lunch with Ana", paid: 25, owed: 0 });
    const gas = await add({ date: "2026-11-02", amount: 40, merchant: "Fuel Stop" });
    await book.records.update("expenses", gas, { category: "transport" });
    const topUp = await add({ date: "2026-11-03", amount: 40, merchant: "Wallet top-up" });
    await book.records.update("expenses", topUp, { kind: "transfer" });
    const rows = [line(1, {}), line(2, {}), line(3, { amount: 25, merchant: "NOODLE HOUSE" }), line(4, { merchant: "Fuel Stop", amount: 55 }), line(5, { merchant: "Wallet top-up", amount: 99 }), line(6, { merchant: "New place", amount: 3 })];
    const checked = await checkStatement(book, rows);
    expect(checked.map(r => r.repeat?.sure ?? null)).toEqual([true, null, false, null, null, null]);
    expect(checked.map(r => [r.kind, r.category])).toEqual([["spend", "dining"], ["spend", "dining"], ["spend", null], ["spend", "transport"], ["transfer", null], ["spend", null]]);
    expect(await all()).toHaveLength(4);
  });

  it("saves each reviewed line once, keeps the review's answers, and takes the whole import back", async () => {
    const cafe = await add({ date: "2026-11-02", amount: 4, merchant: "Corner Cafe" });
    await book.records.update("expenses", cafe, { category: "dining" });
    const rows = [line(1, { category: "gifts" }), line(2, { amount: -3, category: "dining" }), line(3, { merchant: "Work", kind: "income", amount: 900 }), line(4, { merchant: "Hotel", amount: 80, currency: "EUR", category: "travel" })];
    await saveStatement(book, batch("import-0001", rows));
    await saveStatement(book, batch("import-0001", rows));
    const saved = (await all()).filter(r => r.date === "2026-12-10");
    expect(saved).toHaveLength(4);
    expect(saved.find(r => r.amount === 10)).toMatchObject({ category: "gifts", kind: "spend", source: "statement" });
    expect(saved.find(r => r.merchant === "Work")).toMatchObject({ kind: "income", amount: 900 });
    const { imports } = await expenseScreen(book, "import", undefined, "en") as ImportData;
    expect(imports).toEqual([expect.objectContaining({ id: "import-0001", file: "december.csv", count: 4, from: "2026-12-10", to: "2026-12-10", spent: 7 })]);
    const { count, undo } = await undoImport(book, "import-0001");
    expect(count).toBe(4);
    expect(await all()).toHaveLength(1);
    await undoDelete(book, undo);
    expect(await all()).toHaveLength(5);
    await expect(undoImport(book, "import-9999")).rejects.toThrow();
  });
});

describe("currencies", () => {
  it("converts at one rate, keeps a shared cost whole, and undoes it exactly", async () => {
    await settings({ currency: "JPY" });
    const dinner = await add({ date: "2026-05-02", amount: 33.34, paid: 100, owed: 66.66, merchant: "Dinner", currency: "EUR" });
    const tiny = await add({ date: "2026-05-03", amount: 0.001, merchant: "Tiny", currency: "EUR" });
    const refund = await add({ date: "2026-05-04", amount: -12.5, merchant: "Refund", currency: "EUR" });
    await add({ date: "2026-05-04", amount: 5, merchant: "Dollars", currency: "USD" });
    const before = (await book.records.list("expenses")).map(r => [r.id, r.data] as const);
    const { ids, count } = await convertEntries(book, "EUR", 160);
    expect(count).toBe(3);
    const get = async (id: string) => (await book.records.get("expenses", id))!.data;
    expect(await get(dinner)).toMatchObject({ amount: 5334, owed: 10666, paid: 16000, currency: "JPY", original_amount: 33.34, original_currency: "EUR", original_paid: 100 });
    expect(await get(tiny)).toMatchObject({ amount: 1, currency: "JPY" });
    expect(await get(refund)).toMatchObject({ amount: -2000 });
    expect((await month(book, "2026-05-01")).summary).toMatchObject({ spent: 3335, unconverted: 1 });
    await undoConversion(book, ids);
    const filled = (data: RecordData) => Object.fromEntries(Object.entries(data).filter(([, v]) => v !== null));
    for (const [id, data] of before) expect(filled(await get(id))).toEqual(filled(data));
    await expect(convertEntries(book, "EUR", 0)).rejects.toThrow();
  });

  it("accepts a home currency an older version stored in lower case", async () => {
    await database.pg.query("update public.extension_records set data = data || '{\"currency\":\"usd\"}'::jsonb where collection = 'settings'");
    const id = await add({ date: "2026-12-02", amount: 10, merchant: "Musee", currency: "EUR" });
    expect(await month()).toMatchObject({ home: "USD", unconverted: [{ id }] });
    await book.records.update("expenses", id, { amount: 11, currency: "USD", original_amount: 10, original_currency: "EUR" });
    expect(await month()).toMatchObject({ summary: { spent: 11 }, unconverted: [] });
  });

  const seed = async () => {
    await settings({ month_budget: 1000 });
    await setLimit(book, "dining", 200);
    await book.records.insert("bills", { service: "Rent", amount: 500, cycle: "monthly", anchor: "2026-01-01", status: "active" });
    await add({ date: "2026-12-01", amount: 10, merchant: "Blank" });
    await add({ date: "2026-12-02", amount: 20, merchant: "Named", currency: "USD" });
    const yen = await add({ date: "2026-12-03", amount: 1400, merchant: "Was yen", currency: "JPY" });
    await book.records.update("expenses", yen, { amount: 9.2, currency: "USD", original_amount: 1400, original_currency: "JPY" });
    await add({ date: "2026-12-04", amount: 1500, merchant: "Still yen", currency: "JPY" });
    await add({ date: "2026-12-05", amount: 7, merchant: "Euros", currency: "EUR" });
  };

  it("converts everything on a move, keeping originals, and can be run again after an interruption", async () => {
    await seed();
    // As if the first try had stopped after one entry.
    const blank = (await book.records.list("expenses")).find(r => r.data.merchant === "Blank")!;
    await book.records.rewrite([{ record: blank, data: { ...blank.data, amount: 1500, currency: "JPY", original_amount: 10, original_currency: "USD" } }]);
    await changeHome(book, "JPY", { mode: "convert", rate: 150 });
    const data = await month();
    expect(data).toMatchObject({ home: "JPY", budget: 150000, limits: { dining: 30000 }, summary: { spent: 1500 + 3000 + 1400 + 1500, unconverted: 1 } });
    const yen = (await all()).find(r => r.merchant === "Was yen")!;
    expect(yen).toMatchObject({ amount: 1400, currency: "JPY" });
    expect(yen.original_amount).toBeUndefined();
    expect((await all()).find(r => r.merchant === "Named")).toMatchObject({ amount: 3000, original_amount: 20, original_currency: "USD" });
    // The landlord still charges dollars.
    expect((await book.records.list("bills"))[0].data).toMatchObject({ amount: 500, currency: "USD" });
  });

  it("only changes the unit when the currency was picked by mistake", async () => {
    await seed();
    await changeHome(book, "JPY", { mode: "relabel" });
    const data = await month();
    expect(data).toMatchObject({ home: "JPY", budget: 1000, limits: { dining: 200 }, summary: { unconverted: 1 } });
    expect((await all()).map(r => [r.merchant, r.amount, r.currency ?? null])).toEqual(expect.arrayContaining([["Blank", 10, null], ["Named", 20, "JPY"], ["Was yen", 1400, "JPY"], ["Still yen", 1500, "JPY"], ["Euros", 7, "EUR"]]));
    await expect(changeHome(book, "yen", { mode: "relabel" })).rejects.toThrow();
    await expect(changeHome(book, "USD", { mode: "convert", rate: -1 })).rejects.toThrow();
  });
});

describe("bills in the month", () => {
  const bill = async (data: RecordData) => (await book.records.insert("bills", { service: "Internet", amount: 60, cycle: "monthly", anchor: "2026-01-05", status: "active", ...data })).id;
  const states = async (at?: string) => (await month(book, at)).coming.map(b => [b.due, b.state]);

  it("counts a late payment the user linked for the date it paid", async () => {
    const id = await bill({});
    expect(await states()).toEqual([["2026-12-05", "open"]]);
    expect((await month()).forecast).toMatchObject({ known: 60 });
    await add({ date: "2026-12-14", amount: 60, merchant: "Bank transfer 0042", bill_id: id });
    expect(await states()).toEqual([["2026-12-05", "paid"]]);
    expect((await billOverview(book)).rows[0]).toMatchObject({ due: "2027-01-05", lastPayment: { date: "2026-12-14" } });
    // Paid a few days ahead of the next one.
    await add({ date: "2026-12-16", amount: 60, merchant: "Bank transfer 0043" });
    expect(await states("2027-01-01")).toEqual([["2027-01-05", "open"]]);
  });

  it("offers a likely entry instead of recording the payment twice", async () => {
    await bill({ service: "Northwind Internet" });
    const id = await add({ date: "2026-12-07", amount: 61.5, merchant: "NORTHWIND" });
    const { coming, forecast } = await month();
    expect(coming[0]).toMatchObject({ state: "open", maybe: { id } });
    expect(forecast?.known).toBe(0);
  });

  it("skips one date and leaves the next one due", async () => {
    const id = await bill({});
    await book.records.update("bills", id, { skipped: "2026-12-05" });
    expect(await states()).toEqual([["2026-12-05", "skipped"]]);
    expect(await states("2027-01-01")).toEqual([["2027-01-05", "open"]]);
    expect((await billOverview(book)).rows[0].due).toBe("2027-01-05");
  });

  it("shows every date of a weekly bill and no next payment for an ended one", async () => {
    const id = await bill({ cycle: "weekly", anchor: "2026-12-02" });
    const { coming } = await month();
    expect(coming.map(b => [b.due, b.payable])).toEqual([["2026-12-02", true], ["2026-12-09", true], ["2026-12-16", true], ["2026-12-23", false], ["2026-12-30", false]]);
    await book.records.update("bills", id, { status: "ended" });
    expect((await month()).coming).toEqual([]);
    expect((await billOverview(book)).rows[0].due).toBeNull();
  });
});

describe("limits, screens and views", () => {
  it("keeps one limit per category, also where an older version left two", async () => {
    for (const monthly of [100, 150]) await book.records.insert("budgets", { category: "dining", monthly });
    await setLimit(book, "dining", 300);
    expect((await book.records.list("budgets")).map(r => r.data.monthly)).toEqual([300]);
    expect((await month()).limits).toEqual({ dining: 300 });
    await setLimit(book, "dining", null);
    expect(await book.records.list("budgets")).toEqual([]);
  });

  it("works out usual spending from whole earlier months", async () => {
    for (const [date, amount] of [["2026-10-20", 90], ["2026-11-03", 100], ["2026-11-20", 50], ["2026-12-01", 20]] as const) await add({ date, amount, merchant: "Market", category: "groceries" });
    const data = await expenseScreen(book, "budgets", undefined, "en") as BudgetsData;
    expect(data).toMatchObject({ months: 1, usual: { groceries: 150 }, usualTotal: 150, spent: { groceries: 20 }, alerts: null });
  });

  it("shows only what works without mail or an assistant, in all five views", async () => {
    for (const view of ["month", "report", "sources", "budgets"]) expect((await resolveView(book, view, "ja")).blocks.map(b => b.type)).toEqual(["expenses"]);
    expect((await resolveView(book, "bills", "zh-CN")).blocks.map(b => b.type)).toEqual(["bills"]);
    const assisted = { ...book, manifest: { ...book.manifest, skill: "Log purchases." } } as ExtensionContext;
    expect((await resolveView(assisted, "sources", "en")).blocks.map(b => b.type)).toEqual(expect.arrayContaining(["expenses", "mail", "suggestSenders"]));
  });
});
