import { keptBillDate, nearestBillDate, paidBillDate, settledDate } from "./bills";
import { describe, expect, it } from "vitest";
import {
  billDates, breakdown, findRepeats, forecastMonth, matchesSearch, parseAmount, parseRate, rateText, restOfMonths, roundMoney, shopsOf, splitEvenly, sumMoney, summarise,
  type EntryRow,
} from "./expense-book";
import type { RecordData } from "./records";

let next = 0;
const row = (date: string, amount: number, merchant = "Shop", more: RecordData = {}): EntryRow => ({ id: `e${next++}`, data: { date, amount, merchant, ...more } });
const known = new Set(["groceries", "dining", "housing", "other"]);

describe("adding money", () => {
  it("rounds half away from zero, including amounts stored a hair below the half", () => {
    expect(roundMoney(4.105, 2)).toBe(4.11);
    expect(roundMoney(1.005, 2)).toBe(1.01);
    expect(roundMoney(-4.105, 2)).toBe(-4.11);
    expect(roundMoney(1.2345, 2)).toBe(1.23);
    expect(roundMoney(12.5, 0)).toBe(13);
    expect(Object.is(roundMoney(-0.001, 2), 0)).toBe(true);
  });
  it("keeps a long sum exact", () => {
    expect(sumMoney(Array.from({ length: 10_000 }, () => 0.1), 2)).toBe(1000);
    expect(sumMoney([0.1, 0.2, -0.3], 2)).toBe(0);
  });
  it("keeps the thousandths older splits stored, so their totals don't move", () => {
    expect(sumMoney([3.333, 3.333, 3.333], 2)).toBe(10);
    expect(sumMoney([3.333, 6.667], 2)).toBe(10);
  });
});

describe("month totals", () => {
  const rows = [
    row("2026-12-01", 1450, "Landlord", { category: "housing" }),
    row("2026-12-05", 40.3, "Greenleaf", { category: "groceries", card: "Visa" }),
    row("2026-12-06", -12.3, "Greenleaf", { category: "groceries", card: "visa " }),
    row("2026-12-07", 100, "Shoes", { category: "gone" }),
    row("2026-12-10", 3000, "Employer", { kind: "income" }),
    row("2026-12-11", 500, "Savings", { kind: "transfer" }),
    row("2026-12-12", 80, "Berlin", { currency: "EUR" }),
    row("2026-12-13", 20, "Kiosk", { currency: "USD" }),
    row("2026-12-31", 60, "Party", { category: "dining" }),
    row("2026-11-30", 9, "Before"),
    row("2027-01-01", 9, "After"),
  ];
  it("counts refunds as less spending and leaves out income, transfers, unconverted and later entries", () => {
    expect(summarise(rows, "USD", "2026-12-20", "2026-12-01", "2026-12-31")).toEqual({
      spent: 1598, income: 3000, refunds: 12.3, purchases: 4, later: 60, unconverted: 1,
    });
  });
  it("includes the last day of the month once it arrives", () => {
    expect(summarise(rows, "USD", "2026-12-31", "2026-12-01", "2026-12-31").spent).toBe(1658);
  });
  it.each(["category", "shop", "card"] as const)("splits the total by %s without losing any of it", (group) => {
    const month = rows.filter(r => String(r.data.date).startsWith("2026-12"));
    const parts = breakdown(month, group, "USD", "2026-12-20", known);
    expect(sumMoney(parts.map(p => p.total), 2)).toBe(1598);
  });
  it("counts entries without a card or a known category, and treats card names in any case as one", () => {
    const month = rows.filter(r => String(r.data.date).startsWith("2026-12"));
    expect(breakdown(month, "card", "USD", "2026-12-20", known)).toEqual([
      { key: "", name: "", total: 1570, count: 3 }, { key: "visa", name: "Visa", total: 28, count: 2 },
    ]);
    expect(breakdown(month, "category", "USD", "2026-12-20", known).find(p => p.key === "other")).toMatchObject({ total: 120, count: 2 });
  });
  it("shows yen without decimals", () => {
    expect(summarise([row("2026-12-01", 100.4), row("2026-12-02", 100.4)], "JPY", "2026-12-20", "2026-12-01", "2026-12-31").spent).toBe(201);
  });
});

