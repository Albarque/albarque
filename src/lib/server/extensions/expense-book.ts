import { randomUUID } from "node:crypto";
import { EXPENSE_BOOK, paidBillDate } from "@/lib/extensions/bills";
import {
  amountOf, breakdown, categoryOf, digitsOf, enteredByHand, filled, findRepeats, forecastMonth, groupKey, isOwed, kindOf, matchesSearch, restOfMonths, roundMoney,
  MAX_RATE, shopsOf, sumMoney, summarise, wholeOf,
  type EntryKind, type EntryRow, type ExpenseScreen, type Forecast, type Group, type Incoming, type Option, type Repeat, type Shop, type Summary,
} from "@/lib/extensions/expense-book";
import { categoryColor, needsConversion, transactionCurrency } from "@/lib/extensions/ledger";
import type { ExtensionField, ExtensionManifest, ViewBlock } from "@/lib/extensions/manifest";
import { addDays, matchText, monthEnd, monthStart, type RecordData } from "@/lib/extensions/records";
import { paymentsFrom, paymentsTo, scheduleOf } from "./bills";
import { readAll } from "./read-all";
import type { ExtensionContext } from "./runtime";
import { ExtensionError, type StoredRecord } from "./store";

/**
 * Expense book's own screens and the changes they make. Every total here is worked out from
 * all the entries it covers, read a page at a time, and never from the first two thousand.
 */

const ENTRIES = "expenses";
const plain = ({ id, data }: StoredRecord): EntryRow => ({ id, data });

async function settingsOf(c: ExtensionContext) {
  const data = (await c.records.single("settings"))?.data ?? {};
  const home = filled(data.currency) ? data.currency.trim().toUpperCase() : null;
  const budget = typeof data.month_budget === "number" && data.month_budget > 0 ? data.month_budget : null;
  return { home, budget, alerts: data.limit_alerts !== false, digits: digitsOf(home) };
}

/** Leaves out blocks that depend on mail or an assistant where neither exists. */
export function workingBlocks(manifest: ExtensionManifest, blocks: ViewBlock[]) {
  return manifest.id === EXPENSE_BOOK && enteredByHand(manifest) ? blocks.filter(b => b.type === "expenses" || b.type === "bills") : blocks;
}

/* ---------- Choices ---------- */

async function optionsOf(c: ExtensionContext, name: "category" | "income_source", locale: string): Promise<Option[]> {
  const field = c.records.collection(ENTRIES).fields.find(f => f.name === name) as ExtensionField;
  const stored = new Map((await c.records.list(field.custom!.collection, { limit: 200 })).map(r => [String(r.data.key), r.data]));
  const builtIn = new Set(c.records.base.collections.find(x => x.id === ENTRIES)!.fields.find(f => f.name === name)!.options);
  const hidden = new Set(field.hiddenOptions ?? []);
  return (field.options ?? []).map(key => {
    const label = field.optionLabels?.[key] as Record<string, string | undefined> | undefined;
    return { key, label: label?.[locale] ?? label?.en ?? key, color: categoryColor(key, stored.get(key)?.color), hidden: hidden.has(key), custom: !builtIn.has(key) };
  });
}

const LEGACY_CODES = ["USD", "CNY", "JPY", "EUR", "GBP", "CHF", "CAD", "TWD", "HKD", "SGD", "AUD", "THB", "INR", "KRW", "NZD", "BRL", "MXN", "VND", "IDR", "SEK", "NOK", "DKK", "PLN"];

/** Every entry whose amount is in another currency, however old. They are in no total until converted. */
async function unconverted(c: ExtensionContext, home: string | null) {
  if (!home) return [];
  const [named, noted] = await Promise.all([
    readAll(c, { where: [{ field: "currency", set: true }] }),
    // Before entries had a currency, chat kept the code in the note.
    readAll(c, { match: { field: "note", values: LEGACY_CODES.flatMap(code => [code, code.toLowerCase(), code[0] + code.slice(1).toLowerCase()]) } }),
  ]);
  const rows = new Map([...named, ...noted].map(r => [r.id, r]));
  return [...rows.values()].filter(r => needsConversion(r.data, home)).sort((a, b) => String(b.data.date).localeCompare(String(a.data.date)));
}

/* ---------- Month ---------- */

