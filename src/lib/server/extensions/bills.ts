import { needsConversion } from "@/lib/extensions/ledger";
import { EXPENSE_BOOK, missedDate, nearestBillDate, nextBillDate, type BillOverview, type BillRow } from "@/lib/extensions/bills";
import { addDays, matchText, type RecordData } from "@/lib/extensions/records";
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
export type BillPayment = { id: string; title: string; amount: number; date: string; period: string; billId: string | null };
/** Every charge up to today with the bill it paid, if one is linked or clearly matches. Newest first, like `expenses`. */
export function billPayments(tracked: readonly StoredRecord[], expenses: readonly Pick<StoredRecord, "id" | "data">[], currency: string): BillPayment[] {
  const payments: BillPayment[] = [];
  for (const exp of expenses) {
    if (needsConversion(exp.data, currency)) continue;
    const { merchant, date, bill_id: explicit, kind, paid } = exp.data;
    // Income and transfers never pay a bill; a split payment matches on what was paid in total.
    if (kind === "income" || kind === "transfer") continue;
    const amount = typeof paid === "number" ? paid : exp.data.amount;
    if (typeof amount !== "number" || amount <= 0 || typeof date !== "string") continue;
    const matches = explicit ? tracked.filter(b => b.id === explicit) : tracked.filter(b =>
      matchesMerchant(b.data, merchant) &&
      (!currency || !b.data.currency || b.data.currency === currency) &&
      (b.data.estimated || !b.data.amount || amount === b.data.amount) && paymentPeriod(b.data, exp));
    const bill = matches.length === 1 ? matches[0] : null;
    const period = bill && ((explicit ? nearestBillDate(bill.data, date) : null) ?? paymentPeriod(bill.data, exp));
    payments.push({ id: exp.id, title: String(merchant), amount, date, period: period ?? date, billId: bill?.id ?? (explicit ? String(explicit) : null) });
  }
  return payments;
}
export async function billOverview(c: ExtensionContext, findPatterns = false): Promise<BillOverview> {
  const [initial, expenses, settings, mail, desktop, online, activity] = await Promise.all([
    c.records.list("bills"), c.records.list("expenses", { from: addDays(c.today, -370), to: c.today }), c.records.single("settings"),
    billPreference(c, "mail"), billPreference(c, "desktop"), billPreference(c, "online"), c.records.list("bill_activity"),
  ]);
  // The settings form stores what was typed, such as "eur"; bills use ISO codes.
  const currency = String(settings?.data.currency || "").trim().toUpperCase();
  const added = findPatterns ? await suggestRepeating(c, expenses, initial, currency) : 0;
  const bills = (added ? await c.records.list("bills") : initial).filter(r => r.data.status !== "dismissed");
  const tracked = bills.filter(r => r.data.status === "active");
  const links = new Map<string, { date: string; amount: number; period: string }>();
  const charges: BillOverview["charges"] = [];
  for (const { period, ...charge } of billPayments(tracked, expenses, currency)) {
    const { billId, date, amount } = charge;
    if (billId && tracked.some(b => b.id === billId) && !links.has(billId)) links.set(billId, { date, amount, period });
    charges.push(charge);
  }
  const cache = new Map(activity.map(r => [r.id, r]));
  const rows: BillRow[] = bills.map(b => {
    const lastPayment = links.get(b.id);
    const done = [lastPayment?.period, b.data.skipped].filter((d): d is string => typeof d === "string").sort().pop();
    const after = done ? addDays(done, 1) : "";
    const due = b.data.status === "ended" ? null : nextBillDate(b.data.anchor, b.data.cycle, after > c.today ? after : c.today);
    return { id: b.id, data: b.data, due, lastPayment, cancellation: cancellationFor(b, cache, c),
      evidence: typeof b.source?.quote === "string" ? b.source.quote : undefined,
      messageId: typeof b.source?.messageId === "string" ? b.source.messageId : undefined,
      missed: missedDate(b.data, lastPayment, c.today) };
  }).sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999"));
  return { today: c.today, currency, rows, charges: charges.slice(0, 150), preferences: { mail: Boolean(mail), online: !!online, desktop: !!desktop } };
}