describe("typing an amount", () => {
  it.each([
    ["12.50", 2, 12.5], ["12,50", 2, 12.5], ["1,250", 2, 1250], ["1,250.75", 2, 1250.75], ["1.250,75", 2, 1250.75], ["1,234,567", 0, 1234567],
    ["１２００円", 0, 1200], ["¥1,200", 0, 1200], ["$ 9.99", 2, 9.99], ["EUR 9,90", 2, 9.9], ["9.90 EUR", 2, 9.9], ["-5", 2, -5], ["−5.5", 2, -5.5],
    ["1.250", 0, 1250], ["3万", 0, 30000], ["1.5万", 0, 15000], ["0.5", 2, 0.5], [".5", 2, 0.5], ["1'200.50", 2, 1200.5], ["3000000", 0, 3000000], ["1.234", 3, 1.234],
    ["1,250万", 0, 12500000], ["1,500만원", 0, 15000000], ["1.25万", 0, 12500], ["1 250,50 €", 2, 1250.5], ["1 380 000", 0, 1380000], ["-€12", 2, -12], ["€ -12", 2, -12], ["12 €", 2, 12], ["3 万", 0, 30000],
  ])("reads %s with %i decimals as %d", (text, digits, value) => {
    expect(parseAmount(text, digits)).toEqual({ ok: true, value });
  });
  it.each([
    ["", 2, "empty"], ["  ", 2, "empty"], ["abc", 2, "number"], ["12 34 x", 2, "number"], ["1,2,3", 2, "number"], ["12.345", 2, "decimals"], ["1.005", 2, "decimals"],
    ["1250.123", 2, "decimals"], ["12.5", 0, "decimals"], ["200000000000", 0, "large"], ["12.3456", 3, "decimals"],
    ["12€50", 2, "number"], ["5€90", 2, "number"], ["12元5", 2, "number"], ["12 50", 2, "number"], ["12'50", 2, "number"],
  ])("refuses %j with %i decimals: %s", (text, digits, problem) => {
    expect(parseAmount(text, digits)).toEqual({ ok: false, problem });
  });
});

describe("a currency typed with an amount", () => {
  it.each([
    ["€40", 2, "EUR", 40], ["40 eur", 2, "EUR", 40], ["$12.50", 2, "CAD", 12.5], ["CA$12.50", 2, "CAD", 12.5], ["US$12", 2, "USD", 12], ["¥1,200", 0, "JPY", 1200], ["CN¥20", 2, "CNY", 20],
    ["元20", 2, "CNY", 20], ["12000원", 0, "KRW", 12000], ["NT$300", 2, "TWD", 300], ["Rs.500", 2, "INR", 500], ["1,50,000", 2, "INR", 150000], ["12,34,567.50", 2, "INR", 1234567.5], ["£5", 2, null, 5],
  ] as const)("reads %s with %i decimals in %s", (text, digits, unit, value) => expect(parseAmount(text, digits, unit)).toEqual({ ok: true, value }));
  it.each([["€40", 2, "USD"], ["40 EUR", 2, "USD"], ["$12", 0, "JPY"], ["12000원", 2, "USD"], ["CA$12", 2, "USD"], ["US$12", 2, "CAD"], ["£5", 2, "EUR"]] as const)("asks about %s with %i decimals in %s", (text, digits, unit) =>
    expect(parseAmount(text, digits, unit)).toEqual({ ok: false, problem: "unit" }));
  it("doesn't take a word for a currency", () => expect(parseAmount("12 oz", 2, "USD")).toEqual({ ok: false, problem: "number" }));
});