export type ComingBill = {
  bill: string; name: string; due: string; amount: number | null; currency: string | null; estimated: boolean;
  state: "open" | "paid" | "skipped";
  /** The entry that paid it. */
  entry?: string;
  /** An entry that looks like the payment but isn't linked. */
  maybe?: EntryRow;
  /** A payment made now would count for this date and no other. */
  payable: boolean;
  /** An earlier payment that is still open, from the month before. Skipping this one would skip that as well. */
  earlier: string | null;
  /** One of the entries may have paid that earlier one. The question is in its own month. */
  earlierAsked: boolean;
  /** The last date skipped so far, so skipping this one can be undone. */
  skippedThrough: string | null;
  /** How a payment would be filed, from the last time. */
  category: string | null; card: string | null;
};
export type MonthData = {
  screen: "month"; today: string; month: string; home: string | null; digits: number;
  /** The first and last months with something in them. */
  first: string; last: string;
  rows: EntryRow[]; summary: Summary;
  /** Last month, up to the same day while this month is still running. */
  before: { from: string; to: string; spent: number; categories: Record<string, number> } | null;
  budget: number | null; limits: Record<string, number>; forecast: Forecast | null;
  coming: ComingBill[]; owed: EntryRow[]; unconverted: EntryRow[];
  categories: Option[]; incomes: Option[]; shops: Shop[]; cards: string[]; tags: string[];
};

async function limitsByCategory(c: ExtensionContext) {
  const limits: Record<string, number> = {};
  // Newest first. An older limit for the same category has never counted.
  for (const { data } of await c.records.list("budgets")) {
    const key = String(data.category);
    if (!(key in limits) && typeof data.monthly === "number") limits[key] = data.monthly;
  }
  return Object.fromEntries(Object.entries(limits).filter(([, monthly]) => monthly > 0));
}

/** The bills due in a month, and what became of each. `rows` run from `paymentsFrom(month)` to `paymentsTo(month)`. */
function billsInMonth(bills: readonly StoredRecord[], rows: readonly EntryRow[], home: string | null, month: string, today: string): ComingBill[] {
  const { scheduled, earlier, payments, added } = scheduleOf(bills, rows, home ?? "", month);
  const data = new Map(rows.map(r => [r.id, r.data]));
  const coming = scheduled.map(({ bill, due, state, entry, maybe }): ComingBill => {
    const before = earlier.find(p => p.bill.id === bill.id), paid = payments.find(p => p.billId === bill.id), last = paid && data.get(paid.id);
    return {
      bill: bill.id, name: String(bill.data.service), due, state, entry, maybe, estimated: bill.data.estimated === true,
      amount: typeof bill.data.amount === "number" ? bill.data.amount : null, currency: filled(bill.data.currency) ? bill.data.currency.toUpperCase() : home,
      payable: due <= today || (due <= addDays(today, 7) && paidBillDate(bill.data, today, added.get(bill.id)) === due), earlier: before?.due ?? null, earlierAsked: Boolean(before?.maybe), skippedThrough: filled(bill.data.skipped) ? bill.data.skipped : null,
      category: filled(last?.category) ? last.category : null, card: filled(last?.card) ? last.card : null,
    };
  });
  return coming.sort((a, b) => a.due.localeCompare(b.due) || a.name.localeCompare(b.name));
}

/** What is already known to be coming this month: bills nobody has paid and entries dated ahead. */
function knownAhead(coming: readonly ComingBill[], later: number, home: string | null, digits: number) {
  const open = coming.filter(b => b.state === "open" && !b.maybe && b.amount !== null && b.currency === home).map(b => b.amount!);
  return sumMoney([...open, later], digits);
}

