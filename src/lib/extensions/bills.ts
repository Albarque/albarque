import type { ExtensionCollection, ExtensionField, Localized } from "./manifest";
import { addDays, matchText, type RecordData } from "./records";
export const EXPENSE_BOOK = "org.albarque.expenses";
export const billLabel = { en: "Recurring bills", "zh-CN": "固定账单", ja: "定期支払い" };
export const cycles = ["weekly", "monthly", "quarterly", "yearly"] as const;
export const cycleLabels: Record<string, Localized> = {
  weekly: { en: "Weekly", "zh-CN": "每周", ja: "毎週" },
  monthly: { en: "Monthly", "zh-CN": "每月", ja: "毎月" },
  quarterly: { en: "Quarterly", "zh-CN": "每季度", ja: "3か月ごと" },
  yearly: { en: "Yearly", "zh-CN": "每年", ja: "毎年" },
};
function field(name: string, type: ExtensionField["type"], en: string, zh: string, ja: string, options: Partial<ExtensionField> = {}): ExtensionField {
  return { name, type, label: { en, "zh-CN": zh, ja }, ...options };
}
export const billCollection: ExtensionCollection = {
  id: "bills", label: billLabel, fields: [
    field("service", "string", "Bill name", "账单名称", "支払い名", { required: true, maxLength: 100 }),
    field("biller", "string", "Billed by", "收款方", "請求元", { maxLength: 100 }),
    field("domain", "string", "Official billing domain", "收款方官网域名", "請求元の公式ドメイン", { maxLength: 150, description: "Only a billing domain the user supplied; never guess." }),
    field("amount", "number", "Expected amount", "预计金额", "予定額", { min: 0, max: 100000000000 }),
    field("currency", "string", "Currency", "货币", "通貨", { maxLength: 3 }),
    field("estimated", "boolean", "Estimated amount", "估算金额", "概算"),
    field("cycle", "enum", "Repeats", "周期", "周期", { options: [...cycles], optionLabels: cycleLabels }),
    field("anchor", "date", "First scheduled payment", "首次计划付款日", "初回支払予定日"),
    field("trial_end", "date", "Trial ends", "试用结束", "試用終了日"),
    field("cancel_by", "date", "Cancel by", "取消截止日期", "解約期限"),
    field("skipped", "date", "Skipped through", "已跳过至", "この日まで見送り", { description: "The last scheduled payment the user chose to skip. Later payments stay due." }),
    field("remind_days", "integer", "Remind me days before", "提前提醒天数", "何日前に通知", { min: 0, max: 90 }),
    field("status", "enum", "Status", "状态", "状態", { required: true, options: ["active", "review", "ended", "dismissed"] }),
  ],
};
export const billCollections: ExtensionCollection[] = [
  billCollection,
  { id: "bill_preferences", label: billLabel, fields: [
    field("mail_since", "datetime", "Detect from", "识别起始时间", "検出開始日時"),
    field("online", "boolean", "Online discovery", "在线查找", "オンライン検索"),
    field("desktop", "boolean", "Desktop alerts", "桌面通知", "デスクトップ通知"),
  ] },
  { id: "bill_activity", label: billLabel, fields: [
    field("date", "date", "Date", "日期", "日付", { required: true }),
    field("url", "string", "Instructions", "取消说明", "解約方法", { maxLength: 1500 }),
  ] },
];
/** First occurrence on or after the given local calendar date, always anchored
 * to the original day (Jan 31 → Feb 28 → Mar 31). No elapsed-time/DST arithmetic. */