describe("a number that can be read two ways", () => {
  it.each([["1.250", 2, 1250, 1.25], ["-1.250", 2, -1250, -1.25], ["€ 12.500", 2, 12500, 12.5], ["1,234", 3, 1234, 1.234], ["1.250万", 0, 12500000, 12500]] as const)("asks about the amount %s with %i decimals", (text, digits, ...readings) => {
    expect(parseAmount(text, digits)).toEqual({ ok: false, problem: "unclear", readings });
  });
  it.each([["1,380", 1380, 1.38], ["1.380", 1380, 1.38], ["16,250", 16250, 16.25], ["26,300", 26300, 26.3], ["151.234", 151234, 151.234], ["１，３８０", 1380, 1.38]])("asks about the rate %s", (text, ...readings) => {
    expect(parseRate(text)).toEqual({ ok: false, problem: "unclear", readings });
  });
  it.each([
    ["1380", 1380], ["1.38", 1.38], ["1,38", 1.38], ["1,3805", 1.3805], ["0,725", 0.725], ["0.0067", 0.0067], ["0,0067", 0.0067], ["1,380.5", 1380.5], ["1.380,5", 1380.5], ["1,380,000", 1380000],
    ["1 380", 1380], ["1'380", 1380], ["1380 KRW", 1380], ["149.3", 149.3],
  ])("reads the rate %s as %d", (text, value) => expect(parseRate(text)).toEqual({ ok: true, value }));
  it.each([["", "empty"], ["0", "number"], ["-1.2", "number"], ["-1,380", "number"], ["1,38.5", "number"], ["about 3", "number"], ["20000000", "large"]])("refuses the rate %j: %s", (text, problem) => {
    expect(parseRate(text)).toEqual({ ok: false, problem });
  });
  it("reads back either answer as the number that was meant", () => {
    for (const text of ["1,380", "16.250", "151.234"]) {
      const asked = parseRate(text);
      if (asked.ok || asked.problem !== "unclear") throw new Error(text);
      for (const value of asked.readings) expect(parseRate(rateText(value))).toEqual({ ok: true, value });
    }
  });
});

describe("sharing a cost", () => {
  it.each([[10, 3, 2, 3.34, 6.66], [8.21, 2, 2, 4.11, 4.1], [1000, 3, 0, 334, 666], [0.01, 2, 2, 0.01, 0], [100, 7, 2, 14.32, 85.68]])(
    "splits %d between %i people with %i decimals", (paid, people, digits, share, owed) => {
      const split = splitEvenly(paid, people, digits);
      expect(split).toEqual({ share, owed });
      expect(sumMoney([split.share, split.owed], digits)).toBe(paid);
    });
});

describe("where the month is heading", () => {
  it("doesn't multiply a rent paid on the 1st", () => {
    expect(forecastMonth({ spent: 1450, known: 0, rest: [3000, 3400, 3200], digits: 2, lastDay: false })).toEqual({ amount: 4650, basis: "usual", months: 3, known: 0 });
  });
  it("only adds what is already planned when there is no earlier month", () => {
    expect(forecastMonth({ spent: 1450, known: 65.99, rest: [], digits: 2, lastDay: false })).toEqual({ amount: 1515.99, basis: "known", months: 0, known: 65.99 });
  });
  it("never forecasts less than what is already planned", () => {
    expect(forecastMonth({ spent: 100, known: 900, rest: [200], digits: 2, lastDay: false }).amount).toBe(1000);
  });
  it("is what was spent on the last day", () => {
    expect(forecastMonth({ spent: 100, known: 0, rest: [500], digits: 2, lastDay: true }).amount).toBe(100);
  });
  it("uses only the part of earlier months after today, and only months recorded from the start", () => {
    const rows = [
      row("2026-11-01", 1450), row("2026-11-25", 200), row("2026-11-30", 50),
      row("2026-10-20", 5), row("2026-10-21", 300), row("2026-10-28", 40, "Berlin", { currency: "EUR" }),
      row("2026-09-15", 10), row("2026-09-25", 9999),
    ];
    expect(restOfMonths(rows, "USD", "2026-12-20", "2026-09-15")).toEqual([250, 300]);
    expect(restOfMonths(rows, "USD", "2026-12-20", "2026-09-02")).toEqual([250, 300, 9999]);
    expect(restOfMonths(rows, "USD", "2026-12-20", null)).toEqual([]);
  });
});

describe("bills in a month", () => {
  it("finds every date, keeping the 31st at the end of short months", () => {
    expect(billDates({ anchor: "2026-01-31", cycle: "monthly" }, "2026-02-01", "2026-03-31")).toEqual(["2026-02-28", "2026-03-31"]);
    expect(billDates({ anchor: "2026-12-04", cycle: "weekly" }, "2026-12-01", "2026-12-31")).toEqual(["2026-12-04", "2026-12-11", "2026-12-18", "2026-12-25"]);
    expect(billDates({ anchor: "2027-01-05", cycle: "monthly" }, "2026-12-01", "2026-12-31")).toEqual([]);
    expect(billDates({ service: "No schedule" }, "2026-12-01", "2026-12-31")).toEqual([]);
  });
});