async function monthScreen(c: ExtensionContext, at: string | undefined, locale: string): Promise<MonthData> {
  const current = monthStart(c.today);
  const month = monthStart(at ?? c.today);
  const { home, budget, digits } = await settingsOf(c);
  const isCurrent = month === current;
  // A year back, so a shop typed in January still knows its category. Never less than the months the figures need.
  const from = [addDays(c.today, -400), paymentsFrom(month)].sort()[0];
  const to = [paymentsTo(month), c.today].sort()[1];
  const [all, bills, limits, owed, foreign, oldest, newest, categories, incomes] = await Promise.all([
    readAll(c, { from, to }), c.records.list("bills"), limitsByCategory(c),
    readAll(c, { where: [{ field: "owed", set: true }, { field: "settled", not: [true] }] }), unconverted(c, home),
    c.records.list(ENTRIES, { limit: 1, oldestFirst: true }), c.records.list(ENTRIES, { limit: 1 }),
    optionsOf(c, "category", locale), optionsOf(c, "income_source", locale),
  ]);
  const read = all.map(plain);
  const end = monthEnd(month);
  const rows = read.filter(r => String(r.data.date) >= month && String(r.data.date) <= end);
  const known = new Set(categories.map(o => o.key));
  const summary = summarise(rows, home, c.today, month, end);
  const coming = billsInMonth(bills, read, home, month, c.today);
  const first = oldest[0] ? String(oldest[0].data.date) : null;
  let before: MonthData["before"] = null;
  // A month someone joined halfway through isn't a fair comparison.
  if (first && first <= addDays(monthStart(month, -1), 6)) {
    const start = monthStart(month, -1), whole = monthEnd(start);
    const day = isCurrent && c.today !== end ? `${start.slice(0, 8)}${c.today.slice(8, 10)}` : whole;
    const stop = day > whole ? whole : day;
    const earlier = read.filter(r => String(r.data.date) >= start && String(r.data.date) <= stop);
    before = { from: start, to: stop, spent: summarise(earlier, home, c.today, start, stop).spent,
      categories: Object.fromEntries(breakdown(earlier, "category", home, c.today, known).map(p => [p.key, p.total])) };
  }
  const forecast = !isCurrent || (!rows.length && !coming.length) ? null : forecastMonth({
    spent: summary.spent, known: knownAhead(coming, summary.later, home, digits), rest: restOfMonths(read, home, c.today, first), digits, lastDay: c.today === end,
  });
  const recent = read.filter(r => String(r.data.date) <= c.today);
  return {
    screen: "month", today: c.today, month, home, digits,
    first: monthStart(first && first < c.today ? first : c.today),
    last: monthStart(newest[0] && String(newest[0].data.date) > c.today ? String(newest[0].data.date) : c.today),
    rows, summary, before, budget, limits, forecast, coming, owed: owed.filter(r => isOwed(r.data)).map(plain), unconverted: foreign.map(plain),
    categories, incomes, shops: shopsOf(recent), cards: used(recent, "card"), tags: used(recent, "tag"),
  };
}

/** The month_status figures that say where the month is heading, worked out as the page does. */
export async function monthHeading(c: ExtensionContext): Promise<{ projected: number; projected_gap: number }> {
  const month = monthStart(c.today), end = monthEnd(month);
  const [{ home, budget, digits }, all, bills, oldest] = await Promise.all([
    settingsOf(c), readAll(c, { from: paymentsFrom(month), to: paymentsTo(month) }), c.records.list("bills"), c.records.list(ENTRIES, { limit: 1, oldestFirst: true }),
  ]);
  const read = all.map(plain);
  const summary = summarise(read, home, c.today, month, end);
  const coming = billsInMonth(bills, read, home, month, c.today);
  const { amount } = forecastMonth({
    spent: summary.spent, known: knownAhead(coming, summary.later, home, digits),
    rest: restOfMonths(read, home, c.today, oldest[0] ? String(oldest[0].data.date) : null), digits, lastDay: c.today === end,
  });
  return { projected: roundMoney(amount, 0), projected_gap: budget ? roundMoney(amount - budget, 0) : 0 };
}

/* ---------- Year ---------- */

/** What was typed in a field before, most often first. */
const used = (rows: readonly EntryRow[], name: "card" | "tag") => [...rows.reduce((counts, { data }) => {
  const value = filled(data[name]) ? String(data[name]).trim() : "";
  return value ? counts.set(value, (counts.get(value) ?? 0) + 1) : counts;
}, new Map<string, number>())].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([value]) => value);
export type YearData = {
  screen: "year"; today: string; year: string; home: string | null; digits: number; first: string; last: string;
  months: { month: string; spent: number; income: number; entries: number; unconverted: number }[];
  /** Spending per category for each of the twelve months, in the order of `months`. */
  byCategory: Record<string, number[]>;
  spent: number; income: number; unconverted: number;
  /** The year before, up to the same day while this year is still running. */
  before: { to: string; spent: number; categories: Record<string, number> } | null;
  shops: { key: string; name: string; total: number; count: number }[];
  categories: Option[];
  /** What an entry opened here can be filed under, and what was typed before. */
  incomes: Option[]; cards: string[]; tags: string[]; known: Shop[];
};

