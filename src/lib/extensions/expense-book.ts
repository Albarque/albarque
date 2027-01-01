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

/* ---------- Typing a number ---------- */

/** The two numbers an unclear one could mean: with its mark for thousands, then for decimals. */
export type Readings = [thousands: number, decimal: number];
export type NumberResult = { ok: true; value: number }
  | { ok: false; problem: "empty" | "number" | "decimals" | "large" | /** It names another currency. */ "unit" }
  | { ok: false; problem: "unclear"; readings: Readings };

/**
 * Every number someone types here goes through this reader: "12.50", "12,50", "1,250", "１２００円", "¥1,200" or "3万".
 * One that could be a thousand times off ("1.250" for euros, "1,380" for a rate) comes back as unclear, so the page asks.
 * So does one with the sign or code of a currency other than `currency`.
 */
export function parseAmount(text: string, digits: number, currency?: string | null): NumberResult {
  return parseNumber(text, digits, MAX_AMOUNT, value => roundMoney(value, digits), currency);
}

const CODES = new Set(Intl.supportedValuesOf("currency"));
const written = new Map<string, Set<string>>();
/** Every way to write a currency beside an amount, such as "CA$", "$" and "CAD". */
function waysToWrite(currency: string) {
  let ways = written.get(currency);
  if (!ways) {
    const extra: Record<string, string[]> = { JPY: ["円", "元"], CNY: ["元", "rmb"], TWD: ["元"], HKD: ["元"], KRW: ["원"], AUD: ["au$"], USD: ["us$"], SGD: ["s$"], INR: ["rs"] };
    ways = new Set([currency.toLowerCase(), ...extra[currency] ?? []]);
    if (CODES.has(currency)) for (const locale of ["en", "zh-CN", "ja"]) for (const currencyDisplay of ["symbol", "narrowSymbol"] as const) {
      const sign = new Intl.NumberFormat(locale, { style: "currency", currency, currencyDisplay }).formatToParts(1).find(part => part.type === "currency")?.value;
      if (sign) ways.add(sign.normalize("NFKC").toLowerCase());
    }
    written.set(currency, ways);
  }
  return ways;
}
/** Whether letters or a sign beside a number stand for some currency. */
const isUnit = (text: string) => /\p{Sc}|^(円|元|원|zł|kč|kr|rs|rmb)$/iu.test(text) || CODES.has(text.toUpperCase());

export const MAX_RATE = 10_000_000;
/** Reads what one unit of a currency costs in another. A rate may have any number of decimals. */
export function parseRate(text: string): NumberResult {
  const typed = parseNumber(text, null, MAX_RATE, value => value);
  const least = typed.ok ? typed.value : typed.problem === "unclear" ? typed.readings[1] : 1;
  return least > 0 ? typed : { ok: false, problem: "number" };
}

/** A rate written so that it reads one way only: "1380", or "151.2340" for one with three decimals. */
export function rateText(rate: number) {
  const text = new Intl.NumberFormat("en", { useGrouping: false, maximumFractionDigits: 12 }).format(rate);
  return /\.\d{3}$/.test(text) ? `${text}0` : text;
}