describe("telling a repeat from a new purchase", () => {
  it("matches the shop inside a longer bank description within three days", () => {
    const existing = [row("2026-12-10", 12.5, "Lidl")];
    expect(findRepeats([{ date: "2026-12-12", amount: 12.5, merchant: "LIDL SAGT DANKE 4432" }], existing, "EUR")[0]).toMatchObject({ id: existing[0].id, sure: true });
    expect(findRepeats([{ date: "2026-12-14", amount: 12.5, merchant: "LIDL" }], existing, "EUR")).toEqual([null]);
    expect(findRepeats([{ date: "2026-12-10", amount: 12.51, merchant: "LIDL" }], existing, "EUR")).toEqual([null]);
  });
  it("is only a maybe when the name differs", () => {
    expect(findRepeats([{ date: "2026-12-10", amount: 3.5, merchant: "SQ *Blue Bottle" }], [row("2026-12-10", 3.5, "Cafe")], "USD")[0]).toMatchObject({ sure: false });
  });
  it("lets one entry explain one row, so two equal coffees stay two", () => {
    const coffee = { date: "2026-12-10", amount: 3.5, merchant: "Cafe" };
    const found = findRepeats([coffee, coffee], [row("2026-12-10", 3.5, "Cafe")], "USD");
    expect(found.filter(Boolean)).toHaveLength(1);
  });
  it("gives an entry to the row that surely repeats it before one that might", () => {
    const existing = [row("2026-12-10", 9, "Cinema")];
    const found = findRepeats([{ date: "2026-12-10", amount: 9, merchant: "Kiosk" }, { date: "2026-12-10", amount: 9, merchant: "Cinema" }], existing, "USD");
    expect(found.map(Boolean)).toEqual([false, true]);
  });
  it("matches equal purchases on the day each was made, whichever way the statement is sorted", () => {
    const existing = [row("2026-12-01", 4.5, "Cafe"), row("2026-12-03", 4.5, "Cafe")];
    const lines = ["2026-12-04", "2026-12-03", "2026-12-02", "2026-12-01"].map(date => ({ date, amount: 4.5, merchant: "CAFE 12" }));
    expect(findRepeats(lines, existing, "USD").map(r => r?.date)).toEqual([undefined, "2026-12-03", undefined, "2026-12-01"]);
    expect(findRepeats([...lines].reverse(), existing, "USD").map(r => r?.date)).toEqual(["2026-12-01", undefined, "2026-12-03", undefined]);
  });
  it("finds a daily purchase the bank posts a day or two later, whichever way the statement is sorted", () => {
    const coffees = (...days: number[]) => days.map(d => row(`2026-12-${String(d).padStart(2, "0")}`, 4.5, "Cafe"));
    const posted = (...days: number[]) => days.map(d => ({ date: `2026-12-${String(d).padStart(2, "0")}`, amount: 4.5, merchant: "CAFE 12" }));
    for (const [made, booked] of [[[7, 8, 9, 10, 11], [12, 11, 10, 9, 8]], [[7, 8, 9, 10, 11], [13, 12, 11, 10, 9]], [[1, 3], [3, 6]]]) for (const lines of [posted(...booked), posted(...booked).reverse()]) {
      const found = findRepeats(lines, coffees(...made), "USD");
      expect(found.every(r => r?.sure)).toBe(true);
      expect(new Set(found.map(r => r?.id)).size).toBe(made.length);
    }
    // One more on the statement than there are entries is still one new purchase.
    expect(findRepeats(posted(8, 9, 10, 11, 12), coffees(7, 8, 9, 10), "USD").filter(r => !r)).toHaveLength(1);
  });
  it("compares a shared cost by what was paid, and a converted one by what it was before", () => {
    const shared = row("2026-12-10", 20, "Trattoria", { paid: 60, owed: 40 });
    const converted = row("2026-12-11", 110, "Hotel", { currency: "USD", original_amount: 100, original_currency: "EUR" });
    expect(findRepeats([{ date: "2026-12-10", amount: 60, merchant: "Trattoria" }, { date: "2026-12-11", amount: 100, merchant: "Hotel", currency: "EUR" },
      { date: "2026-12-11", amount: 100, merchant: "Hotel" }], [shared, converted], "USD").map(r => r?.id)).toEqual([shared.id, converted.id, undefined]);
    const old = row("2026-12-10", 30, "Trattoria", { owed: 60 });
    expect(findRepeats([{ date: "2026-12-10", amount: 90, merchant: "Trattoria" }, { date: "2026-12-10", amount: 30, merchant: "Trattoria" }], [old], "USD").map(r => r?.id)).toEqual([old.id, undefined]);
  });

  it("never takes money that came in for a purchase", () => {
    const spent = row("2026-12-10", 50, "Ana"), moved = row("2026-12-12", 80, "Savings", { kind: "transfer" });
    expect(findRepeats([{ date: "2026-12-10", amount: 50, merchant: "Ana", kind: "income" }, { date: "2026-12-12", amount: 80, merchant: "Savings", kind: "spend" }], [spent, moved], "USD").map(r => r?.id)).toEqual([undefined, moved.id]);
  });

  it("finds an entry the user filed another way than the file suggests", () => {
    const income = row("2026-12-10", 900, "J SMITH", { kind: "income" }), back = row("2026-12-11", -60, "Shoe store", { category: "shopping" }), moved = row("2026-12-12", 25, "Wallet", { kind: "transfer" });
    const ids = (...lines: Parameters<typeof findRepeats>[0]) => findRepeats(lines, [income, back, moved], "USD").map(r => r?.id);
    // The file doesn't say which way this money went, and the next one was offered as income, then as a transfer.
    expect(ids({ date: "2026-12-10", amount: 900, merchant: "J Smith", kind: "spend", unsure: true })).toEqual([income.id]);
    expect(ids({ date: "2026-12-11", amount: 60, merchant: "Shoe store", kind: "income" })).toEqual([back.id]);
    expect(ids({ date: "2026-12-11", amount: 60, merchant: "Shoe store", kind: "transfer" })).toEqual([back.id]);
    expect(ids({ date: "2026-12-12", amount: -25, merchant: "Wallet", kind: "spend" })).toEqual([moved.id]);
    // A purchase isn't its own refund, and money in from someone else on that day is no more than the same number.
    expect(ids({ date: "2026-12-11", amount: 60, merchant: "Shoe store", kind: "spend" }, { date: "2026-12-10", amount: 900, merchant: "J Smith", kind: "spend" }, { date: "2026-12-11", amount: 60, merchant: "Ana", kind: "income" })).toEqual([undefined, undefined, undefined]);
  });

  it("matches an entry from an earlier statement only on the same day", () => {
    const fares = (source: string) => [12, 13, 14, 15].map(day => row(`2026-12-${day}`, 3.2, "Metro", { source }));
    const lines = [15, 16, 17, 18, 19].map(day => ({ date: `2026-12-${day}`, amount: 3.2, merchant: "Metro", kind: "spend" as const }));
    expect(findRepeats(lines, fares("statement"), "USD").map(r => r?.date)).toEqual(["2026-12-15", undefined, undefined, undefined, undefined]);
    for (const source of ["manual", "email"]) expect(findRepeats(lines, fares(source), "USD").filter(Boolean)).toHaveLength(4);
  });

  it("compares a long file of equal amounts in good time", () => {
    const day = (i: number) => `2026-${String(1 + Math.floor(i / 28) % 12).padStart(2, "0")}-${String(1 + i % 28).padStart(2, "0")}`;
    const rows = Array.from({ length: 6000 }, (_, i) => row(day(i % 300), 2.5, "Metro"));
    const lines = Array.from({ length: 6300 }, (_, i) => ({ date: day(i % 300), amount: 2.5, merchant: "Metro" }));
    const start = performance.now();
    expect(findRepeats(lines, rows, "USD").filter(Boolean)).toHaveLength(6000);
    expect(performance.now() - start).toBeLessThan(5000);
  });
});

