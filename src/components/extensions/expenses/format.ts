import { digitsOf } from "@/lib/extensions/expense-book";

/** Money the same way everywhere: always with its unit and all its decimals, unless rounded on purpose. */
export function money(value: number, currency: string | null | undefined, locale: string, rounded = false) {
  const digits = rounded ? 0 : digitsOf(currency);
  const number = Object.is(value, -0) ? 0 : value;
  const options = { minimumFractionDigits: digits, maximumFractionDigits: digits };
  const text = currency && /^[A-Z]{3}$/.test(currency) ? new Intl.NumberFormat(locale, { style: "currency", currency, ...options }).format(number)
    : new Intl.NumberFormat(locale, options).format(number);
  return text.replace("-", "\u2212");
}
const at = (date: string) => new Date(`${date}T12:00:00Z`);
const dates = (options: Intl.DateTimeFormatOptions) => (date: string, locale: string) => new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" }).format(at(date));
export const dayAndWeekday = dates({ weekday: "short", day: "numeric", month: "short" });
export const shortDay = dates({ day: "numeric", month: "short" });
export const fullDay = dates({ dateStyle: "medium" });
export const monthName = dates({ month: "long", year: "numeric" });
export const monthOnly = dates({ month: "long" });
export const monthShort = dates({ month: "short" });
export const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