async function yearScreen(c: ExtensionContext, at: string | undefined, locale: string): Promise<YearData> {
  const year = (at ?? c.today).slice(0, 4), thisYear = c.today.slice(0, 4);
  const start = `${year}-01-01`, end = `${year}-12-31`;
  const prior = String(Number(year) - 1);
  const sameDay = year === thisYear ? c.today.slice(5) : "12-31";
  const priorEnd = `${prior}-${sameDay === "02-29" ? "02-28" : sameDay}`;
  const [{ home, digits }, all, earlier, oldest, newest, categories, incomes] = await Promise.all([
    settingsOf(c), readAll(c, { from: start, to: end }), readAll(c, { from: `${prior}-01-01`, to: priorEnd }),
    c.records.list(ENTRIES, { limit: 1, oldestFirst: true }), c.records.list(ENTRIES, { limit: 1 }), optionsOf(c, "category", locale), optionsOf(c, "income_source", locale),
  ]);
  const rows = all.map(plain), before = earlier.map(plain);
  const known = new Set(categories.map(o => o.key));
  const byCategory: Record<string, number[]> = {};
  const months = Array.from({ length: 12 }, (_, i) => {
    const month = `${year}-${String(i + 1).padStart(2, "0")}-01`;
    const own = rows.filter(r => String(r.data.date).startsWith(month.slice(0, 7)));
    const { spent, income, unconverted } = summarise(own, home, c.today, month, monthEnd(month));
    for (const part of breakdown(own, "category", home, c.today, known)) (byCategory[part.key] ??= Array<number>(12).fill(0))[i] = part.total;
    return { month, spent, income, entries: own.filter(r => String(r.data.date) <= c.today).length, unconverted };
  });
  const whole = summarise(rows, home, c.today, start, end);
  return {
    screen: "year", today: c.today, year, home, digits,
    first: oldest[0] && String(oldest[0].data.date) < c.today ? String(oldest[0].data.date).slice(0, 4) : thisYear,
    last: newest[0] && String(newest[0].data.date) > c.today ? String(newest[0].data.date).slice(0, 4) : thisYear,
    months, byCategory, spent: whole.spent, income: whole.income, unconverted: whole.unconverted,
    // A year someone joined halfway through isn't a fair comparison.
    before: oldest[0] && String(oldest[0].data.date) <= `${prior}-01-07` ? { to: priorEnd, spent: summarise(before, home, c.today, `${prior}-01-01`, priorEnd).spent,
      categories: Object.fromEntries(breakdown(before, "category", home, c.today, known).map(p => [p.key, p.total])) } : null,
    shops: breakdown(rows, "shop", home, c.today, known).slice(0, 12), categories, incomes, cards: used(rows, "card"), tags: used(rows, "tag"), known: shopsOf(rows),
  };
}

/* ---------- Any set of entries ---------- */

export type EntriesQuery = { q?: string; from?: string; to?: string; group?: Group; key?: string; kind?: EntryKind; offset?: number };
export type EntriesData = { rows: EntryRow[]; count: number; spent: number; income: number; unconverted: number; home: string | null; digits: number };
const SHOWN = 200;

/** The entries behind a figure, or everything a search finds, with the total of all of them. */
export async function findEntries(c: ExtensionContext, query: EntriesQuery, locale: string): Promise<EntriesData> {
  const [{ home, digits }, all, categories, incomes] = await Promise.all([
    settingsOf(c), readAll(c, { from: query.from, to: query.to }), optionsOf(c, "category", locale), optionsOf(c, "income_source", locale),
  ]);
  const known = new Set(categories.map(o => o.key));
  const labels = new Map([...categories, ...incomes].map(o => [o.key, o.label]));
  const found = all.map(plain).filter(({ data }) => {
    if (query.group && (kindOf(data) !== "spend" || groupKey(data, query.group, known) !== query.key)) return false;
    if (query.kind && kindOf(data) !== query.kind) return false;
    const label = kindOf(data) === "income" ? labels.get(String(data.income_source)) : kindOf(data) === "spend" ? labels.get(categoryOf(data, known)) : undefined;
    return !query.q || matchesSearch(data, query.q, label ? [label] : []);
  });
  const { spent, income, unconverted } = summarise(found, home, c.today, "", "9999");
  const offset = Math.max(0, query.offset ?? 0);
  return { rows: found.slice(offset, offset + SHOWN), count: found.length, spent, income, unconverted, home, digits };
}

/* ---------- Budgets and categories ---------- */

/** `name` is the user's own name for it, or empty while it has the original one. */
export type EditableOption = Option & { record?: string; name: string; entries: number };
export type BudgetsData = {
  screen: "budgets"; today: string; home: string | null; digits: number; budget: number | null; alerts: boolean | null;
  /** This month so far and the average of up to three earlier months, per category. */
  spent: Record<string, number>; usual: Record<string, number>; usualTotal: number | null; months: number;
  limits: Record<string, number>; categories: EditableOption[]; incomes: EditableOption[];
  rules: { id: string; shop: string; field: string; value: string }[]; entries: number;
  /** Tracked bills in the home currency, which a change of unit changes too. */
  bills: string[];
  /** Everything ever spent, so a change of currency can be checked against a familiar figure. */
  total: number;
};