describe("finding an entry", () => {
  const data = { merchant: "Café Müller", item: "Birthday dinner", tag: "cake", amount: -1250.5, card: "Visa ··4821" };
  it.each(["cafe", "MÜLLER birthday", "4821", "1250.50", "1,250.5", "cake visa", "", "$1,250.50", "−1250.50", "-€1,250.50", "1250.50 EUR"])("finds it with %j", query => expect(matchesSearch(data, query)).toBe(true));
  it.each(["tea", "cafe tea", "125", "$125", "EUR"])("doesn't find it with %j", query => expect(matchesSearch(data, query)).toBe(false));
  it("also searches the category's name", () => expect(matchesSearch({ merchant: "X", amount: 1 }, "外食", ["外食"])).toBe(true));
});

it("remembers how a shop's latest entry was filed", () => {
  expect(shopsOf([row("2026-12-02", 5, "Lidl", { category: "groceries" }), row("2026-12-01", 5, "LIDL", { category: "dining", card: "Visa" }), row("2026-12-01", 5, "Zoo")]))
    .toEqual([{ name: "Lidl", category: "groceries", kind: "spend", card: "Visa", count: 2 }, { name: "Zoo", category: null, kind: "spend", card: null, count: 1 }]);
});

describe("the date a payment counts for", () => {
  it.each([
    ["monthly", "2026-01-31", "2026-12-14", "2026-11-30"], ["monthly", "2026-01-05", "2026-12-14", "2026-12-05"], ["monthly", "2026-01-05", "2026-12-30", "2027-01-05"],
    ["weekly", "2026-12-02", "2026-12-05", "2026-12-02"], ["weekly", "2026-12-02", "2026-12-07", "2026-12-09"], ["yearly", "2026-03-01", "2026-02-20", "2026-03-01"],
    // Before the first scheduled payment there is still a nearest one, or it was for an earlier time.
    ["monthly", "2027-01-05", "2026-12-05", null], ["monthly", "2027-01-05", "2026-12-22", "2027-01-05"], ["monthly", "2027-03-31", "2027-03-02", null], ["weekly", "2026-12-16", "2026-12-12", null],
    ["weekly", "2026-12-16", "2026-12-13", "2026-12-16"], ["quarterly", "2027-01-10", "2026-12-20", "2027-01-10"], ["yearly", "2027-01-10", "2026-05-01", null],
  ])("%s from %s, paid %s", (cycle, anchor, day, due) => { expect(nearestBillDate({ cycle, anchor }, day)).toBe(due); });
  it("takes a payment made since a bill was added for its first date", () => {
    const rent = { cycle: "monthly", anchor: "2026-12-28" };
    expect(paidBillDate(rent, "2026-12-01", "2026-11-30")).toBe("2026-12-28");
    expect(paidBillDate(rent, "2026-12-01")).toBeNull();
    expect(paidBillDate(rent, "2026-12-05", "2026-12-29")).toBeNull();
    expect(paidBillDate(rent, "2026-11-28", "2026-11-01")).toBeNull();
    expect(paidBillDate(rent, "2026-12-30", "2026-11-30")).toBe("2026-12-28");
    // Further away than any payment that is read for the month.
    expect(paidBillDate({ cycle: "yearly", anchor: "2026-12-28" }, "2026-03-01", "2026-02-01")).toBeNull();
  });
  it("takes a late payment for the date that is still open, and an early one for the next", () => {
    const rent = { cycle: "monthly", anchor: "2026-01-05" }, dates = (open: string[], paid: string[] = []) => ({ open, paid, earlier: [] });
    expect(settledDate(rent, "2026-12-24", dates(["2026-12-05"]))).toBe("2026-12-05");
    expect(settledDate(rent, "2026-12-24", dates([], ["2026-12-05"]))).toBe("2027-01-05");
    expect(settledDate(rent, "2027-01-03", dates(["2026-12-05"]))).toBe("2027-01-05");
    // Already paid, so what is still open is the only one left for it.
    expect(settledDate(rent, "2027-01-03", dates(["2026-12-05"], ["2027-01-05"]))).toBe("2026-12-05");
    // An old entry belongs to its own month, whatever is overdue now.
    expect(settledDate(rent, "2026-11-05", dates(["2026-12-05"]))).toBe("2026-11-05");
  });
  it("keeps a date written down with a payment while the schedule moves by a few days", () => {
    expect(keptBillDate({ cycle: "monthly", anchor: "2026-12-10" }, "2026-12-05")).toBe("2026-12-10");
    expect(keptBillDate({ cycle: "monthly", anchor: "2026-12-20" }, "2026-12-05")).toBeNull();
    expect(keptBillDate({ cycle: "weekly", anchor: "2026-12-04" }, "2026-12-11")).toBe("2026-12-11");
  });
});
