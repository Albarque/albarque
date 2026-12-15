import type { DateRange, ExtensionCollection, ExtensionField, RecordFilter } from "./manifest";
import { joinMediaIds, MEDIA_ID, MEDIA_LIMIT, parseRichText, RICH_LIMITS, serializeRichText } from "./journal";
export type RecordData = Record<string, string | number | boolean | null>;
export type RecordCheck = { ok: true; value: RecordData } | { ok: false; problems: string[] };
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DEFAULT_MAX = { string: 500, text: 4000 };
function validDate(text: string) {
  if (!DATE.test(text)) return false;
  const parsed = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === text;
}
function checkField(field: ExtensionField, raw: unknown): { value?: string | number | boolean | null; problem?: string } {
  if (raw === null || raw === undefined || raw === "") return { value: null };
  switch (field.type) {
    case "number":
    case "integer": {
      const value = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() ? Number(raw) : NaN;
      if (!Number.isFinite(value)) return { problem: `${field.name} must be a number` };
      if (field.type === "integer" && !Number.isInteger(value)) return { problem: `${field.name} must be a whole number` };
      if (field.min !== undefined && value < field.min) return { problem: `${field.name} must be at least ${field.min}` };
      if (field.max !== undefined && value > field.max) return { problem: `${field.name} must be at most ${field.max}` };
      return { value: Math.round(value * 1000) / 1000 };
    }
    case "boolean":
      if (typeof raw === "boolean") return { value: raw };
      if (raw === "true" || raw === "false") return { value: raw === "true" };
      return { problem: `${field.name} must be true or false` };
    case "date":
      return typeof raw === "string" && validDate(raw) ? { value: raw } : { problem: `${field.name} must be a date like 2026-12-09` };
    case "datetime":
      return typeof raw === "string" && !Number.isNaN(Date.parse(raw)) && raw.length <= 40 ? { value: new Date(raw).toISOString() } : { problem: `${field.name} must be an ISO date and time` };
    case "enum":
      return typeof raw === "string" && field.options?.includes(raw) ? { value: raw } : { problem: `${field.name} must be one of ${field.options?.join(", ")}` };
    case "richtext": {
      const doc = parseRichText(raw);
      if (!doc) return { problem: `${field.name} must be text or a rich text document` };
      const stored = serializeRichText(doc);
      return stored && stored.length > RICH_LIMITS.total ? { problem: `${field.name} is too long` } : { value: stored };
    }
    case "media": {
      const ids = typeof raw === "string" ? raw.split(",").map((id) => id.trim()).filter(Boolean) : null;
      if (!ids || ids.some((id) => !MEDIA_ID.test(id))) return { problem: `${field.name} must list media ids` };
      if (ids.length > MEDIA_LIMIT) return { problem: `${field.name} holds at most ${MEDIA_LIMIT} photos` };
      return { value: joinMediaIds(ids) };
    }
    case "string":
    case "text": {
      if (typeof raw !== "string" && typeof raw !== "number") return { problem: `${field.name} must be text` };
      const text = String(raw).trim();
      if (field.format === "time" && !/^([01]\d|2[0-3]):[0-5]\d$/.test(text)) return { problem: `${field.name} must be HH:MM` };
      if (field.format === "currency") {
        const code = text.toUpperCase();
        return !code ? { value: null } : /^[A-Z]{3}$/.test(code) ? { value: code } : { problem: `${field.name} must be a three-letter currency code such as EUR` };
      }
      const max = field.maxLength ?? DEFAULT_MAX[field.type];
      return text.length > max ? { problem: `${field.name} must be at most ${max} characters` } : { value: text };
    }
  }
}
/**
 * Check a record against its collection. With `partial`, only the given fields
 * are checked and required fields may be missing (an update). Unknown fields are
 * refused, so a model typo is reported rather than silently dropped.
 */