async function budgetsScreen(c: ExtensionContext, locale: string): Promise<BudgetsData> {
  const current = monthStart(c.today);
  const [{ home, budget, alerts, digits }, all, limits, categories, incomes, ruleRows, categoryRows, incomeRows, bills] = await Promise.all([
    settingsOf(c), readAll(c), limitsByCategory(c), optionsOf(c, "category", locale), optionsOf(c, "income_source", locale),
    c.records.list("category_rules"), c.records.list("categories", { limit: 200 }), c.records.list("income_categories", { limit: 200 }), c.records.list("bills"),
  ]);
  const rows = all.map(plain), known = new Set(categories.map(o => o.key));
  const first = rows.length ? String(rows[rows.length - 1].data.date) : null;
  const perCategory = (from: string, to: string) => breakdown(rows.filter(r => String(r.data.date) >= from && String(r.data.date) <= to), "category", home, c.today, known);
  const past: string[] = [];
  for (let back = 1; back <= 3; back++) if (first && first <= addDays(monthStart(current, -back), 6)) past.push(monthStart(current, -back));
  const sums = new Map<string, number[]>();
  for (const month of past) for (const part of perCategory(month, monthEnd(month))) sums.set(part.key, [...(sums.get(part.key) ?? []), part.total]);
  const usual = Object.fromEntries([...sums].map(([key, totals]) => [key, roundMoney(sumMoney(totals, digits) / past.length, digits)]));
  const spelled = new Map<string, string>();
  const counts = new Map<string, number>();
  for (const { data } of rows) {
    const key = matchText(data.merchant);
    if (!spelled.has(key)) spelled.set(key, String(data.merchant));
    const option = kindOf(data) === "income" ? `income:${data.income_source ?? ""}` : `category:${data.category ?? ""}`;
    counts.set(option, (counts.get(option) ?? 0) + 1);
  }
  const withRecords = (options: Option[], stored: StoredRecord[], scope: string) => options.map(option => {
    const own = stored.find(r => r.data.key === option.key);
    return { ...option, record: own?.id, name: filled(own?.data.name) ? own.data.name : "", entries: counts.get(`${scope}:${option.key}`) ?? 0 };
  });
  return {
    screen: "budgets", today: c.today, home, digits, budget, alerts: enteredByHand(c.manifest) ? null : alerts,
    spent: Object.fromEntries(perCategory(current, monthEnd(current)).map(p => [p.key, p.total])), usual, months: past.length,
    usualTotal: past.length ? roundMoney(sumMoney([...sums.values()].flat(), digits) / past.length, digits) : null,
    limits, categories: withRecords(categories, categoryRows, "category"), incomes: withRecords(incomes, incomeRows, "income"),
    rules: ruleRows.map(({ id, data }) => ({ id, shop: spelled.get(String(data.match)) ?? String(data.match), field: filled(data.field) ? data.field : "category", value: String(data.value) })),
    entries: rows.length, bills: bills.filter(({ data }) => data.status === "active" && (!filled(data.currency) || data.currency === home)).map(r => String(r.data.service)),
    total: summarise(rows, home, c.today, "", "9999").spent,
  };
}

/** One limit per category. Setting it replaces every earlier one, and null removes them all. */
export async function setLimit(c: ExtensionContext, category: string, monthly: number | null) {
  const existing = (await c.records.list("budgets")).filter(r => r.data.category === category);
  if (monthly === null) { await c.records.removeMany("budgets", existing.map(r => r.id)); return; }
  const [current, ...older] = existing;
  if (current) await c.records.update("budgets", current.id, { monthly });
  else await c.records.insert("budgets", { category, monthly }, { key: `limit:${category}`, source: { kind: "form" } });
  if (older.length) await c.records.removeMany("budgets", older.map(r => r.id));
}

/* ---------- Adding, deleting and undoing ---------- */

/** Saves one entry. Sending it again with the same batch id writes the same entry, so a retry adds no second one. */
export async function addEntry(c: ExtensionContext, batch: string, data: RecordData): Promise<EntryRow> {
  const key = `form:${batch}:0`;
  return plain(await c.records.insert(ENTRIES, { ...data, source: "manual" }, { key, source: { kind: "form" }, defaults: { date: c.today } }));
}

type Trash = { owner: string; at: number; records: StoredRecord[] };
const trash = new Map<string, Trash>();
const TRASH_MS = 30 * 60_000;

/** Keeps what was just deleted for half an hour, in memory only, so Undo can put it back exactly. */
function keepForUndo(c: ExtensionContext, records: StoredRecord[]) {
  if (!records.length) throw new ExtensionError("not_found");
  const now = Date.now();
  for (const [token, kept] of trash) if (now - kept.at > TRASH_MS) trash.delete(token);
  while (trash.size >= 50) trash.delete(trash.keys().next().value!);
  const token = randomUUID();
  trash.set(token, { owner: c.records.userId, at: now, records });
  return { undo: token, count: records.length };
}

export async function deleteEntries(c: ExtensionContext, ids: string[]) {
  return keepForUndo(c, await c.records.removeMany(ENTRIES, ids));
}