export function nextBillDate(anchor: unknown, cycle: unknown, from: string): string | null {
  if (typeof anchor !== "string" || !cycles.some(c => c === cycle)) return null;
  if (from <= anchor) return anchor;
  if (cycle === "weekly") {
    const days = (Date.parse(from) - Date.parse(anchor)) / 86_400_000;
    return addDays(anchor, Math.ceil(days / 7) * 7);
  }
  const [y, m] = anchor.split("-").map(Number);
  const [fy, fm] = from.split("-").map(Number);
  const step = monthsApart(cycle);
  const months = Math.floor(((fy - y) * 12 + fm - m) / step) * step;
  const candidate = monthsFrom(anchor, months);
  return candidate >= from ? candidate : monthsFrom(anchor, months + step);
}
const monthsApart = (cycle: unknown) => cycle === "monthly" ? 1 : cycle === "quarterly" ? 3 : 12;
/** The same day some months away, or the last day of a month too short for it. */
function monthsFrom(anchor: string, offset: number) {
  const [y, m, d] = anchor.split("-").map(Number);
  const last = new Date(Date.UTC(y, m + offset, 0));
  last.setUTCDate(Math.min(d, last.getUTCDate()));
  return last.toISOString().slice(0, 10);
}
/** How far from its date a payment can be and still count for it: half a year, for a yearly bill. */
export const BILL_REACH = 184;
/**
 * The scheduled date a payment counts for when the user says which bill it paid: the nearest one.
 * Null for one made so long before the first date that it was for an earlier time. `added` is the
 * day the bill was added, given only while it has no earlier payment: one made since then is for the first date.
 */
export function paidBillDate(data: RecordData, day: string, added?: string): string | null {
  const nearest = nearestBillDate(data, day);
  if (nearest || !added || typeof data.anchor !== "string" || day < added || day < addDays(data.anchor, -BILL_REACH)) return nearest;
  return day > dateBefore(data.anchor, data.cycle) ? data.anchor : null;
}
/**
 * The date a payment settles when the user records or links it: the nearest one, or the date before
 * it when that is still open and the payment is more likely a late one than an early one.
 */
