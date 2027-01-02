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
/** The currency a new expense book starts with in each app language. Anything not listed starts with US dollars. */
const BY_LANGUAGE: Record<string, string> = { ja: "JPY", zh: "CNY", "zh-tw": "TWD", "zh-hant": "TWD", "zh-hk": "HKD", "zh-mo": "MOP" };
/** Currencies offered first in a currency field. */
const COMMON_CURRENCIES = ["USD", "JPY", "CNY", "TWD", "HKD", "EUR", "GBP", "KRW", "SGD", "AUD", "CAD", "CHF", "INR", "THB"];
/** The currencies in use, by ISO 4217 code. Those that were replaced are left out, but a saved one is still offered. */
const CURRENCIES = `AED AFN ALL AMD AOA ARS AUD AWG AZN BAM BBD BDT BHD BIF BMD BND BOB BRL BSD BTN BWP BYN BZD CAD CDF CHF CLP CNY COP CRC CUP CVE CZK
DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GNF GTQ GYD HKD HNL HTG HUF IDR ILS INR IQD IRR ISK JMD JOD JPY KES KGS KHR KMF KPW KRW KWD
KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR RON
RSD RUB RWF SAR SBD SCR SDG SEK SGD SHP SLE SOS SRD SSP STN SYP SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX USD UYU UZS VES VND VUV WST XAF XCD XCG
XOF XPF YER ZAR ZMW ZWG`.split(/\s+/);
const languageCurrency = (tag: string) => {
  const parts = tag.toLowerCase().split(/[-_]/);
  // "zh-Hant-HK" is Hong Kong first, then traditional characters, then Chinese.
  return BY_LANGUAGE[`${parts[0]}-${parts.at(-1)}`] ?? BY_LANGUAGE[`${parts[0]}-${parts[1]}`] ?? BY_LANGUAGE[parts[0]];
};
/**
 * The currency to start with, from the language the app is in. The device only says which kind of that
 * language it is, so Chinese on a device set to Taiwan starts with Taiwan dollars. Everyone can choose another.
 */
export function guessCurrency(appLocale: string, languages: readonly string[] = typeof navigator === "undefined" ? [] : navigator.languages ?? []) {
  const language = appLocale.toLowerCase().split(/[-_]/)[0];
  const device = languages.find(tag => tag.toLowerCase().split(/[-_]/)[0] === language);
  return languageCurrency(appLocale.toLowerCase() === "zh-cn" && device ? device : appLocale) ?? "USD";
}
/** What to call a currency: its code, which is what people type to find it, and its name. */
export function currencyLabel(code: string, locale: string) {
  let name: string | undefined;
  try { name = new Intl.DisplayNames(locale, { type: "currency", fallback: "none" }).of(code); } catch { /* Not a code anyone uses. */ }
  return name ? `${code} · ${name}` : code;
}
/** The currencies to choose from: common ones, then the rest. One that is saved stays, whatever it is. */
export function currencyChoices(value: string) {
  const common = value && !CURRENCIES.includes(value) ? [value, ...COMMON_CURRENCIES] : COMMON_CURRENCIES;
  return { common, others: CURRENCIES.filter(code => !COMMON_CURRENCIES.includes(code)) };
}
