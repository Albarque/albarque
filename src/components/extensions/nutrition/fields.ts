import type { ExtensionField, ExtensionManifest } from "@/lib/extensions/manifest";
import type { RecordData } from "@/lib/extensions/records";
import { toNumber } from "@/lib/extensions/nutrition/amount";
import { NUTRIENTS, type Meal } from "@/lib/extensions/nutrition/model";
import type { Metric } from "@/lib/extensions/nutrition/review";
import { standing, type DayRange } from "@/lib/extensions/nutrition/ranges";
import { text, type Copy } from "../copy";
import { formatNumber } from "../format";
import type { Actions } from "./use-nutrition";
/** What every Nutrition screen gets. */
export type Screen = {
  manifest: ExtensionManifest;
  locale: string;
  copy: Copy;
  actions: Actions;
  today: string;
  /** Show another day on Today, or today itself. */
  openDay: (date?: string) => void;
  selectView: (view: string) => void;
  /** Read the page again. */
  reload: () => void;
  /** Whether this edition offers typing in a food's values itself. */
  canAddFood: boolean;
};
export type Draft = Record<string, string>;
/** The first day the screens open. A date typed with a two-digit year would be long before it. */
export const FIRST_DAY = "2000-01-01";
export const fieldsOf = (manifest: ExtensionManifest, collection: string) => manifest.collections.find((c) => c.id === collection)?.fields ?? [];
export const fieldOf = (manifest: ExtensionManifest, collection: string, name: string) => fieldsOf(manifest, collection).find((f) => f.name === name);
export const labelOf = (screen: Screen, collection: string, name: string) => text(fieldOf(screen.manifest, collection, name)?.label, screen.locale) || name;
export const mealLabel = (screen: Screen, meal: Meal) => text(fieldOf(screen.manifest, "food_entries", "meal")?.optionLabels?.[meal], screen.locale) || meal;
/** A typed number, or null when nothing was typed. Undefined when it isn't a number. */
export function readNumber(raw: string | undefined): number | null | undefined {
  if (!raw?.trim()) return null;
  const value = toNumber(raw);
  return Number.isFinite(value) ? value : undefined;
}
/** Record values as they appear in inputs. */
export function draftOf(data: RecordData | undefined, names: readonly string[]): Draft {
  return Object.fromEntries(names.map((name) => [name, data?.[name] === null || data?.[name] === undefined ? "" : String(data[name])]));
}
function problemWith(field: ExtensionField, raw: string, screen: Screen): { value: RecordData[string]; problem?: string } {
  const { copy, locale } = screen;
  const label = text(field.label, locale) || field.name;
  const value = raw.trim();
  if (!value) return { value: null, ...(field.required ? { problem: copy(`${label} is needed.`, `请填写${label}。`, `${label}を入力してください。`) } : {}) };
  // Nothing here is planned ahead, and the screens can't open a day that hasn't come.
  if (field.type === "date" && value > screen.today) return { value, problem: copy("Pick today or an earlier day.", "请选择今天或更早的日期。", "今日以前の日付を選んでください。") };
  if (field.type === "date" && value < FIRST_DAY) return { value, problem: copy("Use a year from 2000 on.", "请使用 2000 年或之后的日期。", "2000年以降の日付を入力してください。") };
  if (field.type !== "number" && field.type !== "integer") {
    const max = field.maxLength ?? 500;
    return value.length > max ? { value, problem: copy(`Keep ${label} under ${max} characters.`, `${label}不能超过 ${max} 个字符。`, `${label}は${max}文字以内にしてください。`) } : { value };
  }
  const number = readNumber(value);
  if (number === undefined || number === null) return { value: null, problem: copy(`${label} should be a number.`, `${label}应为数字。`, `${label}は数字で入力してください。`) };
  if (field.type === "integer" && !Number.isInteger(number)) return { value: number, problem: copy(`${label} should be a whole number.`, `${label}应为整数。`, `${label}は整数で入力してください。`) };
  const { min = -Infinity, max = Infinity } = field;
  if (number < min || number > max) {
    const [low, high] = [formatNumber(min, locale), formatNumber(max, locale)];
    return { value: number, problem: copy(`${label} can be ${low} to ${high}.`, `${label}可填 ${low} 至 ${high}。`, `${label}は${low}〜${high}の範囲で入力してください。`) };
  }
  return { value: number };
}
/** Check a draft against the collection's own limits, with messages in the user's language. */
export function readDraft(screen: Screen, collection: string, draft: Draft): { data: RecordData; problems: Record<string, string> } {
  const data: RecordData = {};
  const problems: Record<string, string> = {};
  for (const [name, raw] of Object.entries(draft)) {
    const field = fieldOf(screen.manifest, collection, name);
    if (!field) continue;
    const { value, problem } = problemWith(field, raw, screen);
    data[name] = value;
    if (problem) problems[name] = problem;
  }
  return { data, problems };
}
/** The food values one collection can hand to another: its amount, nutrients and nothing else. */
export function foodValues(data: RecordData): RecordData {
  return Object.fromEntries(["grams", ...NUTRIENTS].flatMap((name) => (data[name] === undefined ? [] : [[name, data[name]]])));
}
export function deviceHour() {
  return new Date().getHours();
}
/** The time now as records keep it, HH:MM. */
export function deviceTime() {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
}
/** Numbers and days in the user's language. Estimates carry "≈". */
export function formats(locale: string) {
  const number = (value: number, decimals = 0) => formatNumber(value, locale, decimals);
  const date = (day: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, { timeZone: "UTC", ...options }).format(new Date(`${day}T00:00:00Z`));
  return {
    number,
    kcal: (value: number, estimate = false) => `${estimate ? "≈ " : ""}${number(value)} kcal`,
    grams: (value: number) => `${number(value, value < 10 ? 1 : 0)} g`,
    range: (low: number, high: number) => `${number(low)}–${number(high)}`,
    day: (day: string) => date(day, { weekday: "short", month: "short", day: "numeric" }),
    longDay: (day: string) => date(day, { weekday: "long", month: "long", day: "numeric" }),
    shortDay: (day: string) => date(day, { month: "short", day: "numeric" }),
    weekday: (day: string) => date(day, { weekday: "short" }),
    signed: (value: number, decimals = 1) => formatNumber(value, locale, decimals, true),
  };
}
/** What an amount is called: a food value, water, or minutes of exercise. */
export function metricLabel(screen: Screen, metric: Metric) {
  const collection = metric === "water" ? "water" : metric === "minutes" ? "exercise" : null;
  return collection ? text(screen.manifest.collections.find((c) => c.id === collection)?.label, screen.locale) || metric : labelOf(screen, "food_entries", metric);
}
export function amountText({ copy, locale }: Pick<Screen, "copy" | "locale">, metric: Metric, value: number) {
  const f = formats(locale);
  if (metric === "kcal") return f.kcal(value);
  if (metric === "water") return `${f.number(value)} ml`;
  if (metric === "minutes") return copy(`${f.number(value)} min`, `${f.number(value)} 分钟`, `${f.number(value)}分`);
  return f.grams(value);
}
/** A range as people read it: "180–240 g", "25 g or more", "up to 5 g". */
export function rangeText(screen: Screen, { name, low, high }: DayRange) {
  const { copy, locale } = screen;
  if (low !== null && high !== null) return `${formats(locale).range(low, high)} ${name === "kcal" ? "kcal" : name === "water" ? "ml" : "g"}`;
  const amount = amountText(screen, name, low ?? high ?? 0);
  return low !== null ? copy(`${amount} or more`, `至少 ${amount}`, `${amount}以上`) : copy(`up to ${amount}`, `不超过 ${amount}`, `${amount}まで`);
}
/** Where an amount stands, in a few words. `live` is a day that isn't over, so there is still time for the rest. */
export function standingText(screen: Screen, range: DayRange, value: number, live: boolean) {
  const { copy } = screen;
  const state = standing(range, value);
  // Never "0 g to go": what is left is rounded up to something that shows.
  const step = range.name === "kcal" || range.name === "water" ? 10 : range.name === "salt_g" ? 0.1 : 1;
  const gap = (from: number, to: number) => amountText(screen, range.name, Math.ceil(Math.round(((to - from) / step) * 100) / 100) * step);
  if (state === "under") { const left = gap(value, range.low!); return live ? copy(`${left} to go`, `还差 ${left}`, `あと ${left}`) : copy(`${left} short`, `少 ${left}`, `${left} 不足`); }
  if (state === "over") { const more = gap(range.high!, value); return copy(`${more} over`, `超出 ${more}`, `${more} 超過`); }
  if (range.low === null) { const room = Math.floor(Math.round(((range.high! - value) / step) * 100) / 100) * step; return live && room > 0 ? copy(`${amountText(screen, range.name, room)} left`, `还可吃 ${amountText(screen, range.name, room)}`, `残り ${amountText(screen, range.name, room)}`) : copy("Within the limit", "未超过上限", "上限内"); }
  return range.high === null ? copy("Reached", "已达到", "達成") : copy("In range", "在范围内", "範囲内");
}
