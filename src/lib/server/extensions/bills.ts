import { needsConversion, transactionCurrency } from "@/lib/extensions/ledger";
import { EXPENSE_BOOK, BILL_REACH, keptBillDate, missedDate, nextBillDate, paidBillDate, type BillDates, type BillOverview, type BillRow } from "@/lib/extensions/bills";
import { amountOf, billDates, filled, kindOf, type EntryRow } from "@/lib/extensions/expense-book";
import { addDays, matchText, monthEnd, monthStart, type RecordData } from "@/lib/extensions/records";
import { readAll } from "./read-all";
import type { ExtensionContext } from "./runtime";
import { ExtensionError, type StoredRecord } from "./store";
import { cancellationFor } from "./bill-discovery";
export type Preference = "mail" | "online" | "desktop";
const preferenceKey = (c: ExtensionContext, key: Preference) => `bill-pref:${c.install.installedAt}:${key}`;
export async function billPreference(c: ExtensionContext, key: Preference) {
  const record = await c.records.get("bill_preferences", c.records.keyedId(preferenceKey(c, key)));
  return record?.data[key === "mail" ? "mail_since" : key];
}
export async function setBillPreference(c: ExtensionContext, key: Preference, enabled: boolean) {
  if (c.manifest.id !== EXPENSE_BOOK) throw new ExtensionError("invalid");
  const data = key === "mail" ? { mail_since: enabled ? new Date().toISOString() : null } : { [key]: enabled };
  await c.records.insert("bill_preferences", data, { key: preferenceKey(c, key) });
}
/** Any bill for this service, whatever its status, so a dismissed one isn't suggested again. */
function knownBill(bills: StoredRecord[], service: unknown, biller: unknown) {
  const name = matchText(service);
  return bills.some(r => matchText(r.data.service) === name && (!biller || !r.data.biller || matchText(r.data.biller) === matchText(biller)));
}
const billIdentity = (service: unknown, biller: unknown) => `bill:${matchText(service)}:${matchText(biller)}`;
export async function suggestBill(c: ExtensionContext, data: RecordData, evidence: Record<string, unknown>, existing?: StoredRecord[]) {
  const service = matchText(data.service);
  if (!service) return;
  if (knownBill(existing ?? await c.records.list("bills"), data.service, data.biller)) return;
  return c.records.insertOnce("bills", { ...data, status: "review" }, billIdentity(data.service, data.biller), evidence);
}
type Candidate = { data: RecordData; evidence: Record<string, unknown> };
// Three consecutive months, once a month at roughly the same day and price.
// Three visits to a shop within one month do not qualify. `expenses` is newest first.
export function repeatingCandidates(expenses: StoredRecord[], bills: StoredRecord[], currency: string): Candidate[] {
  const groups = new Map<string, StoredRecord[]>();
  for (const r of expenses) {
    if (needsConversion(r.data, currency)) continue;
    const merchant = matchText(r.data.merchant);
    // Income and moves between the user's own accounts (top-ups, card payments) are never bills.
    if (!merchant || !(Number(typeof r.data.paid === "number" ? r.data.paid : r.data.amount) > 0) || r.data.bill_id || r.data.kind === "income" || r.data.kind === "transfer") continue;
    const group = groups.get(merchant) ?? [];
    group.push(r);
    groups.set(merchant, group);
  }
  const found: Candidate[] = [];
  for (const group of groups.values()) {
    if (group.length < 3) continue;
    const last = group.slice(0, 3);
    const [a, b, d] = last.map(r => String(r.data.date));
    const gap = (end: string, start: string) => (Date.parse(end) - Date.parse(start)) / 86400000;
    if ([gap(a, b), gap(b, d)].some(days => days < 26 || days > 35)) continue;
    // A split payment repeats as what was paid in total, not the user's share.
    const charged = (r: StoredRecord) => Number(typeof r.data.paid === "number" ? r.data.paid : r.data.amount);
    const [amount, ...rest] = last.map(charged);
    if (rest.some(value => Math.abs(value - amount) > amount * .15)) continue;
    const merchant = last[0].data.merchant;
    if (knownBill(bills, merchant, null)) continue;
    // A charge on a short month's last day (Feb 28) stands for a later day (31st). The anchor is the
    // next payment unless that falls in a short month and would move every later payment earlier;
    // then it is the past charge with the latest day, and the schedule clamps it in short months.
    const latestDay = last.map(r => String(r.data.date)).reduce((best, date) => date.slice(8) > best.slice(8) ? date : best, a);
    const next = nextBillDate(latestDay, "monthly", addDays(a, 1));
    const anchor = next && next.slice(8) === latestDay.slice(8) ? next : latestDay;
    // A statement merchant doesn't establish who manages a subscription.
    found.push({ data: { service: merchant, amount, currency: currency || null, anchor, cycle: "monthly", estimated: true },
      evidence: { kind: "pattern", quote: last.map(r => `${r.data.date}: ${charged(r)}`).join(" · ") } });
  }
  return found;
}
/** Saves repeating charges as suggestions. Only on an explicit request ("Find repeating charges"). */
export async function suggestRepeating(c: ExtensionContext, expenses: StoredRecord[], bills: StoredRecord[], currency: string) {
  let created = 0;
  for (const { data, evidence } of repeatingCandidates(expenses, bills, currency)) {
    if (await suggestBill(c, data, evidence, bills)) created++;
  }
  return created;
}
function paymentPeriod(bill: RecordData, expense: Pick<StoredRecord, "data">) {
  const day = String(expense.data.date);
  const due = nextBillDate(bill.anchor, bill.cycle, addDays(day, -3));
  return due && due <= addDays(day, 3) ? due : null;
}
function matchesMerchant(bill: RecordData, merchant: unknown) {
  const name = matchText(merchant);
  if (!name) return false;
  if (name === matchText(bill.service)) return true;
  const provider = matchText(bill.biller);
  // App-store and processor charges don't identify which service was paid for.
  return provider === name && !["apple", "appstore", "appleappstore", "applecombill", "googleplay", "paypal", "stripe", "paddle"].includes(provider);
}
/** What an entry cost in one currency: what was paid, or what that was before it was converted. */
function costIn(data: RecordData, code: string, home: string) {
  const [paid, amount] = (transactionCurrency(data) || home) === code ? [data.paid, data.amount]
    : filled(data.original_currency) && data.original_currency.toUpperCase() === code ? [data.original_paid, data.original_amount] : [];
  return typeof paid === "number" ? paid : typeof amount === "number" ? amount : null;
}
const codeOf = (bill: RecordData, home: string) => filled(bill.currency) ? bill.currency.toUpperCase() : home;
/** Whether an entry cost what the bill says. An estimate, or a bill without an amount, fits any. */
function costs(bill: RecordData, entry: RecordData, home: string) {
  const cost = costIn(entry, codeOf(bill, home), home);
  return cost !== null && (bill.estimated || !bill.amount || cost === bill.amount);
}
export type BillPayment = { id: string; title: string; amount: number; date: string; period: string; billId: string | null; /** Its amount is still in another currency, so it settles its date but isn't in any total. */ waiting: boolean };
/** A day no later than the one a bill was added on, wherever the user was. */
const addedOn = (bill: StoredRecord) => addDays(bill.createdAt.slice(0, 10), -1);
/** For each bill with payments linked since it was added, the day of the first one. */
function firstLinked(bills: readonly StoredRecord[], entries: readonly Pick<StoredRecord, "data">[]) {
  const first = new Map<string, string>(), added = new Map(bills.map(b => [b.id, addedOn(b)]));
  for (const { data } of entries) {
    const bill = String(data.bill_id ?? ""), date = String(data.date);
    if (added.has(bill) && date >= added.get(bill)! && !((first.get(bill) ?? "9999") <= date)) first.set(bill, date);
  }
  return first;
}
/** Every charge up to today with the bill it paid, if one is linked or clearly matches. Newest first, like `expenses`. */
export function billPayments(tracked: readonly StoredRecord[], expenses: readonly Pick<StoredRecord, "id" | "data">[], currency: string): BillPayment[] {
  const payments: BillPayment[] = [], first = firstLinked(tracked, expenses);
  for (const exp of expenses) {
    const waiting = needsConversion(exp.data, currency);
    const { merchant, date, bill_id: explicit, bill_due: settled, kind, paid } = exp.data;
    // Income and transfers never pay a bill; a split payment matches on what was paid in total.
    if (kind === "income" || kind === "transfer") continue;
    const amount = typeof paid === "number" ? paid : exp.data.amount;
    if (typeof amount !== "number" || amount <= 0 || typeof date !== "string") continue;
    const matches = explicit ? tracked.filter(b => b.id === explicit) : tracked.filter(b =>
      matchesMerchant(b.data, merchant) && (currency ? costs(b.data, exp.data, currency) : b.data.estimated || !b.data.amount || amount === b.data.amount) && paymentPeriod(b.data, exp));
    const bill = matches.length === 1 ? matches[0] : null;
    if (waiting && !explicit && !bill) continue;
    // What was written down when it was recorded comes first. Without that, the day has to tell.
    const period = explicit && filled(settled) ? (bill && keptBillDate(bill.data, settled)) ?? settled : bill && ((explicit ? paidBillDate(bill.data, date, first.get(bill.id) === date ? addedOn(bill) : undefined) : null) ?? paymentPeriod(bill.data, exp));
    payments.push({ id: exp.id, title: String(merchant), amount, date, period: period ?? date, billId: bill?.id ?? (explicit ? String(explicit) : null), waiting });
  }
  return payments;
}
/** One scheduled payment and what became of it. */
export type ScheduledPayment = {
  bill: StoredRecord; due: string; state: "open" | "paid" | "skipped";
  /** The entry that paid it. */
  entry?: string;
  /** An entry that looks like the payment but isn't linked. */
  maybe?: EntryRow;
};
/** The first and last days whose payments can count for a date in this month or, for `scheduleOf`, in the one before. */
export const paymentsFrom = (month: string) => addDays(monthStart(month, -1), -BILL_REACH);
export const paymentsTo = (month: string) => addDays(monthEnd(month), BILL_REACH);
/** How well an entry fits a date nobody has paid: 2 by its name, 1 only by what it cost, 0 not at all. */
function likelyPayment({ bill: { data }, due }: ScheduledPayment, entry: RecordData, home: string, since: string | undefined): 0 | 1 | 2 {
  const date = String(entry.date), cost = costIn(entry, codeOf(data, home), home), amount = typeof data.amount === "number" ? data.amount : null;
  if (filled(entry.bill_id) || kindOf(entry) !== "spend" || amountOf(entry) < 0 || (cost !== null && cost <= 0) || date < addDays(due, -6) || date > addDays(due, 10) || paidBillDate(data, date, since) !== due) return 0;
  // Under exactly its name and around its day, a price that changed doesn't matter.
  if (matchesMerchant(data, entry.merchant) && date >= addDays(due, -3) && date <= addDays(due, 3)) return 2;
  const shop = matchText(entry.merchant), names = [matchText(data.service), matchText(data.biller)].filter(n => n.length > 2);
  const named = shop.length > 2 && names.some(n => shop.includes(n) || n.includes(shop));
  // Without knowing what it cost in the bill's currency, only the name can tell.
  if (named && (amount === null || cost === null || Math.abs(cost - amount) <= amount * 0.3)) return 2;
  return amount !== null && cost === amount ? 1 : 0;
}
/**
 * The payments scheduled in a month and which of them are still open. This month, Recurring bills
 * and the forecast all ask here, so they can't disagree. `entries` run from `paymentsFrom(month)` to
 * `paymentsTo(month)`. `earlier` has what the month before left open since the bill was added.
 */
