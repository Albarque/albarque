import { amountOf, digitsOf, filled, kindOf, parseAmount, roundMoney, splitEvenly, type EntryKind, type NumberResult, type Shop } from "@/lib/extensions/expense-book";
import { transactionCurrency } from "@/lib/extensions/ledger";
import { matchText, type RecordData } from "@/lib/extensions/records";

/** An entry as it is being typed. Amounts stay text until they are saved. */
export type Draft = {
  kind: EntryKind | "refund"; amount: string; merchant: string; category: string; income: string; date: string;
  item: string; tag: string; card: string; note: string;
  /** Empty for the home currency. */
  currency: string;
  /** For a shared cost, `amount` is what was paid and `share` the user's own part of it. */
  shared: boolean; share: string; settled: boolean;
  /** How many share it. While `even` is set, `share` is worked out from the amount instead of typed. */
  people: string; even: boolean;
};
export type DraftField = "amount" | "merchant" | "date" | "currency" | "share";
/** What a typed number was refused for. An unclear one says which two numbers it could be. */
export type NumberProblem = Exclude<NumberResult, { ok: true }>;
export type DraftProblem = { field: DraftField } & (Omit<NumberProblem & { problem: "unclear" }, "ok"> | { problem: Exclude<NumberProblem["problem"], "unclear"> | "missing" | "code" | "zero" | "over" });

export const blankDraft = (date: string): Draft => ({
  kind: "spend", amount: "", merchant: "", category: "", income: "", date, item: "", tag: "", card: "", note: "", currency: "", shared: false, share: "", settled: false, people: "2", even: true,
});

/** The unit a draft is in, and how many decimals that has. */
export function draftUnit(draft: Pick<Draft, "currency">, home: string | null) {
  const currency = draft.currency.trim().toUpperCase() || home;
  return { currency, digits: digitsOf(currency) };
}

/** A change to a draft. An even split follows the amount until someone writes their own share. */
export function changeDraft(draft: Draft, change: Partial<Draft>, home: string | null): Draft {
  const next = { ...draft, ...change, even: "share" in change ? false : "people" in change || change.shared ? true : draft.even };
  // A saved share can be a cent off an even part. It stays as it is until something it depends on changes.
  if (!next.shared || !next.even || !["amount", "people", "currency", "shared"].some(name => name in change)) return next;
  const { currency, digits } = draftUnit(next, home), total = parseAmount(next.amount, digits, currency), people = Number(next.people);
  if (!total.ok || !Number.isInteger(people) || people < 2 || people > 100) return next;
  return { ...next, share: String(splitEvenly(Math.abs(total.value), people, digits).share) };
}

export function draftOf(data: RecordData, home: string | null): Draft {
  const text = (name: string) => filled(data[name]) ? String(data[name]) : "";
  const code = transactionCurrency(data);
  const digits = digitsOf(code || home);
  const amount = (value: number) => String(roundMoney(Math.abs(value), digits));
  const shared = typeof data.paid === "number" || (typeof data.owed === "number" && data.owed > 0);
  const paid = typeof data.paid === "number" ? data.paid : amountOf(data) + Number(data.owed ?? 0);
  // How many shared it isn't kept, but a share that is an even part says so, give or take a cent from rounding or converting.
  const off = (people: number) => Math.round(Math.abs(splitEvenly(paid, people, digits).share - amountOf(data)) * 10 ** digits);
  const [people] = shared && amountOf(data) > 0 ? Array.from({ length: 99 }, (_, i) => i + 2).filter(n => off(n) <= 1).sort((a, b) => off(a) - off(b)) : [];
  return {
    kind: kindOf(data) === "spend" && amountOf(data) < 0 ? "refund" : kindOf(data), amount: amount(shared ? paid : amountOf(data)),
    merchant: text("merchant"), category: text("category"), income: text("income_source"), date: text("date"),
    item: text("item"), tag: text("tag"), card: text("card"), note: text("note"), currency: code === home ? "" : code,
    shared, share: shared ? amount(amountOf(data)) : "", settled: data.settled === true, people: people ? String(people) : shared ? "" : "2", even: !shared || people !== undefined,
  };
}