export async function undoDelete(c: ExtensionContext, token: string) {
  const kept = trash.get(token);
  if (!kept || kept.owner !== c.records.userId || Date.now() - kept.at > TRASH_MS) throw new ExtensionError("not_found");
  await c.records.restore(kept.records);
  trash.delete(token);
  return { count: kept.records.length };
}

/** The ids of what was deleted lately and can still be put back. */
const deletedLately = (c: ExtensionContext) => new Set([...trash.values()].filter(kept => kept.owner === c.records.userId && Date.now() - kept.at <= TRASH_MS).flatMap(kept => kept.records.map(r => r.id)));

/* ---------- Statements ---------- */

export type StatementEntry = Incoming & { kind: EntryKind; category?: string | null };
export type StatementCheck = { repeat: Repeat | null; category: string | null; kind: EntryKind }[];
export type ImportData = {
  screen: "import"; today: string; home: string | null; digits: number; categories: Option[];
  imports: { id: string; file: string; at: string; count: number; from: string; to: string; spent: number; edited: number }[];
};

async function importScreen(c: ExtensionContext, locale: string): Promise<ImportData> {
  const [{ home, digits }, rows, categories] = await Promise.all([settingsOf(c), readAll(c, { source: { kind: "import" } }), optionsOf(c, "category", locale)]);
  const groups = new Map<string, StoredRecord[]>();
  for (const row of rows) if (filled(row.source?.import)) groups.set(row.source.import, [...(groups.get(row.source.import) ?? []), row]);
  const imports = [...groups].map(([id, own]) => {
    const dates = own.map(r => String(r.data.date)).sort(), source = own[0].source!;
    return { id, file: String(source.file ?? ""), at: String(source.at ?? own[0].createdAt), count: own.length, from: dates[0], to: dates[dates.length - 1],
      spent: summarise(own.map(plain), home, "9999", "", "9999").spent, edited: own.filter(r => Date.parse(r.updatedAt) - Date.parse(r.createdAt) > 30_000).length };
  }).sort((a, b) => b.at.localeCompare(a.at));
  return { screen: "import", today: c.today, home, digits, categories, imports };
}

/** Compares a statement with what is already recorded, and files each line as its shop was filed before. Saves nothing. */
export async function checkStatement(c: ExtensionContext, rows: StatementEntry[]): Promise<StatementCheck> {
  if (!rows.length) return [];
  const dates = rows.map(r => r.date).sort();
  const [{ home }, near, history] = await Promise.all([
    settingsOf(c), readAll(c, { from: addDays(dates[0], -3), to: addDays(dates[dates.length - 1], 3) }), readAll(c, { from: addDays(c.today, -800), to: c.today }),
  ]);
  const shops = new Map(shopsOf(history.map(plain), Infinity).map(s => [matchText(s.name), s]));
  const repeats = findRepeats(rows, near.map(plain), home);
  const checked: StatementCheck = [];
  for (const [i, row] of rows.entries()) {
    const learned = await c.records.withLearned(ENTRIES, { merchant: row.merchant, kind: row.kind, amount: row.amount });
    const shop = shops.get(matchText(row.merchant));
    const kind = row.kind === "spend" && row.amount > 0 && (learned.kind === "transfer" || shop?.kind === "transfer") ? "transfer" : row.kind;
    checked.push({ repeat: repeats[i], kind, category: kind !== "spend" ? null : filled(learned.category) ? learned.category : shop?.category ?? null });
  }
  return checked;
}

/** Saves reviewed lines. Each has its own key, so sending a part again after a lost reply adds nothing twice and undoes nothing that was changed in between. */
export async function saveStatement(c: ExtensionContext, input: { import: string; file: string; at: string; rows: (StatementEntry & { line: number })[] }) {
  const source = { kind: "import", import: input.import, file: input.file, at: input.at };
  const { home } = await settingsOf(c), deleted = deletedLately(c);
  for (const row of input.rows) {
    const key = `statement:${input.import}:${row.line}`, id = c.records.keyedId(key);
    if (deleted.has(id)) continue;
    const wanted = { kind: row.kind, category: row.kind === "spend" ? row.category ?? null : null };
    const added = await c.records.importOnce(ENTRIES, {
      date: row.date, amount: row.amount, merchant: row.merchant, currency: row.currency === home ? null : row.currency ?? null, ...wanted, source: "statement",
    }, { key, source, defaults: {} });
    const saved = added ?? await c.records.get(ENTRIES, id);
    if (!saved) throw new ExtensionError("unavailable");
    // One that was there and has been written since is filed already, here or by the user.
    if (!added && saved.updatedAt !== saved.createdAt) continue;
    // A remembered shop is filed the remembered way as it is saved. What was chosen in the review comes first.
    if (kindOf(saved.data) !== wanted.kind || (wanted.kind === "spend" && (filled(saved.data.category) ? saved.data.category : null) !== wanted.category)) {
      // Leaving one line without a category isn't an answer about the shop, so that isn't remembered.
      await c.records.update(ENTRIES, saved.id, wanted, { learn: wanted.kind !== "spend" || wanted.category !== null });
    }
  }
  return { saved: input.rows.length };
}

