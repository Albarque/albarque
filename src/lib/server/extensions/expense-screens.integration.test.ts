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
    const status = expensesExtension.tools.find(t => t.name === "month_status") as Extract<ExtensionTool, { kind: "compute" }>;
    expect(await compute(book, status)).toMatchObject({ ok: true, outputs: { spent_month: 210, count: 2100, last_30_days: 210 } });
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

  it("takes a long import back whole or not at all", async () => {
    const at = "2026-12-16T03:00:00.000Z", source = { kind: "import", import: "import-long", file: "year.csv", at };
    await book.records.restore(Array.from({ length: 450 }, (_, i) => ({ id: `rec_long_${i}`, collection: "expenses", source, createdAt: at, updatedAt: at,
      data: { date: i ? "2026-12-10" : "2026-01-01", amount: 1, merchant: "Shop", kind: "spend" } })));
    await add({ date: "2026-12-11", amount: 5, merchant: "Mine" });
    const count = async () => Number((await database.pg.query<{ n: number }>("select count(*) as n from public.extension_records where collection = 'expenses'")).rows[0].n);
    await database.pg.exec(`create function public.refuse_delete() returns trigger language plpgsql as $$ begin raise exception 'no'; end $$;
      create trigger refuse_delete before delete on public.extension_records for each row when (old.id = 'rec_long_0') execute function public.refuse_delete();`);
    try {
      await expect(undoImport(book, "import-long")).rejects.toThrow();
    } finally { await database.pg.exec("drop trigger refuse_delete on public.extension_records; drop function public.refuse_delete();"); }
    expect(await count()).toBe(451);
    const removed = await undoImport(book, "import-long");
    expect(removed.count).toBe(450);
    expect(await count()).toBe(1);
    expect(await undoDelete(book, removed.undo)).toEqual({ count: 450 });
    expect(await count()).toBe(451);
  });
});

describe("the same lines again", () => {
  it("recognises lines the user filed another way than the file suggested", async () => {
    await saveStatement(book, batch("import-again1", [line(2, { merchant: "J Smith", amount: 900, kind: "income" }), line(3, { merchant: "Shoe store", amount: -60, category: "shopping" }), line(4, { merchant: "City water", amount: 31 })]));
    const checked = await checkStatement(book, [line(2, { merchant: "J Smith", amount: 900, unsure: true }), line(3, { merchant: "Shoe store", amount: 60, kind: "income" }), line(4, { merchant: "City water", amount: 31 })]);
    expect(checked.map(r => r.repeat?.merchant)).toEqual(["J Smith", "Shoe store", "City water"]);
  });

  it("doesn't take the first days of a statement for the last days of the one before", async () => {
    const fares = (...days: number[]) => days.map(day => line(day, { merchant: "Metro", amount: 3.2, date: `2026-12-${String(day).padStart(2, "0")}` }));
    await saveStatement(book, batch("import-fares1", fares(8, 9, 10, 11)));
    expect((await checkStatement(book, fares(11, 12, 13, 14))).map(r => r.repeat?.date ?? null)).toEqual(["2026-12-11", null, null, null]);
  });

  it("leaves the currency out only where it is the home currency as the line is saved", async () => {
    await add({ date: "2026-12-10", amount: 4.5, merchant: "Cafe" });
    expect((await checkStatement(book, [line(2, { merchant: "Cafe", amount: 4.5, currency: "USD" })]))[0].repeat).toMatchObject({ sure: true });
    await saveStatement(book, batch("import-home1", [line(2, { merchant: "Bar", currency: "USD" })]));
    await settings({ currency: "JPY" });
    await saveStatement(book, batch("import-home1", [line(3, { merchant: "Kiosk", currency: "USD" })]));
    expect((await all()).filter(r => r.merchant !== "Cafe").map(r => [r.merchant, r.currency ?? null]).sort()).toEqual([["Bar", null], ["Kiosk", "USD"]]);
  });

  it("keeps what was changed or deleted between two tries to save them", async () => {
    await book.records.insert("category_rules", { match: "amazon", value: "shopping" }, { key: "rule:amazon" });
    const rows = [line(2, { merchant: "Cafe", category: "dining" }), line(3, { merchant: "Kiosk", amount: 3 }), line(4, { merchant: "Amazon", amount: 20, category: "gifts" })];
    await saveStatement(book, batch("import-lost1", rows));
    const id = async (name: string) => (await book.records.list("expenses")).find(r => r.data.merchant === name)!.id;
    await book.records.update("expenses", await id("Cafe"), { category: "gifts" });
    await deleteEntries(book, [await id("Kiosk")]);
    await saveStatement(book, batch("import-lost1", rows));
    expect((await all()).map(r => [r.merchant, r.category]).sort()).toEqual([["Amazon", "gifts"], ["Cafe", "gifts"]]);
    expect((await checkStatement(await open(), [line(9, { merchant: "Cafe" })]))[0].category).toBe("gifts");
    // A save that stopped between adding a line and filing it is finished.
    await database.pg.query(`update public.extension_records set data = data || '{"category":"shopping"}', updated_at = created_at where data->>'merchant' = 'Amazon'`);
    await saveStatement(book, batch("import-lost1", rows));
    expect((await all()).find(r => r.merchant === "Amazon")).toMatchObject({ category: "gifts" });
  });
});

