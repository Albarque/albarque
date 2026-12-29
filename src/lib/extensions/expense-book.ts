import { nextBillDate } from "./bills";
import { currencyDigits, needsConversion, transactionCurrency } from "./ledger";
import { addDays, matchText, monthEnd, monthStart, type RecordData } from "./records";

/**
 * Expense book's sums and rules, shared by the server and the page so that a
 * total and the entries behind it are always worked out the same way.
 */

export const EXPENSE_SCREENS = ["month", "year", "import", "budgets"] as const;
export type ExpenseScreen = (typeof EXPENSE_SCREENS)[number];
export type EntryKind = "spend" | "income" | "transfer";
export type EntryRow = { id: string; data: RecordData };
export type Option = { key: string; label: string; color: string; hidden: boolean; custom: boolean };
/** What a shop's entries were last filed as, offered when its name is typed again. */
export type Shop = { name: string; category: string | null; kind: EntryKind; card: string | null; count: number };

export const NO_CARD = "";
/** The edition where nothing reads mail and no assistant runs, so controls for them would do nothing. */
export const enteredByHand = (manifest: { skill: string }) => manifest.skill === "Manual entry only.";
/** Large enough for a home in rupiah, small enough that a year of them still adds up exactly. */
export const MAX_AMOUNT = 100_000_000_000;

export function digitsOf(currency: string | null | undefined) {
  return currencyDigits(currency ?? undefined) ?? 2;
}

/** Rounds half away from zero, so 4.105 becomes 4.11 even though it is stored a hair below. */
export function roundMoney(value: number, digits: number) {
  const factor = 10 ** digits;
  const rounded = Math.round(Math.abs(value) * factor * (1 + 4 * Number.EPSILON)) / factor;
  return value < 0 && rounded ? -rounded : rounded;
}

/** Records keep three decimals. Adding whole thousandths keeps a long sum exact. */
export function sumMoney(amounts: Iterable<number>, digits: number) {
  let thousandths = 0;
  for (const amount of amounts) thousandths += Math.round(amount * 1000);
  return roundMoney(thousandths / 1000, digits);
}

export const amountOf = (data: RecordData) => typeof data.amount === "number" ? data.amount : 0;
export function kindOf(data: RecordData): EntryKind {
  return data.kind === "income" || data.kind === "transfer" ? data.kind : "spend";
}
const isShared = (data: RecordData) => typeof data.owed === "number" && data.owed > 0;
export const isOwed = (data: RecordData) => isShared(data) && data.settled !== true;
export const filled = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";

/** The category an entry counts under. One without a category counts under the fallback. */
export function categoryOf(data: RecordData, known: ReadonlySet<string>) {
  return filled(data.category) && known.has(data.category) ? data.category : "other";
}

export type Group = "category" | "shop" | "card";
export function groupKey(data: RecordData, group: Group, known: ReadonlySet<string>) {
  if (group === "category") return categoryOf(data, known);
  if (group === "card") return filled(data.card) ? data.card.trim().toLowerCase() : NO_CARD;
  return matchText(data.merchant) || String(data.merchant ?? "");
}

export type Summary = {
  spent: number; income: number; refunds: number; purchases: number;
  /** Entries dated after today. They are left out of every total above. */
  later: number;
  /** Entries in another currency that nobody has converted. They are left out too. */
  unconverted: number;
};

/** Totals of the entries dated from `from` to `to`, counting nothing after `today`. */
export function summarise(rows: readonly EntryRow[], home: string | null, today: string, from: string, to: string): Summary {
  const digits = digitsOf(home);
  const spent: number[] = [], income: number[] = [], refunds: number[] = [], later: number[] = [];
  let purchases = 0, unconverted = 0;
  for (const { data } of rows) {
    const date = String(data.date);
    if (date < from || date > to) continue;
    if (needsConversion(data, home)) { unconverted++; continue; }
    const kind = kindOf(data), amount = amountOf(data);
    if (date > today) { if (kind === "spend") later.push(amount); continue; }
    if (kind === "income") income.push(amount);
    if (kind !== "spend") continue;
    spent.push(amount);
    if (amount < 0) refunds.push(-amount); else purchases++;
  }
  return {
    spent: sumMoney(spent, digits), income: sumMoney(income, digits), refunds: sumMoney(refunds, digits),
    purchases, later: sumMoney(later, digits), unconverted,
  };
}

/** Spending per category, shop or card, largest first. The parts add up to the total spent. */
export function breakdown(rows: readonly EntryRow[], group: Group, home: string | null, today: string, known: ReadonlySet<string>) {
  const digits = digitsOf(home);
  const groups = new Map<string, { key: string; name: string; amounts: number[] }>();
  for (const { data } of rows) {
    if (kindOf(data) !== "spend" || String(data.date) > today || needsConversion(data, home)) continue;
    const key = groupKey(data, group, known);
    const found = groups.get(key) ?? { key, name: group === "shop" ? String(data.merchant) : group === "card" ? String(data.card ?? "").trim() : key, amounts: [] };
    found.amounts.push(amountOf(data));
    groups.set(key, found);
  }
  return [...groups.values()]
    .map(({ key, name, amounts }) => ({ key, name, total: sumMoney(amounts, digits), count: amounts.length }))
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
}