const REST = /^(?:\d{3}(?:[\s'’]\d{3})*(?:[.,]\d{1,3})?|万|萬|만|万円|\p{Sc}|円|元|원|[A-Z]{3})(?=\s|$)/u;
/**
 * A space after the amount moves on to the shop, but "1 250,50" and "12,50 €" have one inside. Puts the
 * rest of such an amount back once it is typed. `done` is for an entry about to be saved.
 */
export function rejoined(amount: string, merchant: string, digits: number, done: boolean): Pick<Draft, "amount" | "merchant"> | null {
  const rest = REST.exec(merchant)?.[0];
  if (!rest || (!done && rest.length === merchant.length)) return null;
  // Without decimals, three digits after the amount are more likely a shop such as "711".
  if (/^\d/.test(rest) && (!/^\d{1,3}$/.test(amount.trim()) || (!digits && /^\d{3}$/.test(rest)))) return null;
  const whole = `${amount.trim()} ${rest}`, typed = parseAmount(whole, digits);
  return typed.ok || typed.problem === "unclear" ? { amount: whole, merchant: merchant.slice(rest.length).trimStart() } : null;
}

/** The record a draft stands for, or the first thing that keeps it from being saved. */
export function draftData(draft: Draft, home: string | null): { ok: true; data: RecordData } | { ok: false; problem: DraftProblem } {
  const no = (field: DraftField, problem: Exclude<DraftProblem["problem"], "unclear">) => ({ ok: false as const, problem: { field, problem } });
  const misread = (field: DraftField, typed: NumberProblem) => typed.problem === "unclear" ? { ok: false as const, problem: { field, problem: typed.problem, readings: typed.readings } } : no(field, typed.problem);
  const code = draft.currency.trim().toUpperCase();
  if (code && !/^[A-Z]{3}$/.test(code)) return no("currency", "code");
  const { currency: unit, digits } = draftUnit(draft, home);
  const typed = parseAmount(draft.amount, digits, unit);
  if (!typed.ok) return misread("amount", typed);
  if (!typed.value) return no("amount", "zero");
  if (!draft.merchant.trim()) return no("merchant", "missing");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.date)) return no("date", "missing");
  // "-12" means money back, whichever type is chosen.
  const spends = draft.kind === "spend" || draft.kind === "refund";
  const total = Math.abs(typed.value);
  const refund = draft.kind === "refund" || (draft.kind === "spend" && typed.value < 0);
  let share = total;
  const shared = draft.shared && draft.kind === "spend" && !refund;
  if (shared) {
    const own = parseAmount(draft.share, digits, unit);
    if (!own.ok) return misread("share", own);
    if (own.value < 0 || own.value > total) return no("share", "over");
    share = own.value;
  }
  const text = (value: string) => value.trim() || null;
  // Entries from before there was a currency field keep its code in the note. A note that looks like one needs the home currency spelled out.
  const currency = code || (transactionCurrency({ note: draft.note }) ? home : null);
  return { ok: true, data: {
    date: draft.date, amount: refund ? -total : share, merchant: draft.merchant.trim(), kind: spends ? "spend" : draft.kind,
    category: spends ? text(draft.category) : null, income_source: draft.kind === "income" ? text(draft.income) : null,
    tag: spends ? text(draft.tag) : null, item: text(draft.item), card: text(draft.card), note: text(draft.note), currency,
    paid: shared ? total : null, owed: shared ? roundMoney(total - share, digits) : null, settled: shared && draft.settled ? true : null,
  } };
}

/** A new entry without the fields that say nothing. */
export function newEntry(data: RecordData): RecordData {
  return Object.fromEntries(Object.entries(data).filter(([name, value]) => value !== null && !(name === "kind" && value === "spend")));
}

const MONEY = ["amount", "paid", "owed", "currency"];
/** Only what changed since the entry was opened. An amount nobody touched is never written back rounded. */
export function changedFields(before: RecordData, after: RecordData, saved: RecordData, home: string | null): RecordData {
  const changed = Object.keys(after).filter(name => after[name] !== before[name] && !(name === "currency" && (after[name] || home) === (before[name] || home)));
  const money = changed.some(name => MONEY.includes(name));
  const names = new Set([...changed, ...(money ? MONEY : [])]);
  // An old entry may have its currency only in the note. It is written down when the note changes, and so is the home one when the new note looks like a code.
  if (names.has("note") && !filled(saved.currency) && (transactionCurrency(saved) || after.currency)) names.add("currency");
  const patch = Object.fromEntries([...names].map(name => [name, after[name]]));
  // Only a purchase pays a bill, so an entry that stops being one lets go of it.
  if (filled(saved.bill_id) && names.size && (after.kind !== "spend" || Number(after.paid ?? after.amount) <= 0)) patch.bill_id = null;
  return patch;
}

/** How this shop was filed last time. */
export const knownShop = (shops: readonly Shop[], merchant: string) => {
  const key = matchText(merchant);
  return key ? shops.find(shop => matchText(shop.name) === key) : undefined;
};
