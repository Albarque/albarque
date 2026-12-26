import type { ExtensionField } from "@/lib/extensions/manifest";
import type { RecordData } from "@/lib/extensions/records";
import { mediaIds, richTextPlain } from "@/lib/extensions/journal";
import { text } from "./copy";
export function formatNumber(value: number, locale: string, decimals?: number, signed?: boolean) {
  const formatted = new Intl.NumberFormat(locale, { maximumFractionDigits: decimals ?? (Math.abs(value) >= 100 ? 0 : 1), signDisplay: signed ? "exceptZero" : "auto" }).format(value);
  return formatted.replace(/^-/, "\u2212");
}
export function formatValue(field: ExtensionField, value: RecordData[string], locale: string) {
  if (value === null || value === undefined || value === "") return "";
  if (field.type === "enum") return [field.optionIcons?.[String(value)], text(field.optionLabels?.[String(value)], locale) || String(value)].filter(Boolean).join(" ");
  if (field.type === "richtext") return richTextPlain(value, 160);
  if (field.type === "media") { const n = mediaIds(value).length; return n ? `📷 ${n}` : ""; }
  if (typeof value === "number") return `${formatNumber(value, locale)}${field.unit ? ` ${field.unit}` : ""}`;
  if (field.type === "date" && typeof value === "string") {
    const date = new Date(`${value}T00:00:00Z`);
    const year = date.getUTCFullYear() === new Date().getFullYear() ? undefined : "numeric";
    return new Intl.DateTimeFormat(locale, { year, month: "short", day: "numeric", timeZone: "UTC" }).format(date);
  }
  if (typeof value === "boolean") return value ? "✓" : "";
  return String(value);
}
const EURO = new Set(["AT", "BE", "CY", "DE", "EE", "ES", "FI", "FR", "GR", "HR", "IE", "IT", "LT", "LU", "LV", "MT", "NL", "PT", "SI", "SK"]);
const BY_REGION: Record<string, string> = {
  JP: "JPY", CN: "CNY", TW: "TWD", HK: "HKD", MO: "MOP", KR: "KRW", SG: "SGD", US: "USD", GB: "GBP", AU: "AUD", NZ: "NZD", CA: "CAD",
  CH: "CHF", IN: "INR", TH: "THB", MY: "MYR", ID: "IDR", PH: "PHP", VN: "VND", SE: "SEK", NO: "NOK", DK: "DKK", PL: "PLN", BR: "BRL", MX: "MXN",
};
/** Currencies offered first in a currency field. */
export const COMMON_CURRENCIES = ["JPY", "CNY", "USD", "EUR", "GBP", "TWD", "HKD", "KRW", "SGD", "AUD", "CAD", "CHF", "INR", "THB"];
/** A best guess at the user's currency from the device's languages, then the app's language. */
export function guessCurrency(appLocale: string, languages: readonly string[] = typeof navigator === "undefined" ? [] : navigator.languages ?? []) {
  for (const tag of languages) {
    const region = /[-_]([A-Za-z]{2})(?:$|[-_])/.exec(tag)?.[1]?.toUpperCase();
    if (region && BY_REGION[region]) return BY_REGION[region];
    if (region && EURO.has(region)) return "EUR";
  }
  if (appLocale.startsWith("ja")) return "JPY";
  if (appLocale.startsWith("zh")) return "CNY";
  return "";
}