/* ---------- Typing an amount ---------- */

export type AmountResult = { ok: true; value: number } | { ok: false; problem: "empty" | "number" | "decimals" | "large" };

/**
 * Reads an amount the way people type it: "12.50", "12,50", "1,250", "１２００円", "¥1,200" or "3万".
 * One reading that could be a thousand times off ("1.250" for euros) is refused so the user can clear it up.
 */
export function parseAmount(text: string, digits: number): AmountResult {
  if (!text.trim()) return { ok: false, problem: "empty" };
  const plain = text.normalize("NFKC").replace(/[\s'’]/g, "").replace(/\p{Sc}|円|元|원|^[A-Za-z]{3}|[A-Za-z]{3}$/gu, "").replace(/^[−–]/, "-");
  const match = /^([+-]?)([\d.,]*\d)(万|萬|만)?$/.exec(plain);
  if (!match) return { ok: false, problem: "number" };
  const [, sign, body, tenThousand] = match;
  const number = readNumber(body, digits, Boolean(tenThousand));
  if (typeof number === "string") return { ok: false, problem: number };
  const value = roundMoney((sign === "-" ? -1 : 1) * number * (tenThousand ? 10_000 : 1), digits);
  return Math.abs(value) > MAX_AMOUNT ? { ok: false, problem: "large" } : { ok: true, value };
}

function readNumber(body: string, digits: number, scaled: boolean): number | "number" | "decimals" {
  const last = Math.max(body.lastIndexOf("."), body.lastIndexOf(","));
  if (last < 0) return Number(body);
  const mark = body[last], other = mark === "." ? "," : ".";
  const after = body.length - last - 1;
  const repeated = body.indexOf(mark) !== last;
  const grouped = (whole: string, separator: string) => new RegExp(`^\\d{1,3}(\\${separator}\\d{3})+$`).test(whole);
  if (repeated) return !body.includes(other) && grouped(body, mark) ? Number(body.replaceAll(mark, "")) : "number";
  const whole = body.slice(0, last), decimals = body.slice(last + 1);
  if (whole.includes(other)) {
    if (!grouped(whole, other)) return "number";
  } else if (after === 3 && /^[1-9]\d{0,2}$/.test(whole) && (mark === "," || digits === 0) && !scaled) {
    // "1,250" is a thousand and a bit. So is "1.250" in a currency without decimals.
    return digits === 3 ? "decimals" : Number(whole + decimals);
  }
  if (after > (scaled ? 4 : digits)) return "decimals";
  return Number(`${whole.replaceAll(other, "") || "0"}.${decimals}`);
}

/* ---------- Sharing a cost ---------- */

/** Splits what was paid evenly. The others owe equal amounts and the leftover cent stays with the user. */
export function splitEvenly(paid: number, people: number, digits: number) {
  const factor = 10 ** digits;
  const total = Math.round(paid * factor);
  const others = Math.floor(total / people) * (people - 1);
  return { share: (total - others) / factor, owed: others / factor };
}

/* ---------- Where the month is heading ---------- */

export type Forecast = {
  amount: number;
  /** "usual" adds what is usually spent in the rest of a month. "known" only adds what is already planned. */
  basis: "usual" | "known";
  /** How many earlier months "usual" is averaged over. */
  months: number;
  /** Bills still due and entries already dated later this month. */
  known: number;
};

/**
 * What the month will come to. A bill paid on the 1st is counted once: only the part of
 * earlier months that fell after this day of the month is added to what is already spent.
 */
export function forecastMonth(input: { spent: number; known: number; rest: readonly number[]; digits: number; lastDay: boolean }): Forecast {
  const { spent, known, rest, digits, lastDay } = input;
  if (lastDay || !rest.length) return { amount: roundMoney(spent + known, digits), basis: "known", months: 0, known };
  const usual = rest.reduce((sum, amount) => sum + amount, 0) / rest.length;
  return { amount: roundMoney(spent + Math.max(usual, known), digits), basis: "usual", months: rest.length, known };
}

/** Spending after `day` in each of the earlier months that were recorded from the start. */
export function restOfMonths(rows: readonly EntryRow[], home: string | null, today: string, first: string | null) {
  if (!first) return [];
  const digits = digitsOf(home), day = Number(today.slice(8, 10));
  const rest: number[] = [];
  for (let back = 1; back <= 3; back++) {
    const start = monthStart(today, -back), end = monthEnd(start);
    // A month someone joined halfway through would make the usual month look cheap.
    if (first > addDays(start, 6)) break;
    const month = rows.filter(({ data }) => String(data.date) >= start && String(data.date) <= end && kindOf(data) === "spend" && !needsConversion(data, home));
    if (month.length) rest.push(sumMoney(month.filter(({ data }) => Number(String(data.date).slice(8, 10)) > day).map(r => amountOf(r.data)), digits));
  }
  return rest;
}

/* ---------- Bills in a month ---------- */

/** Every date a bill falls due between two dates. */
export function billDates(data: RecordData, from: string, to: string) {
  const dates: string[] = [];
  for (let due = nextBillDate(data.anchor, data.cycle, from); due && due <= to; due = nextBillDate(data.anchor, data.cycle, addDays(due, 1))) dates.push(due);
  return dates;
}

/* ---------- Telling a repeat from a new purchase ---------- */

export type Incoming = { date: string; amount: number; merchant: string; currency?: string | null };
export type Repeat = { id: string; date: string; merchant: string; sure: boolean };

const sameShop = (a: string, b: string) => a.length > 1 && b.length > 1 && (a === b || (Math.min(a.length, b.length) >= 3 && (a.includes(b) || b.includes(a))));

/**
 * Finds the entry each incoming row repeats, if any. The amount must match and the dates lie
 * within three days. The same shop makes it sure; another name on the same day is a maybe.
 * An entry explains one row at most, so two equal coffees stay two coffees.
 */
export function findRepeats(incoming: readonly Incoming[], existing: readonly EntryRow[], home: string | null): (Repeat | null)[] {
  const unit = (currency: string) => currency || (home ?? "");
  const byAmount = new Map<string, { row: EntryRow; date: string; shop: string; used: boolean }[]>();
  for (const row of existing) {
    const { data } = row;
    const entry = { row, date: String(data.date), shop: matchText(data.merchant), used: false };
    // A shared cost is on the statement as what was paid. A converted one as what it was before.
    const seen = new Set<string>();
    const add = (amount: unknown, currency: string) => {
      const key = `${amount} ${unit(currency)}`;
      if (typeof amount !== "number" || seen.has(key)) return;
      seen.add(key);
      byAmount.set(key, [...(byAmount.get(key) ?? []), entry]);
    };
    add(typeof data.paid === "number" ? data.paid : data.amount, transactionCurrency(data));
    if (filled(data.original_currency)) add(typeof data.original_paid === "number" ? data.original_paid : data.original_amount, data.original_currency);
  }
  const found: (Repeat | null)[] = incoming.map(() => null);
  const days = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;
  // Sure matches first, so a maybe can't take the entry a later row clearly repeats.
  for (const sure of [true, false]) {
    incoming.forEach((row, index) => {
      if (found[index]) return;
      const shop = matchText(row.merchant);
      const match = (byAmount.get(`${row.amount} ${unit(row.currency ?? "")}`) ?? [])
        .filter(e => !e.used && (sure ? sameShop(e.shop, shop) && days(e.date, row.date) <= 3 : e.date === row.date))
        .sort((a, b) => days(a.date, row.date) - days(b.date, row.date))[0];
      if (!match) return;
      match.used = true;
      found[index] = { id: match.row.id, date: match.date, merchant: String(match.row.data.merchant), sure };
    });
  }
  return found;
}

/* ---------- Finding an entry ---------- */

/** Whether every word of a search appears somewhere in an entry. A number also matches its amount. */
export function matchesSearch(data: RecordData, query: string, labels: readonly string[] = []) {
  const words = query.normalize("NFKC").split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = matchText([data.merchant, data.item, data.tag, data.card, data.note, ...labels].filter(filled).join(" "));
  const amounts = [data.amount, data.paid, data.original_amount].filter(v => typeof v === "number").map(v => Math.abs(v as number));
  return words.every(word => {
    const plain = matchText(word);
    if (plain && text.includes(plain)) return true;
    const number = /^[\d.,]+$/.test(word) ? readNumber(word.replace(/^[.,]+|[.,]+$/g, "") || "x", 2, false) : NaN;
    return typeof number === "number" && amounts.includes(number);
  });
}

/** Shops by name, most used first, with how their latest entry was filed. `rows` are newest first. */
export function shopsOf(rows: readonly EntryRow[], limit = 400): Shop[] {
  const shops = new Map<string, Shop>();
  for (const { data } of rows) {
    const key = matchText(data.merchant);
    if (!key) continue;
    const shop = shops.get(key);
    if (shop) { shop.count++; shop.category ??= filled(data.category) ? data.category : null; shop.card ??= filled(data.card) ? data.card : null; }
    else shops.set(key, { name: String(data.merchant), category: filled(data.category) ? data.category : null, kind: kindOf(data), card: filled(data.card) ? data.card : null, count: 1 });
  }
  return [...shops.values()].sort((a, b) => b.count - a.count).slice(0, limit);
}