export async function undoImport(c: ExtensionContext, id: string) {
  return keepForUndo(c, await c.records.removeImport(ENTRIES, id));
}

/* ---------- Currencies ---------- */

const validRate = (rate: unknown): rate is number => typeof rate === "number" && rate > 0 && rate <= MAX_RATE;

/** What the others had to pay back at first. Less may be owed by now. */
const othersOf = (data: RecordData) => Number(((wholeOf(data) ?? amountOf(data)) - amountOf(data)).toFixed(6));

function converted(data: RecordData, from: string, to: string, rate: number): RecordData {
  const digits = digitsOf(to);
  // Never let a small amount disappear in a larger unit.
  const change = (value: number) => value ? roundMoney(value * rate, digits) || Math.sign(value) / 10 ** digits : 0;
  const amount = change(amountOf(data));
  const shared = typeof data.paid === "number" || typeof data.owed === "number";
  const owed = change(Number(data.owed ?? 0)), whole = Number(data.owed ?? 0) === othersOf(data) ? roundMoney(amount + owed, digits) : change(wholeOf(data) ?? amountOf(data));
  // An amount still in the currency it came in is its own original, also after an edit.
  const before = filled(data.original_currency) && data.original_currency !== from;
  return {
    ...data, amount, currency: to, ...(shared ? { owed, paid: whole } : {}),
    original_amount: before ? data.original_amount ?? amountOf(data) : amountOf(data), original_currency: before ? data.original_currency : from,
    original_paid: before ? data.original_paid ?? null : wholeOf(data),
  };
}

/** The entry as it was before it was converted. */
function unconvert(data: RecordData): RecordData {
  const amount = Number(data.original_amount), digits = digitsOf(String(data.original_currency)), paid = typeof data.original_paid === "number" ? data.original_paid : null;
  return {
    ...data, amount, currency: data.original_currency, original_amount: null, original_currency: null, original_paid: null,
    // What has been paid back since stays paid back.
    ...(paid !== null ? { paid, owed: Number(data.owed ?? 0) === othersOf(data) ? Number((paid - amount).toFixed(6)) : roundMoney(Number(data.owed ?? 0) * paid / (wholeOf(data) || 1), digits) } : { paid: null, owed: null }),
  };
}

/** Converts every waiting entry in one currency at the rate the user gives. */
export async function convertEntries(c: ExtensionContext, from: string, rate: number, ids?: string[]) {
  const { home } = await settingsOf(c);
  if (!home || !validRate(rate) || from === home) throw new ExtensionError("invalid");
  const rows = (await unconverted(c, home)).filter(r => transactionCurrency(r.data) === from && (!ids || ids.includes(r.id)));
  await c.records.rewrite(rows.map(record => ({ record, data: converted(record.data, from, home, rate) })));
  return { count: rows.length, ids: rows.map(r => r.id) };
}

export async function undoConversion(c: ExtensionContext, ids: string[]) {
  const rows: StoredRecord[] = [];
  for (const id of ids) {
    const record = await c.records.get(ENTRIES, id);
    if (record && filled(record.data.original_currency) && typeof record.data.original_amount === "number") rows.push(record);
  }
  await c.records.rewrite(rows.map(record => ({ record, data: unconvert(record.data) })));
  return { count: rows.length };
}

type Figures = { amount: number; paid: number | null; owed: number | null };
/** What an entry came to when a change of unit turned it back into its original, and that original. */
type Counted = { was: Figures; became: Figures };
const figuresOf = (data: RecordData): Figures => ({ amount: amountOf(data), paid: typeof data.paid === "number" ? data.paid : null, owed: typeof data.owed === "number" ? data.owed : null });
const withNote = (record: StoredRecord, counted?: Counted): StoredRecord => counted || record.source?.counted ? { ...record, source: { ...record.source, counted } } : record;