export function settledDate(data: RecordData, day: string, dates?: BillDates): string | null {
  const nearest = paidBillDate(data, day, dates?.added);
  if (!nearest || !dates || nearest <= day) return nearest;
  const before = [...dates.earlier, ...dates.open, dates.asked ?? "9999"].filter(due => due <= day).sort().at(-1);
  const days = (a: string, b: string) => Date.parse(a) - Date.parse(b);
  return before && (dates.paid.includes(nearest) || days(day, before) <= days(nearest, day) * 3) ? before : nearest;
}
/** The scheduled date that one written down with a payment stands for now. A schedule moved by a few days keeps it, and any other change leaves it behind. */
export function keptBillDate(data: RecordData, due: string): string | null {
  const reach = data.cycle === "weekly" ? 3 : 6, date = nextBillDate(data.anchor, data.cycle, addDays(due, -reach));
  return date && date <= addDays(due, reach) ? date : null;
}
const dateBefore = (due: string, cycle: unknown) => cycle === "weekly" ? addDays(due, -7) : monthsFrom(due, -monthsApart(cycle));
export function nearestBillDate(data: RecordData, day: string): string | null {
  const next = nextBillDate(data.anchor, data.cycle, day);
  if (!next || next === day || typeof data.anchor !== "string") return next;
  const days = (a: string, b: string) => Date.parse(a) - Date.parse(b);
  if (next === data.anchor) {
    return days(day, dateBefore(next, data.cycle)) <= days(next, day) ? null : next;
  }
  let before = data.anchor;
  for (let back = 1; back <= 366; back++) {
    const due = nextBillDate(data.anchor, data.cycle, addDays(day, -back));
    if (due && due < day) { before = due; break; }
  }
  return days(day, before) <= days(next, day) ? before : next;
}
export function billingDomain(value: unknown): string | undefined {
  if (typeof value !== "string") return;
  const host = value.trim().toLowerCase();
  if (/^(?=.{4,150}$)(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(host)
    && !/\.(?:internal|local|localhost|test|invalid|example)$/.test(host)) return host;
}
export type CancellationPage = { url: string; source: string; kind: "manage" | "instructions" };
const knownPages: Record<string, CancellationPage> = {
  apple: { url: "https://account.apple.com/account/manage/section/subscriptions", source: "https://support.apple.com/en-us/118428", kind: "manage" },
  googleplay: { url: "https://play.google.com/store/account/subscriptions", source: "https://support.google.com/googleplay/answer/7018481", kind: "manage" },
  netflix: { url: "https://www.netflix.com/youraccount", source: "https://help.netflix.com/en/node/407", kind: "manage" },
};
export function knownCancellationPage(biller: unknown): CancellationPage | undefined {
  const key = matchText(biller);
  const name = ["appleappstore", "appstore", "applecombill"].includes(key) ? "apple" : key;
  return Object.hasOwn(knownPages, name) ? knownPages[name] : undefined;
}
export type BillRow = { id: string; data: RecordData; due: string | null; cancellation?: CancellationPage; evidence?: string; messageId?: string; lastPayment?: { date: string; amount: number }; missed?: string };
export type BillOverview = {
  today: string; currency: string; rows: BillRow[];
  preferences: { mail: boolean; online: boolean; desktop: boolean };
  charges: { id: string; title: string; amount: number; date: string; billId: string | null }[];
  /** By bill, for those being tracked. */
  dates: Record<string, BillDates>;
};
/** What became of a bill's scheduled payments. */
export type BillDates = {
  /** Still open this month, including any whose date has passed. Earliest first. */
  open: string[];
  /** Still open from last month, since the bill was added. */
  earlier: string[];
  /** The first open date that one of the entries may have paid, until the user says so. */
  asked?: string;
  paid: string[];
  /** The day the bill was added, while no payment made since is linked to it. See `paidBillDate`. */
  added?: string;
};
/** Record rules the store applies to Expense book writes, on top of field checks. */
export function billProblems(collection: string, data: RecordData): string[] {
  if (collection === "expenses" && data.bill_id && (data.kind === "income" || data.kind === "transfer")) return ["Only spending can be linked to a bill."];
  if (collection !== "bills") return [];
  const problems: string[] = [];
  if (data.status === "active" && (!data.anchor || !data.cycle)) problems.push("A tracked bill needs a first payment date and billing cycle.");
  if (data.currency && !/^[A-Z]{3}$/.test(String(data.currency))) problems.push("Use a three-letter currency code.");
  if (data.domain && !billingDomain(data.domain)) problems.push("Enter a billing domain, such as example.com.");
  return problems;
}
/**
 * A payment links to one active bill, and a linked payment stays with its bill.
 * `expense` is the record as it will be saved; `previousBill` is its link before the change.
 */
export function paymentLinkProblem(expense: RecordData, previousBill: unknown, bill: { id: string; data: RecordData } | undefined): string | undefined {
  // A split payment counts by what was paid in total, even when the user's own share is 0.
  const total = typeof expense.paid === "number" ? expense.paid : Number(expense.amount);
  // Income and transfers aren't spending, so the bill reader never counts them as its payment.
  if (expense.kind === "income" || expense.kind === "transfer") return "Only spending can be linked to a bill.";
  if (!(total > 0) || bill?.data.status !== "active" || (previousBill && previousBill !== bill.id)) {
    return "Link a positive payment to one active bill.";
  }
}
/**
 * The date to flag as missed on an active bill, if any: a scheduled payment in
 * the last week with no linked payment (only when reminders are on), or a
 * cancel-by or trial-end date in the last week that no payment has followed.
 * Once a payment after the deadline is linked, or a week has gone by, the
 * subscription simply carries on and nothing is flagged.
 */
export function missedDate(data: RecordData, lastPayment: { date: string; period: string } | undefined, today: string): string | undefined {
  if (data.status !== "active") return;
  const weekAgo = addDays(today, -7);
  const recent = nextBillDate(data.anchor, data.cycle, weekAgo);
  if (data.remind_days != null && recent && recent < today && (!lastPayment || lastPayment.period < recent) && !(typeof data.skipped === "string" && data.skipped >= recent)) return recent;
  for (const cutoff of [data.cancel_by, data.trial_end]) {
    if (typeof cutoff === "string" && cutoff < today && cutoff >= weekAgo && !(lastPayment && lastPayment.date >= cutoff)) return cutoff;
  }
}