export function scheduleOf(bills: readonly StoredRecord[], entries: readonly EntryRow[], home: string, month: string) {
  const active = bills.filter(b => b.data.status === "active");
  const payments = billPayments(active, entries, home);
  const linked = new Set(payments.filter(p => p.billId).map(p => p.id));
  const scheduled: ScheduledPayment[] = [], earlier: ScheduledPayment[] = [], added = new Map<string, string>(), first = firstLinked(active, entries);
  for (const bill of active) {
    const { data } = bill, since = first.has(bill.id) ? undefined : addedOn(bill);
    if (since) added.set(bill.id, since);
    for (const due of billDates(data, monthStart(month, -1), monthEnd(month))) {
      const entry = payments.find(p => p.billId === bill.id && p.period === due)?.id;
      const state = entry ? "paid" : filled(data.skipped) && due <= data.skipped ? "skipped" : "open";
      const one: ScheduledPayment = { bill, due, state, entry };
      if (due >= month) scheduled.push(one);
      else if (state === "open" && due >= addedOn(bill)) earlier.push(one);
    }
  }
  // An entry is offered to a bill it is named after before one that only costs the same.
  const open = [...earlier, ...scheduled].filter(p => p.state === "open").sort((a, b) => a.due.localeCompare(b.due));
  for (const likeness of [2, 1]) for (const one of open) {
    if (one.maybe) continue;
    const near = ({ data }: EntryRow) => Math.abs(Date.parse(String(data.date)) - Date.parse(one.due));
    one.maybe = entries.filter(e => !linked.has(e.id) && likelyPayment(one, e.data, home, added.get(one.bill.id)) === likeness).sort((a, b) => near(a) - near(b))[0];
    if (one.maybe) linked.add(one.maybe.id);
  }
  return { scheduled, earlier, payments, added };
}
function datesOf(bill: StoredRecord, { scheduled, earlier, payments, added }: ReturnType<typeof scheduleOf>): BillDates {
  const open = (list: readonly ScheduledPayment[]) => list.filter(p => p.bill.id === bill.id && p.state === "open");
  const clear = (list: readonly ScheduledPayment[]) => open(list).filter(p => !p.maybe).map(p => p.due);
  return { open: clear(scheduled), earlier: clear(earlier), asked: open([...earlier, ...scheduled]).find(p => p.maybe)?.due,
    paid: payments.filter(p => p.billId === bill.id).map(p => p.period), added: added.get(bill.id) };
}
export async function billOverview(c: ExtensionContext, findPatterns = false): Promise<BillOverview> {
  const month = monthStart(c.today);
  const [initial, entries, settings, mail, desktop, online, activity] = await Promise.all([
    c.records.list("bills"), readAll(c, { from: addDays(c.today, -370), to: paymentsTo(month) }), c.records.single("settings"),
    billPreference(c, "mail"), billPreference(c, "desktop"), billPreference(c, "online"), c.records.list("bill_activity"),
  ]);
  // The settings form stores what was typed, such as "eur"; bills use ISO codes.
  const currency = String(settings?.data.currency || "").trim().toUpperCase();
  const expenses = entries.filter(r => String(r.data.date) <= c.today);
  const added = findPatterns ? await suggestRepeating(c, expenses, initial, currency) : 0;
  const bills = (added ? await c.records.list("bills") : initial).filter(r => r.data.status !== "dismissed");
  const tracked = bills.filter(r => r.data.status === "active");
  const links = new Map<string, { date: string; amount: number }>(), latest = new Map<string, { date: string; period: string }>();
  const charges: BillOverview["charges"] = [];
  const schedule = scheduleOf(tracked, entries, currency, month);
  const dates = Object.fromEntries(tracked.map(b => [b.id, datesOf(b, schedule)]));
  for (const { period, waiting, ...charge } of schedule.payments) {
    const { billId, date, amount } = charge;
    // A payment entered for a later day settles its date, but hasn't been made.
    if (date > c.today) continue;
    const known = billId && tracked.some(b => b.id === billId) ? billId : null;
    // The newest payment can be a late one, for a date before the last one paid.
    const last = known && latest.get(known);
    if (known) latest.set(known, last ? { date: last.date, period: period > last.period ? period : last.period } : { date, period });
    if (waiting) continue;
    if (known && !links.has(known)) links.set(known, { date, amount });
    charges.push(charge);
  }
  const cache = new Map(activity.map(r => [r.id, r]));
  const rows: BillRow[] = bills.map(b => {
    const lastPayment = links.get(b.id);
    const paid = new Set(dates[b.id]?.paid);
    const from = filled(b.data.skipped) && b.data.skipped >= c.today ? addDays(b.data.skipped, 1) : c.today;
    let due = b.data.status === "ended" ? null : nextBillDate(b.data.anchor, b.data.cycle, from);
    while (due && paid.has(due)) due = nextBillDate(b.data.anchor, b.data.cycle, addDays(due, 1));
    return { id: b.id, data: b.data, due, lastPayment, cancellation: cancellationFor(b, cache, c),
      evidence: typeof b.source?.quote === "string" ? b.source.quote : undefined,
      messageId: typeof b.source?.messageId === "string" ? b.source.messageId : undefined,
      missed: missedDate(b.data, latest.get(b.id), c.today) };
  }).sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999"));
  return { today: c.today, currency, rows, dates, charges: charges.slice(0, 150), preferences: { mail: Boolean(mail), online: !!online, desktop: !!desktop } };
}