export function checkRecord(collection: ExtensionCollection, input: unknown, options: { partial?: boolean; defaults?: RecordData } = {}): RecordCheck {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, problems: ["expected an object of field values"] };
  const raw = { ...(options.defaults ?? {}), ...(input as Record<string, unknown>) };
  const problems: string[] = [];
  const value: RecordData = {};
  const known = new Map(collection.fields.map((f) => [f.name, f]));
  for (const key of Object.keys(raw)) if (!known.has(key)) problems.push(`unknown field ${key}`);
  for (const field of collection.fields) {
    if (options.partial && !(field.name in raw)) continue;
    const checked = checkField(field, raw[field.name]);
    if (checked.problem) problems.push(checked.problem);
    else if (checked.value === null && field.required) problems.push(`${field.name} is required`);
    else value[field.name] = checked.value ?? null;
  }
  return problems.length ? { ok: false, problems } : { ok: true, value };
}
/** Today's date (YYYY-MM-DD) in a time zone; UTC when the zone is unknown. */
export function localDate(timeZone: string | undefined, now = new Date()) {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: timeZone || "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}
export function addDays(date: string, days: number) {
  const parsed = new Date(`${date}T00:00:00Z`);
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}
/**
 * A view's report period ("period" and "prev_period" ranges): 7 or 30 days, or a calendar
 * month. "month" is this month so far, compared with last month up to the same day;
 * "last_month" is last month in full, compared with the month before it.
 */
export type Period = 7 | 30 | "month" | "last_month";
/** The first day of the month `offset` months from `date`'s month. */
export function monthStart(date: string, offset = 0) {
  const d = new Date(`${date.slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + offset);
  return d.toISOString().slice(0, 10);
}
/** The last day of `date`'s month. */
export function monthEnd(date: string) {
  return addDays(monthStart(date, 1), -1);
}
/** The first local date a range covers, or undefined for "all". */
export function rangeStart(range: DateRange, today: string, period: Period = 7) {
  if (typeof period === "string" && (range === "period" || range === "prev_period")) {
    const back = (period === "last_month" ? 1 : 0) + (range === "prev_period" ? 1 : 0);
    return monthStart(today, -back);
  }
  switch (range) {
    case "period": return addDays(today, -((period as number) - 1));
    case "prev_period": return addDays(today, -(2 * (period as number) - 1));
    case "today": return today;
    case "7d": return addDays(today, -6);
    case "30d": return addDays(today, -29);
    case "90d": return addDays(today, -89);
    case "month": return `${today.slice(0, 8)}01`;
    case "all": return undefined;
  }
}
/** The last local date a range covers when it ends before today. */
export function rangeEnd(range: DateRange, today: string, period: Period = 7) {
  if (period === "month") {
    if (range !== "prev_period") return undefined;
    // Last month up to the same day, so a part month is compared with a part month.
    const start = monthStart(today, -1);
    const day = Math.min(Number(today.slice(8, 10)), Number(monthEnd(start).slice(8, 10)));
    return `${start.slice(0, 8)}${String(day).padStart(2, "0")}`;
  }
  if (period === "last_month") {
    if (range === "period") return monthEnd(monthStart(today, -1));
    if (range === "prev_period") return monthEnd(monthStart(today, -2));
    return undefined;
  }
  return range === "prev_period" ? addDays(today, -period) : undefined;
}
/** Letters and digits only, full-width folded, accents dropped, lowercased: "ＡＭＡＺＯＮ．ＣＯ．ＪＰ" and "Amazon.co.jp" match, as do "Café" and "CAFE". */
export function matchText(value: unknown) {
  return typeof value === "string" ? value.normalize("NFKC").normalize("NFD").replace(/\p{M}/gu, "").normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "") : "";
}
/** A valid IANA time zone name, or undefined. */
export function cleanTimeZone(value: unknown) {
  if (typeof value !== "string" || !value || value.length > 64) return undefined;
  try { return new Intl.DateTimeFormat("en", { timeZone: value }).resolvedOptions().timeZone; } catch { return undefined; }
}
/** A mail sender entry: a full address or "@domain", lowercased; anything else is undefined. */
export function cleanSender(value: unknown) {
  if (typeof value !== "string") return undefined;
  const v = value.trim().toLowerCase();
  if (/^@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(v)) return v;
  if (/^[^\s@<>",;]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(v)) return v;
  return undefined;
}
/** Whether a record passes every filter (see RecordFilter). */
export function matchesWhere(data: RecordData, where?: RecordFilter[]) {
  if (!where?.length) return true;
  return where.every((f) => {
    const raw = data[f.field];
    const value = typeof raw === "string" ? raw.trim() : raw;
    const empty = value === null || value === undefined || value === "";
    if (f.set !== undefined) return f.set ? !empty : empty;
    if (f.is) return !empty && f.is.includes(value as string | boolean);
    if (f.not) return empty || !f.not.includes(value as string | boolean);
    return true;
  });
}
/** The sender entry a message matched, for per-sender settings such as a PDF password. */
export function senderFor(address: string | null, senders: string[]) {
  const from = (address ?? "").toLowerCase();
  return senders.find((s) => s === from) ?? senders.find((s) => s.startsWith("@") && from.endsWith(s));
}
/** A vocabulary value tidied: trimmed, single spaces, lower case, and spelled like a value in use when it is the same word. */
export function tidyVocabulary(value: unknown, used: string[] = []) {
  if (typeof value !== "string") return value;
  const tidy = value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
  if (!tidy) return tidy;
  const key = matchText(tidy);
  return used.find((u) => matchText(u) === key) ?? tidy;
}
/** The values of a text field in use, most used first. */
export function vocabularyOf(records: RecordData[], field: string, limit = 40) {
  const counts = new Map<string, number>();
  for (const r of records) {
    const v = typeof r[field] === "string" ? String(r[field]).trim().toLowerCase() : "";
    if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit).map(([v]) => v);
}