/** `digits` is how many decimals the number can have, or null when it can have any. */
function parseNumber(text: string, digits: number | null, max: number, round: (value: number) => number, currency?: string | null): NumberResult {
  if (!text.trim()) return { ok: false, problem: "empty" };
  // A space or an apostrophe between digits marks thousands. A currency sign stands before or after the number, so "12€50" isn't one.
  const plain = text.normalize("NFKC").replace(/(?<=\d)[\s'’](?=\d{3}(?!\d))/g, "").replace(/(?<!\d)\s+|\s+(?!\d)/g, "").replace(/^[−–]/, "-")
    .replace(/^([+-]?)(\p{L}{0,3}\p{Sc}|円|元|원|\p{Script=Latin}{2,3}\.?)[-−–]/u, "-$2");
  const match = /^([+-]?)(\p{Script=Latin}{0,3}\p{Sc}|元|\p{Script=Latin}{2,3}(?:\.(?=\d))?)?([\d.,]*\d)(万|萬|만)?(\p{Script=Latin}{0,3}\p{Sc}|円|元|원|\p{Script=Latin}{2,3})?$/u.exec(plain);
  if (!match) return { ok: false, problem: "number" };
  const [, sign, front, body, tenThousand, back] = match, units = [front, back].filter(Boolean).map(unit => unit.replace(".", ""));
  if (!units.every(isUnit)) return { ok: false, problem: "number" };
  if (currency && !units.every(unit => waysToWrite(currency).has(unit.toLowerCase()))) return { ok: false, problem: "unit" };
  const number = readNumber(body, digits, Boolean(tenThousand));
  if (typeof number === "string") return { ok: false, problem: number };
  const signed = (value: number) => round((sign === "-" ? -1 : 1) * value * (tenThousand ? 10_000 : 1));
  if (typeof number !== "number") return { ok: false, problem: "unclear", readings: [signed(number[0]), signed(number[1])] };
  const value = signed(number);
  return Math.abs(value) > max ? { ok: false, problem: "large" } : { ok: true, value };
}

function readNumber(body: string, digits: number | null, scaled: boolean): number | Readings | "number" | "decimals" {
  const last = Math.max(body.lastIndexOf("."), body.lastIndexOf(","));
  if (last < 0) return Number(body);
  const mark = body[last], other = mark === "." ? "," : ".";
  const repeated = body.indexOf(mark) !== last;
  const grouped = (whole: string, separator: string) => new RegExp(`^\\d{1,3}(\\${separator}\\d{3})+$`).test(whole)
    // In India the groups after the first thousand have two digits.
    || (separator === "," && /^\d{1,2}(,\d{2})+,\d{3}$/.test(whole));
  if (repeated) return !body.includes(other) && grouped(body, mark) ? Number(body.replaceAll(mark, "")) : "number";
  const whole = body.slice(0, last), decimals = body.slice(last + 1);
  const asDecimal = Number(`${whole.replaceAll(other, "") || "0"}.${decimals}`);
  if (whole.includes(other)) {
    if (!grouped(whole, other)) return "number";
  } else if (decimals.length === 3 && /^[1-9]\d{0,2}$/.test(whole)) {
    const asThousands = Number(whole + decimals);
    // "1,250万" is written with a comma for thousands. With a point it could be either.
    if (scaled) return mark === "," ? asThousands : [asThousands, asDecimal];
    // "1,250" is a thousand and a bit where an amount can't have three decimals. So is "1.250" where it can't have any.
    if (digits === 0 || (mark === "," && digits !== null && digits < 3)) return asThousands;
    // A currency with three decimals is written "1.250". A rate is written every way there is, so nothing settles it.
    if (digits === null || (mark === "," ? digits >= 3 : digits < 3 && roundMoney(asDecimal, digits) === asDecimal)) return [asThousands, asDecimal];
  }
  return decimals.length > (scaled ? 4 : digits ?? Infinity) ? "decimals" : asDecimal;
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

/** What was paid for a shared cost, also where an old entry only says what is owed. Null for one that isn't shared. */
export const wholeOf = (data: RecordData) => typeof data.paid === "number" ? data.paid : Number(data.owed ?? 0) > 0 ? amountOf(data) + Number(data.owed) : null;

export type Incoming = { date: string; amount: number; merchant: string; currency?: string | null; kind?: EntryKind; /** Nothing says which way the money went, so its kind is only a stand-in. */ unsure?: boolean };
export type Repeat = { id: string; date: string; merchant: string; sure: boolean };

const sameShop = (a: string, b: string) => a.length > 1 && b.length > 1 && (a === b || (Math.min(a.length, b.length) >= 3 && (a.includes(b) || b.includes(a))));

/**
 * Finds the entry each incoming row repeats, if any. The amount must match and the dates lie
 * within three days, or be the same where the entry came from a statement too, as that has the
 * bank's own date. The same shop makes it sure; another name on the same day is a maybe.
 * An entry explains one row at most, so two equal coffees stay two coffees.
 */
export function findRepeats(incoming: readonly Incoming[], existing: readonly EntryRow[], home: string | null): (Repeat | null)[] {
  const unit = (currency: string) => currency || (home ?? "");
  type Entry = { row: EntryRow; date: string; shop: string; /** The incoming row it explains. */ by: number | null };
  const byCost = new Map<string, { entry: Entry; amount: number }[]>();
  for (const row of existing) {
    const { data } = row;
    const entry: Entry = { row, date: String(data.date), shop: matchText(data.merchant), by: null };
    // A shared cost is on the statement as what was paid. A converted one as what it was before.
    const seen = new Set<string>();
    const add = (amount: unknown, currency: string) => {
      if (typeof amount !== "number") return;
      const key = `${Math.abs(amount)} ${unit(currency)} ${entry.date}`;
      if (seen.has(key)) return;
      seen.add(key);
      const same = byCost.get(key);
      if (same) same.push({ entry, amount }); else byCost.set(key, [{ entry, amount }]);
    };
    add(wholeOf(data) ?? data.amount, transactionCurrency(data));
    if (filled(data.original_currency)) add(typeof data.original_paid === "number" ? data.original_paid : data.original_amount, data.original_currency);
  }
  const found: (Repeat | null)[] = incoming.map(() => null);
  // Money that came in never repeats a purchase, whatever the amount. It may have been filed as income, as money back or as a transfer.
  const came = (kind: EntryKind, amount: number) => kind === "transfer" ? 0 : kind === "income" || amount < 0 ? 1 : -1;
  /** The entries each row may repeat, nearest day first. */
  const near = incoming.map(row => {
    const shop = matchText(row.merchant), way = row.unsure ? 0 : came(row.kind ?? "spend", row.amount);
    return [0, 1, -1, 2, -2, 3, -3].flatMap(by => (byCost.get(`${Math.abs(row.amount)} ${unit(row.currency ?? "")} ${addDays(row.date, by)}`) ?? []).flatMap(({ entry, amount }) => {
      const { data } = entry.row, same = sameShop(entry.shop, shop);
      const other = way * came(kindOf(data), amount) < 0 || (amount !== row.amount && !same) || (by !== 0 && data.source === "statement");
      return other ? [] : [{ entry, apart: Math.abs(by), same }];
    }));
  });
  const explain = (index: number, entry: Entry, sure: boolean) => {
    entry.by = index;
    found[index] = { id: entry.row.id, date: entry.date, merchant: String(entry.row.data.merchant), sure };
  };
  const pass = (apart: number, sure: boolean) => near.forEach((likely, index) => {
    const match = found[index] ? undefined : likely.find(e => e.entry.by === null && e.apart <= apart && (!sure || e.same));
    if (match) explain(index, match.entry, sure);
  });
  // The same day goes first, so no row takes the entry another one repeats more closely.
  for (const apart of [0, 1, 2, 3]) pass(apart, true);
  // A bank posts a daily coffee a day late, which leaves the last one over. The others move along if that gives every row an entry.
  const spent = new Set<Entry>();
  near.forEach((_, start) => {
    if (found[start]) return;
    // Which row wants each entry, followed until one is free. Entries that led nowhere never will.
    const wanted = new Map<Entry, number>(), rows = [start];
    let free: Entry | undefined;
    while (rows.length && !free) {
      const index = rows.pop()!;
      for (const { entry, same } of near[index]) {
        if (!same || wanted.has(entry) || spent.has(entry)) continue;
        wanted.set(entry, index);
        if (entry.by === null) { free = entry; break; }
        rows.push(entry.by);
      }
    }
    if (!free) { for (const entry of wanted.keys()) spent.add(entry); return; }
    for (let entry: Entry | undefined = free; entry;) {
      const index: number = wanted.get(entry)!, left: Entry | undefined = index === start ? undefined : near[index].find(e => e.entry.by === index)?.entry;
      explain(index, entry, true);
      entry = left;
    }
  });
  // A maybe goes last.
  pass(0, false);
  return found;
}

/* ---------- Finding an entry ---------- */

/** Whether every word of a search appears somewhere in an entry. A number also matches its amount. */
export function matchesSearch(data: RecordData, query: string, labels: readonly string[] = []) {
  const words = query.normalize("NFKC").split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = matchText([data.merchant, data.item, data.tag, data.card, data.note, ...labels].filter(filled).join(" "));
  const amounts = [data.amount, data.paid, data.original_amount].filter(v => typeof v === "number").map(v => Math.abs(v as number));
  // An amount can be copied from the page with its sign, or with its code after a space.
  const priced = words.some(word => /\d/.test(word));
  return words.every(word => {
    const plain = matchText(word);
    if (plain && text.includes(plain)) return true;
    if (priced && !/\d/.test(word) && isUnit(word)) return true;
    const bare = word.replace(/^[-−–+]?(\p{L}{0,3}\p{Sc})?[-−–]?|(\p{Sc}|円|元|원)$/gu, "");
    const number = /^[\d.,]*\d[\d.,]*$/.test(bare) ? readNumber(bare.replace(/^[.,]+|[.,]+$/g, ""), 2, false) : "number";
    return typeof number !== "string" && [number].flat().some(value => amounts.includes(value));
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