describe("answers given in the review", () => {
  it("leaves a line without a category when that was chosen, although its shop is remembered", async () => {
    await book.records.insert("category_rules", { match: "amazon", value: "shopping" }, { key: "rule:amazon" });
    expect((await checkStatement(book, [line(2, { merchant: "Amazon" })]))[0].category).toBe("shopping");
    await saveStatement(book, batch("import-none1", [line(2, { merchant: "Amazon" }), line(3, { merchant: "Amazon", amount: 11, category: "shopping" })]));
    expect((await all()).map(r => [r.amount, r.category ?? null]).sort()).toEqual([[10, null], [11, "shopping"]]);
    // It is still remembered for the next statement.
    expect((await checkStatement(await open(), [line(2, { merchant: "Amazon" })]))[0].category).toBe("shopping");
  });

  it("saves a refund from a shop whose payments are remembered as income", async () => {
    await book.records.insert("category_rules", { match: "marketplace", value: "income", field: "kind" }, { key: "rule:kind:marketplace" });
    const rows = [line(2, { merchant: "Marketplace", amount: -10 }), line(3, { merchant: "Cafe" })];
    expect((await checkStatement(book, rows)).map(r => r.kind)).toEqual(["spend", "spend"]);
    await saveStatement(book, batch("import-back1", rows));
    expect((await all()).map(r => [r.merchant, r.amount, r.kind]).sort()).toEqual([["Cafe", 10, "spend"], ["Marketplace", -10, "spend"]]);
  });

  it("counts only entries changed after they were saved as edited, however long the review took", async () => {
    await saveStatement(book, batch("import-slow1", [line(2, {}), line(3, { amount: 11 })]));
    expect((await expenseScreen(book, "import", undefined, "en") as ImportData).imports).toMatchObject([{ count: 2, edited: 0 }]);
    await database.pg.query("update public.extension_records set updated_at = created_at + interval '1 hour' where data->>'amount' = '11'");
    expect((await expenseScreen(book, "import", undefined, "en") as ImportData).imports).toMatchObject([{ count: 2, edited: 1 }]);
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
    // What it had been converted to stays on record, for a move back.
    expect(yen).toMatchObject({ amount: 1400, currency: "JPY", original_amount: 9.2, original_currency: "USD" });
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
  });

  it("puts everything back when a wrong unit is changed back, also what was waiting in that unit", async () => {
    await settings({ currency: "USD" });
    await add({ date: "2026-12-10", amount: 1, merchant: "Dollars" }); await add({ date: "2026-12-10", amount: 100, merchant: "Euros", currency: "EUR" });
    const note = await add({ date: "2026-12-10", amount: 50, merchant: "Old euros", note: "EUR" });
    expect((await month()).summary).toMatchObject({ spent: 1, unconverted: 2 });
    await changeHome(book, "EUR", { mode: "relabel" });
    expect((await month(await open())).summary).toMatchObject({ spent: 151, unconverted: 0 });
    await changeHome(await open(), "USD", { mode: "relabel" });
    const back = await open();
    expect((await month(back)).summary).toMatchObject({ spent: 1, unconverted: 2 });
    expect(await all(back)).toEqual(expect.arrayContaining([expect.objectContaining({ merchant: "Euros", amount: 100, currency: "EUR" }), expect.objectContaining({ merchant: "Old euros", amount: 50, currency: "EUR" })]));
    expect((await all(back)).some(r => r.original_currency)).toBe(false);
    // An amount corrected while it counted is what gets converted and kept as the original.
    await changeHome(back, "EUR", { mode: "relabel" });
    const euros = await open();
    await euros.records.update("expenses", note, { amount: 60 });
    await changeHome(euros, "USD", { mode: "convert", rate: 2 });
    expect((await all(await open())).find(r => r.merchant === "Old euros")).toMatchObject({ amount: 120, currency: "USD", original_amount: 60, original_currency: "EUR" });
  });

  it("keeps an entry's own currency through a wrong unit and back, also when it had been converted or was edited", async () => {
    const id = await add({ date: "2026-12-10", amount: 100, merchant: "Hotel", currency: "EUR" });
    await convertEntries(book, "EUR", 1.1);
    const euros = await add({ date: "2026-12-11", amount: 40, merchant: "Museum", currency: "EUR" });
    await changeHome(book, "EUR", { mode: "relabel" });
    // What the editor saves when the amount is corrected while euros are the home currency.
    await (await open()).records.update("expenses", euros, { amount: 50, paid: null, owed: null, currency: null });
    expect((await month(await open())).summary).toMatchObject({ spent: 150, unconverted: 0 });
    await changeHome(await open(), "USD", { mode: "relabel" });
    const back = await open();
    expect((await month(back)).summary).toMatchObject({ spent: 110, unconverted: 1 });
    expect((await back.records.get("expenses", id))!.data).toMatchObject({ amount: 110, currency: "USD", original_amount: 100, original_currency: "EUR" });
    expect((await back.records.get("expenses", euros))!.data).toMatchObject({ amount: 50, currency: "EUR" });
    // An older version left the currency empty and the original as it was.
    await changeHome(back, "EUR", { mode: "relabel" });
    const older = await open(), record = (await older.records.get("expenses", euros))!;
    await older.records.rewrite([{ record, data: { ...record.data, amount: 60, currency: null } }]);
    await changeHome(await open(), "USD", { mode: "relabel" });
    expect((await (await open()).records.get("expenses", euros))!.data).toMatchObject({ amount: 60, currency: "EUR" });
  });

  describe("a wrong unit changed back", () => {
    const money = (data: RecordData) => Object.fromEntries(["amount", "currency", "paid", "owed", "original_amount", "original_currency", "original_paid"].filter(k => data[k] != null).map(k => [k, data[k]]));
    const by = async () => Object.fromEntries((await all(await open())).map(r => [String(r.merchant), money(r)]));
    const relabel = async (to: string) => changeHome(await open(), to, { mode: "relabel" });
    const book3 = async () => {
      const hotel = await add({ date: "2026-12-02", amount: 100, merchant: "Hotel", currency: "EUR" });
      await book.records.update("expenses", hotel, { amount: 113.7, currency: "USD", original_amount: 100, original_currency: "EUR" });
      const dinner = await add({ date: "2026-12-03", amount: 25, paid: 100, owed: 75, merchant: "Dinner", currency: "EUR" });
      // The total on the card statement, and two of the others have paid since.
      await book.records.update("expenses", dinner, { amount: 28.09, paid: 112.35, currency: "USD", original_amount: 25, original_currency: "EUR" });
      await book.records.update("expenses", dinner, { owed: 28.1 });
      await add({ date: "2026-12-04", amount: 40, merchant: "Waiting", currency: "EUR" });
      await add({ date: "2026-12-05", amount: 10, merchant: "Shared waiting", paid: 30, owed: 20, currency: "EUR" });
      await add({ date: "2026-12-06", amount: 7, merchant: "Blank" });
      await add({ date: "2026-12-07", amount: 8, paid: 16, owed: 8, merchant: "Dollars", currency: "USD" });
      await add({ date: "2026-12-08", amount: 9, merchant: "Pounds", currency: "GBP" });
      return { hotel, dinner };
    };

    it("restores what a card charged, what was waiting and what was never foreign, also for shared costs", async () => {
      await book3();
      const before = await by(), { summary } = await month();
      expect(before.Hotel).toEqual({ amount: 113.7, currency: "USD", original_amount: 100, original_currency: "EUR" });
      expect(before.Dinner).toEqual({ amount: 28.09, paid: 112.35, owed: 28.1, currency: "USD", original_amount: 25, original_currency: "EUR", original_paid: 100 });
      for (let round = 0; round < 2; round++) {
        await relabel("EUR");
        expect(await by()).toMatchObject({ Hotel: { amount: 100, currency: "EUR" }, Dinner: { amount: 25, paid: 100 }, Waiting: { amount: 40, currency: "EUR" }, Dollars: { amount: 8, currency: "EUR" } });
        expect((await month(await open())).summary).toMatchObject({ spent: 190, unconverted: 1 });
        await relabel("USD");
        expect(await by()).toEqual(before);
        expect((await month(await open())).summary).toEqual(summary);
      }
    });

    it("gives the same book by way of a second wrong unit as without one", async () => {
      await book3();
      await relabel("EUR"); await relabel("GBP");
      const round = await by(), { summary } = await month(await open());
      expect(round.Hotel).toEqual({ amount: 113.7, currency: "GBP", original_amount: 100, original_currency: "EUR" });
      expect(round.Waiting).toEqual({ amount: 40, currency: "EUR" });
      expect(summary).toMatchObject({ unconverted: 2 });
      await relabel("USD");
      expect((await by()).Hotel).toEqual({ amount: 113.7, currency: "USD", original_amount: 100, original_currency: "EUR" });
    });

    it("keeps what was changed while the wrong unit was set", async () => {
      const { hotel, dinner } = await book3();
      await relabel("EUR");
      const euros = await open();
      await euros.records.update("expenses", hotel, { amount: 120, paid: null, owed: null, currency: null });
      await euros.records.update("expenses", dinner, { note: "With Kim", owed: 0 });
      await relabel("USD");
      // A corrected amount is known in euros only. What the card charged still stands for the dinner.
      expect(await by()).toMatchObject({ Hotel: { amount: 120, currency: "EUR" }, Dinner: { amount: 28.09, paid: 112.35, owed: 0, currency: "USD", original_amount: 25, original_paid: 100 } });
      expect((await (await open()).records.get("expenses", dinner))!.data.note).toBe("With Kim");
      expect((await by()).Hotel).not.toHaveProperty("original_currency");
    });

    it("keeps a book that had moved together when its old currency is picked by mistake", async () => {
      await add({ date: "2026-12-02", amount: 10, merchant: "Old" });
      await changeHome(book, "EUR", { mode: "convert", rate: 0.9 });
      await add({ date: "2026-12-03", amount: 5, merchant: "New" }, await open());
      await relabel("USD");
      await relabel("EUR");
      expect((await month(await open())).summary).toMatchObject({ spent: 14, unconverted: 0 });
      expect((await by()).Old).toEqual({ amount: 9, currency: "EUR", original_amount: 10, original_currency: "USD" });
    });

    it("forgets what an entry came to once its conversion was undone", async () => {
      const { hotel } = await book3();
      await relabel("EUR"); await relabel("USD");
      await undoConversion(await open(), [hotel]);
      await relabel("EUR"); await relabel("USD");
      expect((await by()).Hotel).toEqual({ amount: 100, currency: "EUR" });
    });
  });

  it("doesn't call an entry edited because the home currency changed", async () => {
    await saveStatement(book, { import: "5f1c7c1e-0000-4000-8000-000000000001", file: "bank.csv", at: "2026-12-10T09:00:00.000Z", rows: [{ line: 2, date: "2026-12-01", amount: 10, merchant: "A" }, { line: 3, date: "2026-12-02", amount: 20, merchant: "B" }] } as never);
    await database.pg.query("update public.extension_records set created_at = created_at - interval '2 days', updated_at = updated_at - interval '2 days' where collection = 'expenses'");
    const edited = async () => (await expenseScreen(await open(), "import" as never, undefined, "en") as { imports: { count: number; edited: number }[] }).imports.map(i => [i.count, i.edited]);
    expect(await edited()).toEqual([[2, 0]]);
    await changeHome(book, "EUR", { mode: "convert", rate: 0.9 });
    expect(await edited()).toEqual([[2, 0]]);
    const c = await open(), [first] = await c.records.list("expenses");
    await c.records.update("expenses", first.id, { note: "Mine" });
    expect(await edited()).toEqual([[2, 1]]);
  });

  it("writes a change of unit in one go, so a change cut short doesn't mark what it had done as foreign", async () => {
    await add({ date: "2026-12-10", amount: 20, merchant: "A", currency: "USD" }); await add({ date: "2026-12-10", amount: 5, merchant: "B" });
    const c = await open(), rewrite = c.records.rewrite.bind(c.records);
    let calls = 0;
    c.records.rewrite = async changes => { calls++; expect(changes.some(x => x.record.collection === "settings")).toBe(true); await rewrite(changes); };
    await changeHome(c, "EUR", { mode: "relabel" });
    expect(calls).toBe(1);
    await changeHome(await open(), "USD", { mode: "relabel" });
    expect((await month(await open())).summary).toMatchObject({ spent: 25, unconverted: 0 });
  });

  /** Many entries, one of which the database refuses to change while `work` runs. */
  const refusing = async (count: number, currency: string, work: () => Promise<unknown>) => {
    const at = "2026-12-01T00:00:00.000Z";
    await book.records.restore(Array.from({ length: count }, (_, i) => ({ id: `rec_long_${String(i).padStart(3, "0")}`, collection: "expenses", source: null, createdAt: at, updatedAt: at,
      data: { date: "2026-12-10", amount: 1, merchant: "Shop", currency } })));
    await database.pg.exec(`create function public.refuse_update() returns trigger language plpgsql as $$ begin raise exception 'no'; end $$;
      create trigger refuse_update before update on public.extension_records for each row when (old.id = 'rec_long_${count - 1}') execute function public.refuse_update();`);
    try { await expect(work()).rejects.toThrow(); }
    finally { await database.pg.exec("drop trigger refuse_update on public.extension_records; drop function public.refuse_update();"); }
  };

  it("changes the unit of a long book whole or not at all", async () => {
    await refusing(300, "USD", () => changeHome(book, "EUR", { mode: "relabel" }));
    expect((await month(await open()))).toMatchObject({ home: "USD", summary: { spent: 300, unconverted: 0 } });
    await changeHome(await open(), "EUR", { mode: "relabel" });
    expect((await month(await open()))).toMatchObject({ home: "EUR", summary: { spent: 300, unconverted: 0 } });
    await changeHome(await open(), "USD", { mode: "relabel" });
    expect((await month(await open()))).toMatchObject({ home: "USD", summary: { spent: 300, unconverted: 0 } });
  });

  it("converts a long book on a move whole or not at all, with what was waiting in the new currency", async () => {
    await add({ date: "2026-12-10", amount: 5, merchant: "Waiting", currency: "EUR" });
    await refusing(300, "USD", () => changeHome(book, "EUR", { mode: "convert", rate: 2 }));
    expect((await month(await open()))).toMatchObject({ home: "USD", summary: { spent: 300, unconverted: 1 } });
    expect((await all()).some(r => r.original_currency)).toBe(false);
    await changeHome(await open(), "EUR", { mode: "convert", rate: 2 });
    expect((await month(await open()))).toMatchObject({ home: "EUR", summary: { spent: 605, unconverted: 0 } });
  });

  it("converts many entries at one rate whole or not at all, so Undo takes all of them back", async () => {
    await refusing(300, "EUR", () => convertEntries(book, "EUR", 2));
    expect((await month()).summary).toMatchObject({ spent: 0, unconverted: 300 });
    const { ids, count } = await convertEntries(book, "EUR", 1.1);
    expect(count).toBe(300);
    await undoConversion(book, ids);
    expect((await month()).summary).toMatchObject({ spent: 0, unconverted: 300 });
  });

  it("undoes a conversion after the cost was shared or split anew, with shares that add up", async () => {
    const id = await add({ date: "2026-12-10", amount: 100, merchant: "Dinner", currency: "EUR" });
    const shares = async () => { const { amount, paid, owed, currency } = (await book.records.get("expenses", id))!.data; return [amount, paid ?? null, owed ?? null, currency]; };
    await convertEntries(book, "EUR", 1.1);
    await book.records.update("expenses", id, { amount: 55, paid: 110, owed: 55, currency: null });
    await undoConversion(book, [id]);
    expect(await shares()).toEqual([50, 100, 50, "EUR"]);
    await convertEntries(book, "EUR", 1.1);
    await book.records.update("expenses", id, { amount: 110, paid: null, owed: null });
    await undoConversion(book, [id]);
    expect(await shares()).toEqual([100, null, null, "EUR"]);
    // An older version didn't bring the original in line with the split.
    await convertEntries(book, "EUR", 1.1);
    const record = (await book.records.get("expenses", id))!;
    await book.records.rewrite([{ record, data: { ...record.data, amount: 55, paid: 110, owed: 55 } }]);
    await undoConversion(book, [id]);
    expect(await shares()).toEqual([100, null, null, "EUR"]);
  });

  it("keeps a correction made after a conversion when the currency changes back", async () => {
    const id = await add({ date: "2026-12-10", amount: 10, merchant: "Shop" });
    await changeHome(book, "JPY", { mode: "convert", rate: 150 });
    const yen = await open();
    expect((await yen.records.get("expenses", id))!.data).toMatchObject({ amount: 1500, original_amount: 10 });
    await yen.records.update("expenses", id, { note: "Lamp" });
    expect((await yen.records.get("expenses", id))!.data).toMatchObject({ amount: 1500, original_amount: 10 });
    await yen.records.update("expenses", id, { amount: 3000, paid: null, owed: null, currency: null });
    await changeHome(yen, "USD", { mode: "convert", rate: 0.0067 });
    expect((await (await open()).records.get("expenses", id))!.data).toMatchObject({ amount: 20.1, currency: "USD", original_amount: 3000, original_currency: "JPY" });
  });

  it("keeps what is owed when an old entry that only says so is converted and put back", async () => {
    const id = await add({ date: "2026-12-10", amount: 30, owed: 60, merchant: "Dinner", currency: "EUR" });
    await convertEntries(book, "EUR", 2);
    await undoConversion(book, [id]);
    expect((await book.records.get("expenses", id))!.data).toMatchObject({ amount: 30, paid: 90, owed: 60, currency: "EUR" });
    await book.records.update("expenses", id, { amount: 60, currency: "USD", original_amount: 30, original_currency: "EUR" });
    expect((await book.records.get("expenses", id))!.data).toMatchObject({ amount: 60, paid: 180, owed: 120, original_paid: 90 });
  });

  it("keeps what has been paid back when a shared cost is converted and put back", async () => {
    const id = await add({ date: "2026-12-10", amount: 25, paid: 100, owed: 30, merchant: "Dinner", currency: "EUR" });
    const shares = async () => { const { amount, paid, owed } = (await book.records.get("expenses", id))!.data; return [amount, paid, owed]; };
    await convertEntries(book, "EUR", 1.1);
    expect(await shares()).toEqual([27.5, 110, 33]);
    await undoConversion(book, [id]);
    expect(await shares()).toEqual([25, 100, 30]);
    await convertEntries(book, "EUR", 1.1);
    await book.records.update("expenses", id, { owed: 0 });
    await undoConversion(book, [id]);
    expect(await shares()).toEqual([25, 100, 0]);
    // Written down one by one from the card statement, as the total.
    await book.records.update("expenses", id, { amount: 28, paid: 112, currency: "USD", original_amount: 25, original_currency: "EUR" });
    expect(await shares()).toEqual([28, 112, 0]);
  });

  it("keeps what a card charged when the home currency becomes the one of the purchase, and back", async () => {
    const id = await add({ date: "2026-12-10", amount: 100, merchant: "Hotel", currency: "EUR" });
    await convertEntries(book, "EUR", 1.137);
    await changeHome(book, "EUR", { mode: "convert", rate: 0.9 });
    const euros = await open();
    expect((await euros.records.get("expenses", id))!.data).toMatchObject({ amount: 100, currency: "EUR", original_amount: 113.7, original_currency: "USD" });
    await changeHome(euros, "USD", { mode: "convert", rate: 1.2 });
    expect((await (await open()).records.get("expenses", id))!.data).toMatchObject({ amount: 113.7, currency: "USD" });
  });

  it("finds an old entry's currency in its note however it is written", async () => {
    const id = await add({ date: "2026-12-10", amount: 9, merchant: "Cafe", note: "Eur" });
    expect((await month()).unconverted).toMatchObject([{ id }]);
  });

  it("names the bills a change of unit would change", async () => {
    await book.records.insert("bills", { service: "Rent", amount: 500, cycle: "monthly", anchor: "2026-01-01", status: "active" });
    await book.records.insert("bills", { service: "Hosting", amount: 15, currency: "EUR", cycle: "monthly", anchor: "2026-01-01", status: "active" });
    expect((await expenseScreen(book, "budgets", undefined, "en") as BudgetsData).bills).toEqual(["Rent"]);
  });

  it("refuses a currency or a rate that isn't one", async () => {
    await settings({ currency: "JPY" });
    await expect(changeHome(book, "yen", { mode: "relabel" })).rejects.toThrow();
    await expect(changeHome(book, "USD", { mode: "convert", rate: -1 })).rejects.toThrow();
  });
});