/** The entry as it counted before, unless its cost has been changed since. */
function countedAgain({ data, source }: StoredRecord, to: string): RecordData | undefined {
  const counted = source?.counted as Counted | undefined;
  if (!counted || amountOf(data) !== counted.became.amount || wholeOf(data) !== wholeOf(counted.became)) return;
  const { was, became } = counted, owed = Number(data.owed ?? 0);
  return {
    ...data, ...was, currency: to, original_amount: amountOf(data), original_currency: data.original_currency, original_paid: wholeOf(data),
    // What has been paid back since stays paid back.
    ...(owed === Number(became.owed ?? 0) ? {} : { owed: roundMoney(owed * (wholeOf(was) ?? 0) / (wholeOf(data) || 1), digitsOf(to)) }),
  };
}

/**
 * Changes the home currency. "relabel" is for a currency picked by mistake: the numbers stay and
 * their unit changes. "convert" is for a move: what was recorded is converted at the user's rate and
 * keeps its original amount. Everything is saved together, so a change that fails has changed nothing.
 */
export async function changeHome(c: ExtensionContext, to: string, how: { mode: "relabel" } | { mode: "convert"; rate: number }) {
  const { home } = await settingsOf(c);
  if (!/^[A-Z]{3}$/.test(to)) throw new ExtensionError("invalid");
  if (home && home !== to) {
    if (how.mode === "convert" && !validRate(how.rate)) throw new ExtensionError("invalid");
    const all = await readAll(c);
    const entries = all.filter(r => !needsConversion(r.data, home) && transactionCurrency(r.data) !== to);
    // An entry in the new currency counts from now on. It keeps a note of what it was, so changing back doesn't take it for one of the others.
    const own = (data: RecordData) => ({ ...data, currency: to, original_currency: to, original_amount: amountOf(data), original_paid: wholeOf(data) });
    const waiting = all.filter(r => transactionCurrency(r.data) === to && !filled(r.data.original_currency)).map(record => ({ record: withNote(record), data: own(record.data), keepTime: true }));
    const waited = (data: RecordData) => data.original_currency === home && (transactionCurrency(data) || home) === home;
    // An amount that was in the new currency to begin with goes back to exactly what it was. What it came to in the old one is kept, as a card may have charged that.
    const wasIn = (data: RecordData) => data.original_currency === to && typeof data.original_amount === "number";
    const bills = await c.records.list("bills"), limits = await c.records.list("budgets"), settings = await c.records.single("settings");
    if (how.mode === "relabel") {
      const relabelled = (record: StoredRecord) => {
        const { data } = record;
        if (wasIn(data)) {
          const back = own(unconvert(data));
          // A card may have charged what it came to, so that is kept in case this unit is the wrong one.
          return { record: withNote(record, { was: figuresOf(data), became: figuresOf(back) }), data: back, keepTime: true };
        }
        if (!waited(data)) return { record, data: { ...data, currency: to }, keepTime: true };
        return { record: withNote(record), data: countedAgain(record, to) ?? { ...data, currency: home, original_currency: null, original_amount: null, original_paid: null }, keepTime: true };
      };
      await c.records.rewrite([...waiting,
        ...entries.filter(({ data }) => transactionCurrency(data) || wasIn(data) || waited(data)).map(relabelled),
        ...bills.filter(r => r.data.currency === home).map(record => ({ record, data: { ...record.data, currency: to } })),
        ...(settings ? [{ record: settings, data: { ...settings.data, currency: to } }] : [])]);
      if (settings) return;
    } else {
      const change = (value: unknown) => typeof value === "number" ? roundMoney(value * how.rate, digitsOf(to)) : value ?? null;
      await c.records.rewrite([...waiting,
        ...entries.map(record => ({ record, keepTime: true,
          data: wasIn(record.data) ? { ...unconvert(record.data), original_currency: home, original_amount: amountOf(record.data), original_paid: wholeOf(record.data) } : converted(record.data, home, to, how.rate) })),
        // A bill is still charged in the currency it was charged in.
        ...bills.filter(r => !filled(r.data.currency)).map(record => ({ record, data: { ...record.data, currency: home } })),
        ...limits.map(record => ({ record, data: { ...record.data, monthly: change(record.data.monthly) as number } })),
        ...(settings ? [{ record: settings, data: { ...settings.data, currency: to, month_budget: change(settings.data.month_budget) as number | null } }] : []),
      ]);
      return;
    }
  }
  await c.records.insert("settings", { currency: to }, { source: { kind: "form" } });
}

/* ---------- One way in for the page ---------- */

export type ScreenData = MonthData | YearData | ImportData | BudgetsData;
export async function expenseScreen(c: ExtensionContext, screen: ExpenseScreen, at: string | undefined, locale: string): Promise<ScreenData> {
  switch (screen) {
    case "month": return monthScreen(c, at, locale);
    case "year": return yearScreen(c, at, locale);
    case "import": return importScreen(c, locale);
    case "budgets": return budgetsScreen(c, locale);
  }
}
