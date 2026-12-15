import type { RecordData } from "./records";
// Only an unambiguous legacy code is evidence. Never guess from a merchant or a symbol.
export function transactionCurrency(data: RecordData) {
  if (typeof data.currency === "string" && data.currency) return data.currency.toUpperCase();
  const note = typeof data.note === "string" ? data.note.trim() : "";
  return /^(USD|CNY|JPY|EUR|GBP|CHF|CAD|TWD|HKD|SGD|AUD|THB|INR|KRW|NZD|BRL|MXN|VND|IDR|SEK|NOK|DKK|PLN)$/i.test(note)
    ? note.toUpperCase() : "";
}
export function needsConversion(data: RecordData, home: unknown) {
  const currency = transactionCurrency(data);
  return !!currency && currency !== String(home ?? "").toUpperCase();
}
export const palette = ["#4172ae", "#25816c", "#b65932", "#8551a8", "#9a7120", "#b24374", "#217d93", "#596778",
  "#648135", "#9a4c43", "#5958b8", "#08756c", "#ae5024", "#685687", "#596733", "#726c65"];
const order = ["housing", "groceries", "dining", "transport", "subscriptions", "social", "utilities", "personal",
  "health", "shopping", "entertainment", "travel", "education", "gifts", "fees", "other"];
export function categoryColor(key: string, custom?: unknown) {
  if (typeof custom === "string" && /^#[a-f0-9]{6}$/i.test(custom)) return custom;
  const i = order.indexOf(key);
  const hash = [...key].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 0);
  return palette[i >= 0 ? i : hash % palette.length];
}
export function currencyDigits(unit?: string) {
  if (!unit || !/^[A-Z]{3}$/.test(unit)) return;
  return new Intl.NumberFormat("en", { style: "currency", currency: unit }).resolvedOptions().maximumFractionDigits;
}