describe("bills in the month", () => {
  /** `added` is the day the bill was added. */
  const bill = async (data: RecordData, added = "2026-01-01") => {
    const { id } = await book.records.insert("bills", { service: "Internet", amount: 60, cycle: "monthly", anchor: "2026-01-05", status: "active", ...data });
    await database.pg.query("update public.extension_records set created_at = $1 where id = $2", [`${added}T03:00:00Z`, id]);
    return id;
  };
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

  it("keeps the date a payment was recorded for, also after the bill's day is corrected", async () => {
    const id = await bill({ anchor: "2026-12-05" });
    const entry = await add({ date: "2026-12-05", amount: 60, merchant: "Internet", bill_id: id, bill_due: "2026-12-05" });
    await book.records.update("bills", id, { anchor: "2026-12-10" });
    expect(await states()).toEqual([["2026-12-10", "paid"]]);
    // Late for November and nearer to December: it is what the user said it was.
    await book.records.update("bills", id, { anchor: "2026-11-05" });
    await book.records.update("expenses", entry, { date: "2026-12-02", bill_due: "2026-11-05" });
    expect(await states()).toEqual([["2026-12-05", "open"]]);
    expect(await states("2026-11-01")).toEqual([["2026-11-05", "paid"]]);
    // Without its bill the date means nothing.
    await book.records.update("expenses", entry, { bill_id: null });
    expect(await add({ date: "2026-12-02", amount: 1, merchant: "X", bill_due: "2026-12-05" })).toBeTruthy();
    expect((await all()).every(data => data.bill_due == null)).toBe(true);
  });

  it("asks about an entry under the bill's name when the price went up, before one that only costs the same", async () => {
    await bill({ service: "Gym", anchor: "2026-12-05" });
    await bill({ service: "Netflix", anchor: "2026-12-05" });
    const netflix = await add({ date: "2026-12-05", amount: 60, merchant: "Netflix" }), gym = await add({ date: "2026-12-06", amount: 95, merchant: "Gym" });
    const { coming } = await month();
    expect(Object.fromEntries(coming.map(b => [b.name, b.maybe?.id ?? b.entry]))).toEqual({ Gym: gym, Netflix: netflix });
  });

  it("says when one of the entries may have paid last month's open payment", async () => {
    await bill({ service: "Northwind Internet", anchor: "2026-11-28" });
    await add({ date: "2026-12-01", amount: 61, merchant: "NORTHWIND" });
    expect((await month()).coming).toMatchObject([{ due: "2026-12-28", earlier: "2026-11-28", earlierAsked: true }]);
  });

  it("doesn't let a payment from before a bill was added hide an early one made since", async () => {
    const rent = await bill({ service: "Rent", amount: 900, anchor: "2026-12-28" }, "2026-12-01");
    await add({ date: "2026-11-01", amount: 900, merchant: "Rent", bill_id: rent });
    await add({ date: "2026-12-02", amount: 900, merchant: "Rent", bill_id: rent });
    expect(await states()).toEqual([["2026-12-28", "paid"]]);
  });

  it("doesn't call a paid date missed when last month's late payment was recorded after it", async () => {
    const id = await bill({ anchor: "2026-01-10", remind_days: 3 });
    const early = await add({ date: "2026-12-05", amount: 60, merchant: "Internet", bill_id: id, bill_due: "2026-12-10" });
    await add({ date: "2026-12-08", amount: 60, merchant: "Internet", bill_id: id, bill_due: "2026-11-10" });
    const overview = async () => billOverview(await open(ANA, "2026-12-12T03:00:00Z"));
    const { rows, dates } = await overview();
    expect(dates[id]).toMatchObject({ open: [], earlier: [] });
    expect(rows[0]).toMatchObject({ due: "2027-01-10", lastPayment: { date: "2026-12-08" } });
    expect(rows[0].missed).toBeUndefined();
    await deleteEntries(book, [early]);
    expect((await overview()).rows[0].missed).toBe("2026-12-10");
  });

  it("skips one date and leaves the next one due", async () => {
    const id = await bill({});
    await book.records.update("bills", id, { skipped: "2026-12-05" });
    expect(await states()).toEqual([["2026-12-05", "skipped"]]);
    expect(await states("2027-01-01")).toEqual([["2027-01-05", "open"]]);
    expect((await billOverview(book)).rows[0].due).toBe("2027-01-05");
  });

  /** What This month and Recurring bills each say about the same bills on a day. */
  const both = async (day: string, at?: string) => {
    const c = await open(ANA, `${day}T03:00:00Z`), screen = await month(c, at), overview = await billOverview(c);
    return { month: screen.coming.map(b => [b.due, b.state]), known: screen.forecast?.known, next: overview.rows.map(r => r.due), open: Object.values(overview.dates).flatMap(d => d.open) };
  };

  it("counts a payment made weeks ahead for the date it paid, on both tabs", async () => {
    const insurance = await bill({ service: "Insurance", amount: 600, cycle: "yearly", anchor: "2027-01-10" });
    const rent = await bill({ service: "Rent", amount: 100, anchor: "2026-12-05", skipped: "2026-12-05" });
    await add({ date: "2026-12-20", amount: 600, merchant: "Bank transfer 1", bill_id: insurance });
    await add({ date: "2026-12-22", amount: 100, merchant: "Bank transfer 2", bill_id: rent });
    expect(await both("2027-01-08")).toEqual({ month: [["2027-01-05", "paid"], ["2027-01-10", "paid"]], known: 0, next: ["2027-02-05", "2028-01-10"], open: [] });
    // Half a year ahead or behind is still nearest to its own date.
    await database.pg.query("delete from public.extension_records where collection = 'expenses'");
    await add({ date: "2026-07-20", amount: 600, merchant: "Bank transfer 3", bill_id: insurance });
    expect((await both("2027-01-08")).month).toEqual([["2027-01-05", "open"], ["2027-01-10", "paid"]]);
  });

  it("leaves the first payment of a new bill open when a payment from before it was added is linked", async () => {
    const rent = await bill({ service: "Rent", amount: 900, anchor: "2027-01-05" }, "2026-12-30");
    await add({ date: "2026-12-05", amount: 900, merchant: "Bank transfer 1", bill_id: rent });
    expect((await both("2026-12-30")).next).toEqual(["2027-01-05"]);
    expect(await both("2027-01-03")).toMatchObject({ month: [["2027-01-05", "open"]], known: 900, next: ["2027-01-05"], open: ["2027-01-05"] });
  });

  it("counts a payment made right after adding a bill for its first date, however early", async () => {
    const rent = await bill({ service: "Rent", amount: 1450, anchor: "2026-12-28" }, "2026-12-01");
    await add({ date: "2026-12-01", amount: 1450, merchant: "Rent", bill_id: rent });
    expect(await both("2026-12-01")).toEqual({ month: [["2026-12-28", "paid"]], known: 0, next: ["2027-01-28"], open: [] });
    // Moving the first date of a bill that has been paid before doesn't turn its last payment into the next one.
    await book.records.update("bills", rent, { anchor: "2027-01-20" });
    await add({ date: "2026-11-28", amount: 1450, merchant: "Rent", bill_id: rent });
    expect((await both("2027-01-10")).month).toEqual([["2027-01-20", "open"]]);
  });

  it("settles a bill with a payment that still waits to be converted, without counting its amount", async () => {
    const id = await bill({ service: "Netflix", amount: 1490, currency: "JPY" });
    const entry = await add({ date: "2026-12-05", amount: 1490, currency: "JPY", merchant: "Bank transfer" });
    expect((await month()).coming).toMatchObject([{ state: "open", maybe: { id: entry } }]);
    await book.records.update("expenses", entry, { bill_id: id });
    expect((await month()).coming).toMatchObject([{ state: "paid", entry }]);
    const overview = await billOverview(book);
    expect(overview).toMatchObject({ rows: [{ due: "2027-01-05" }], charges: [], dates: { [id]: { open: [], paid: ["2026-12-05"] } } });
    expect(overview.rows[0].lastPayment).toBeUndefined();
  });

  it("asks about an entry with the bill's name when its cost in the bill's currency isn't known", async () => {
    await bill({ service: "Netflix", amount: 1490, currency: "JPY" });
    const entry = await add({ date: "2026-12-05", amount: 9.6, merchant: "Netflix" });
    expect((await month()).coming).toMatchObject([{ state: "open", maybe: { id: entry } }]);
  });

  it("asks about the entry of the same week for a weekly bill, and only one that would settle that date", async () => {
    await bill({ service: "Lessons", amount: 20, cycle: "weekly", anchor: "2026-12-04" });
    const first = await add({ date: "2026-12-04", amount: 20, merchant: "Hall" }), second = await add({ date: "2026-12-11", amount: 20, merchant: "Hall" });
    const { coming, forecast } = await month();
    expect(coming.map(b => [b.due, b.maybe?.id])).toEqual([["2026-12-04", first], ["2026-12-11", second], ["2026-12-18", undefined], ["2026-12-25", undefined]]);
    expect(forecast).toMatchObject({ known: 40 });
  });

  it("keeps last month's open payment in view, and doesn't let it be skipped with a later one", async () => {
    const id = await bill({ anchor: "2026-01-28" }, "2026-12-01");
    const c = await open(ANA, "2027-01-02T03:00:00Z");
    // November was before the bill was added.
    expect((await billOverview(await open(ANA, "2026-12-29T03:00:00Z"))).dates[id]).toMatchObject({ earlier: [], open: ["2026-12-28"] });
    expect((await billOverview(c)).dates[id]).toMatchObject({ earlier: ["2026-12-28"], open: ["2027-01-28"] });
    expect((await month(c)).coming).toMatchObject([{ due: "2027-01-28", earlier: "2026-12-28" }]);
    await add({ date: "2026-12-28", amount: 60, merchant: "Internet" });
    expect((await month(c)).coming).toMatchObject([{ due: "2027-01-28", earlier: null }]);
  });

  it("sees a payment entered well ahead of its date, and one made well after it", async () => {
    const rent = await bill({ anchor: "2026-01-20" }), insurance = await bill({ service: "Insurance", cycle: "quarterly", anchor: "2026-08-31" });
    await add({ date: "2027-01-20", amount: 60, merchant: "Bank transfer 1", bill_id: rent });
    await add({ date: "2026-12-20", amount: 60, merchant: "Bank transfer 2", bill_id: rent });
    await add({ date: "2026-12-22", amount: 60, merchant: "Bank transfer 3", bill_id: insurance });
    expect((await billOverview(await open(ANA, "2026-12-22T03:00:00Z"))).rows.map(r => r.due)).toEqual(["2027-02-20", "2027-02-28"]);
    expect((await month(await open(ANA, "2026-12-22T03:00:00Z"), "2026-11-01")).coming.filter(b => b.name === "Insurance")).toMatchObject([{ due: "2026-11-30", state: "paid" }]);
  });

  it("lists a payment whose date has passed as open on both tabs until it is recorded", async () => {
    const id = await bill({ anchor: "2026-01-28" });
    expect(await both("2026-12-30")).toEqual({ month: [["2026-12-28", "open"]], known: 60, next: ["2027-01-28"], open: ["2026-12-28"] });
    await add({ date: "2026-12-30", amount: 60, merchant: "Bank transfer 1", bill_id: id });
    expect(await both("2026-12-30")).toEqual({ month: [["2026-12-28", "paid"]], known: 0, next: ["2027-01-28"], open: [] });
  });

  it("agrees on both tabs about a payment entered for a later day, a likely one and a weekly bill", async () => {
    const water = await bill({ service: "Water", amount: 30, anchor: "2026-12-29" });
    await bill({ service: "Northwind Internet", anchor: "2026-12-05" });
    await bill({ service: "Lessons", amount: 20, cycle: "weekly", anchor: "2026-12-04" });
    await add({ date: "2026-12-29", amount: 30, merchant: "Bank transfer", bill_id: water });
    await add({ date: "2026-12-07", amount: 61.5, merchant: "NORTHWIND" });
    await add({ date: "2026-12-11", amount: 20, merchant: "Lessons" });
    const { month: dates, open: waiting, next, known } = await both("2026-12-16");
    expect(dates).toEqual([["2026-12-04", "open"], ["2026-12-05", "open"], ["2026-12-11", "paid"], ["2026-12-18", "open"], ["2026-12-25", "open"], ["2026-12-29", "paid"]]);
    expect(waiting).toEqual(["2026-12-04", "2026-12-18", "2026-12-25"]);
    expect(known).toBe(20 * 3 + 30);
    expect(next).toEqual(["2026-12-18", "2027-01-05", "2027-01-29"]);
  });

  it("keeps a paid bill paid after its home currency is converted", async () => {
    await bill({ service: "Rent", amount: 1450 });
    await add({ date: "2026-12-05", amount: 1450, merchant: "Rent" });
    expect(await states()).toEqual([["2026-12-05", "paid"]]);
    await changeHome(book, "EUR", { mode: "convert", rate: 0.9 });
    const moved = await open();
    expect((await month(moved)).coming).toMatchObject([{ due: "2026-12-05", state: "paid", currency: "USD" }]);
    expect(Object.values((await billOverview(moved)).dates)).toMatchObject([{ open: [], paid: ["2026-12-05"] }]);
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

  it("drops the limit of a deleted category, and keeps those of Other and of a built-in one that gets its own name back", async () => {
    const pets = await book.records.insert("categories", { name: "Pets" }), food = await book.records.insert("categories", { key: "dining", name: "Food" });
    for (const [category, monthly] of [["Pets", 400], ["other", 50], ["dining", 200]] as const) await setLimit(book, category, monthly);
    // An older version left two.
    await book.records.insert("budgets", { category: "Pets", monthly: 300 });
    const vet = await add({ date: "2026-12-01", amount: 60, merchant: "Vet", category: "Pets" });
    await book.records.remove("categories", pets.id);
    await book.records.remove("categories", food.id);
    const c = await open();
    expect((await month(c)).limits).toEqual({ other: 50, dining: 200 });
    expect((await c.records.list("budgets")).map(r => r.data.category).sort()).toEqual(["dining", "other"]);
    expect((await c.records.get("expenses", vet))!.data.category).toBe("other");
    const bare = await c.records.insert("categories", { name: "Garden" });
    await setLimit(c, "other", null); await setLimit(c, "Garden", 30);
    await c.records.remove("categories", bare.id);
    expect((await month(await open())).limits).toEqual({ dining: 200 });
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
