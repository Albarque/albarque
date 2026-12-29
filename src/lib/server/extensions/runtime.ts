import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseAdmin } from "@/lib/server/supabase-admin";
import { needsConversion, transactionCurrency, categoryColor, currencyDigits } from "@/lib/extensions/ledger";
import { accessKey, canAsk, NUTRITION, WORKOUT } from "@/lib/extensions/access";
import { EXPENSE_BOOK } from "@/lib/extensions/bills";
import { permissionsGranted, type Aggregate, type Binding, type DateRange, type ExtensionManifest, type ExtensionTool, type JournalFields, type RecordFilter, type ViewBlock } from "@/lib/extensions/manifest";
import { isBlankEntry, lookBack, mediaIds, monthDay, monthsBefore, richTextPlain } from "@/lib/extensions/journal";
import { addDays, cleanSender, localDate, matchesWhere, senderFor, rangeEnd, rangeStart, type Period, type RecordData } from "@/lib/extensions/records";
import { evaluateFormula, FormulaInputMissing } from "@/lib/extensions/formula";
import { catalogExtension } from "./catalog";
import { withinReadingScope, companionSettings, PROPOSAL_DAYS, type CompanionSettings } from "@/lib/extensions/companion";
import { isPendingAlba, mentionsOf, PROPOSAL_LOOKBACK, proposalDay } from "./companion-records";
import { pinsOf, placeKey, waitingPlaces, type PlacePin } from "./places";
import { ExtensionError, ExtensionRecords, getInstall, RECORD_READ_LIMIT, type ExtensionInstall, type StoredRecord } from "./store";
import { nutritionView } from "./nutrition-view";
import { busyDays, computeTrends, moodScores, TREND_WEEKS, type Trends } from "./trends";
import type { BillOverview } from "@/lib/extensions/bills";
import { billOverview } from "./bills";
import { resolveTips, type ResolvedTips } from "./option-tips";
export type ExtensionContext = {
  manifest: ExtensionManifest;
  install: ExtensionInstall;
  records: ExtensionRecords;
  today: string;
  timeZone: string;
  /** The report period a view asked for; tools default to 7 days. */
  period?: Period;
  /** The day a journal view is looking at (its month or year); today when not given. */
  at?: string;
};
export type ExtensionState = "ready" | "disabled" | "needs_consent";
export function extensionState(manifest: ExtensionManifest, install: ExtensionInstall): ExtensionState {
  if (install.settings?.pendingSetup || !permissionsGranted(manifest, install.grantedPermissions)) return "needs_consent";
  return install.enabled ? "ready" : "disabled";
}
/**
 * The permission gate. Returns a context only for an installed, enabled
 * extension whose permissions the user has granted.
 */
export async function openExtension(userId: string, extensionId: string, options: { timeZone?: string; now?: Date; allowDisabled?: boolean; rejectLocked?: boolean; chatAccess?: string; skipDynamicOptions?: boolean } = {}, db: SupabaseClient = createSupabaseAdmin()): Promise<ExtensionContext> {
  const manifest = catalogExtension(extensionId);
  const install = manifest ? await getInstall(userId, extensionId, db) : undefined;
  if (!manifest || !install) throw new ExtensionError("not_installed");
  const state = extensionState(manifest, install);
  if (state === "needs_consent") throw new ExtensionError("needs_consent");
  if (state === "disabled" && !options.allowDisabled) throw new ExtensionError("disabled");
  if (options.rejectLocked && install.settings.lock) throw new ExtensionError("locked");
  if (options.chatAccess !== undefined && (!canAsk(install) || accessKey(install) !== options.chatAccess))
    throw new ExtensionError("disabled");
  const timeZone = options.timeZone ?? install.settings.timeZone ?? "UTC";
  const records = new ExtensionRecords(userId, manifest, db);
  // Context lookup needs only declared fields. Resolving dynamic options can read unrelated private records.
  if (!options.skipDynamicOptions) await records.loadOptions();
  // The manifest follows the records', so an option added mid-chat can be used at once.
  return { get manifest() { return records.manifest; }, install, records, timeZone, today: localDate(timeZone, options.now) };
}
/** Records that pass a block's or tool's filters. */
/** The part of a filter the database can apply: "is" and "not" lists and "set: true". */
export function pushableWhere(where?: RecordFilter[]) {
  const pushed = (where ?? []).filter((f) => f.set === true || (f.set === undefined && (f.is || f.not?.length)));
  return pushed.length ? pushed : undefined;
}
export const filtered = (records: StoredRecord[], where?: RecordFilter[]) => (where?.length ? records.filter((r) => matchesWhere(r.data, where)) : records);
const round = (value: number, places = 1) => Math.round(value * 10 ** places) / 10 ** places;
const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
function dayOf(context: ExtensionContext, collectionId: string, record: StoredRecord) {
  const field = context.records.collection(collectionId).dateField!;
  return String(record.data[field]).slice(0, 10);
}
/** A field per day: summed, or the newest value that day. Oldest day first. */
function perDay(context: ExtensionContext, collectionId: string, records: StoredRecord[], field: string, mode: "sum" | "latest") {
  const days = new Map<string, number>();
  // Records arrive newest first; walk oldest first so "latest" keeps the newest.
  for (const record of [...records].reverse()) {
    const value = record.data[field];
    if (!isNumber(value)) continue;
    const day = dayOf(context, collectionId, record);
    // Rounded, so 0.2 + 0.4 + 4.4 is exactly 5 when it is compared with a limit.
    days.set(day, mode === "sum" ? round((days.get(day) ?? 0) + value, 6) : value);
  }
  return [...days.entries()].sort(([a], [b]) => a.localeCompare(b));
}
/** Days where records without `field` hold more than a share of the day's total of another field. */
function unclearDays(context: ExtensionContext, collectionId: string, records: StoredRecord[], field: string, { of, share }: { of: string; share: number }) {
  const totals = new Map(perDay(context, collectionId, records, of, "sum"));
  const without = perDay(context, collectionId, records.filter((r) => !isNumber(r.data[field])), of, "sum");
  return new Set(without.filter(([day, value]) => value / Math.max(totals.get(day) ?? 0, 1) > share).map(([day]) => day));
}
const dayNumber = (date: string) => Date.parse(`${date}T00:00:00Z`) / 864e5;
/** Least-squares slope of daily values, per week. 0 with fewer than two days. */
function trendPerWeek(points: [string, number][]) {
  if (points.length < 2) return 0;
  const xs = points.map(([d]) => dayNumber(d)), ys = points.map(([, v]) => v);
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length, my = ys.reduce((a, b) => a + b, 0) / ys.length;
  const sxx = xs.reduce((a, x) => a + (x - mx) ** 2, 0);
  if (!sxx) return 0;
  return (xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0) / sxx) * 7;
}
/** Records of a dated collection in a range; `excludeToday` leaves out the unfinished day. */
type Lister = (collection: string, range: DateRange, excludeToday?: boolean, where?: RecordFilter[]) => Promise<StoredRecord[]>;
// Apply one currency boundary to calculations, chat summaries and views. Queries and
// exports retain the original rows so the owner can review unresolved amounts.
async function homeRows(context: ExtensionContext, collection: string, rows: StoredRecord[]) {
  if (context.manifest.id !== EXPENSE_BOOK || collection !== "expenses" || !rows.some(r => transactionCurrency(r.data))) return rows;
  const home = (await context.records.single("settings"))?.data.currency;
  return rows.filter(r => !needsConversion(r.data, home));
}
function lister(context: ExtensionContext): Lister {
  const cache = new Map<string, Promise<StoredRecord[]>>();
  return (collection, range, excludeToday, where) => {
    // Filters the database can apply narrow the read before its cap, so an old unsettled split
    // isn't pushed out by newer entries; the rest are applied in memory by filtered().
    const pushed = pushableWhere(where);
    const key = `${collection}:${range}:${excludeToday ? 1 : 0}:${pushed ? JSON.stringify(pushed) : ""}`;
    if (!cache.has(key)) {
      const base = excludeToday ? addDays(context.today, -1) : context.today;
      const from = rangeStart(range, base, context.period);
      // Only an unrestricted list (for example, planned sessions) can extend into the future.
      const to = rangeEnd(range, base, context.period) ?? (range === "all" && !excludeToday ? undefined : base);
      cache.set(key, context.records.list(collection, { from, to, where: pushed }).then(rows => homeRows(context, collection, rows)));
    }
    return cache.get(key)!;
  };
}
async function aggregate(context: ExtensionContext, list: Lister, spec: Aggregate): Promise<number | undefined> {
  const records = filtered(await list(spec.collection, spec.range, spec.excludeToday, spec.where), spec.where);
  const of = spec.minDayOf ? new Map(perDay(context, spec.collection, records, spec.minDayOf, "sum")) : undefined;
  const unclear = spec.maxUnknown ? unclearDays(context, spec.collection, records, spec.field!, spec.maxUnknown) : undefined;
  const enough = ([day, total]: [string, number]) => !unclear?.has(day) && (spec.minDay === undefined || (of ? of.get(day) ?? 0 : total) >= spec.minDay);
  if (spec.op === "days_within") {
    const bound = async (b?: { compute: string; output: string }) => {
      if (!b) return undefined;
      const tool = context.manifest.tools.find((t) => t.kind === "compute" && t.name === b.compute) as ComputeTool;
      const result = await compute(context, tool, list);
      return result.ok ? result.outputs[b.output] ?? null : null;
    };
    const [low, high] = await Promise.all([bound(spec.low), bound(spec.high)]);
    // Without its bounds (no profile yet) the count is unknown, not zero.
    if (low === null || high === null) return undefined;
    return perDay(context, spec.collection, records, spec.field!, "sum").filter(enough).filter(([, v]) => (low === undefined || v >= low) && (high === undefined || v <= high)).length;
  }
  // With a field, "days" counts the days that have a value for it.
  if (spec.op === "days" && spec.field) return perDay(context, spec.collection, records, spec.field, "sum").filter(enough).length;
  if (spec.op === "days" || spec.op === "span_days") {
    const days = [...new Set(records.map((r) => dayOf(context, spec.collection, r)))].sort();
    if (spec.op === "days") return days.length;
    return days.length ? dayNumber(days[days.length - 1]) - dayNumber(days[0]) : 0;
  }
  if (spec.op === "count") return records.length;
  if (spec.op === "sum") return round(records.reduce((a, r) => a + (isNumber(r.data[spec.field!]) ? (r.data[spec.field!] as number) : 0), 0), 2);
  if (spec.op === "latest") {
    const value = records.find((r) => isNumber(r.data[spec.field!]))?.data[spec.field!];
    return isNumber(value) ? value : 0;
  }
  if (spec.op === "change") {
    const known = (rows: StoredRecord[]) => filtered(rows, spec.where).filter((r) => isNumber(r.data[spec.field!]));
    // A period can leave out today, as an unfinished day, but a value from today is whole.
    const now = [...(spec.excludeToday && context.period !== "last_month" ? known(await list(spec.collection, "today")) : []), ...known(records)];
    const last = now[0], first = known(await list(spec.collection, "prev_period", spec.excludeToday, spec.where))[0] ?? now.at(-1);
    return last && first && first.id !== last.id ? round((last.data[spec.field!] as number) - (first.data[spec.field!] as number), 3) : undefined;
  }
  const points = perDay(context, spec.collection, records, spec.field!, spec.op === "daily_avg" ? "sum" : "latest").filter(enough);
  if (spec.op === "daily_avg") return points.length ? round(points.reduce((a, [, v]) => a + v, 0) / points.length) : spec.orUnknown ? undefined : 0;
  return round(trendPerWeek(points), 3);
}
type ComputeTool = Extract<ExtensionTool, { kind: "compute" }>;
/** Inputs a compute tool needs, and its outputs when they are all there. */
export async function compute(context: ExtensionContext, tool: ComputeTool, list: Lister = lister(context), activity?: string) {
  const inputCollection = context.records.collection(tool.input);
  const input = await context.records.single(tool.input);
  const vars: Record<string, number | undefined> = {};
  for (const field of inputCollection.fields) {
    const value = input?.data[field.name];
    if (isNumber(value)) vars[field.name] = value;
    // An optional number the user left empty counts as 0; formulas test it with when().
    else if (!field.required && (field.type === "number" || field.type === "integer")) vars[field.name] = 0;
  }
  for (const [name, lookup] of Object.entries(tool.lookups ?? {})) {
    const option = lookup.field === "activity" && activity ? activity : input?.data[lookup.field];
    vars[name] = typeof option === "string" ? lookup.values[option] : undefined;
  }
  for (const [name, spec] of Object.entries(tool.aggregates ?? {})) vars[name] = await aggregate(context, list, spec);
  const [year, month, day] = context.today.split("-").map(Number);
  vars.day_of_month = day;
  vars.days_in_month = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const outputs: Record<string, number> = {};
  const missing = new Set<string>();
  for (const [name, formula] of tool.formulas) {
    try {
      outputs[name] = evaluateFormula(formula, vars);
      vars[name] = outputs[name];
    } catch (error) {
      if (!(error instanceof FormulaInputMissing)) throw error;
      // Report every real input this formula names that is empty, so the user is asked once for all of them.
      for (const name of new Set([error.input, ...(formula.match(/[a-z_][a-z0-9_]*/gi) ?? [])])) {
        if (vars[name] !== undefined) continue;
        const lookup = tool.lookups?.[name];
        const field = lookup ? lookup.field : name;
        if (inputCollection.fields.some((f) => f.name === field)) missing.add(field);
      }
    }
  }
  return missing.size ? { ok: false as const, missing: [...missing] } : { ok: true as const, outputs };
}
/* ---------- Views ---------- */

/**
 * A number field summed per value of `by`. An enum record with no value counts under the field's
 * fallback option, so spending without a category still adds up.
 */
function sumBy(records: StoredRecord[], by: string, field: string, byField: { type: string; custom?: { fallback?: string } }) {
  const sums = new Map<string, number>();
  for (const r of records) {
    const raw = r.data[by], v = r.data[field];
    const key = typeof raw === "string" && raw.trim() ? (byField.type === "enum" ? raw : raw.trim().replace(/\s+/g, " ")) : (byField.type === "enum" ? byField.custom?.fallback ?? "" : "");
    if (key && isNumber(v)) sums.set(key, (sums.get(key) ?? 0) + v);
  }
  return sums;
}
/** Limits per option, from a collection such as category budgets; the first one per option wins. */
async function limitsOf(context: ExtensionContext, spec: { collection: string; key: string; field: string }) {
  const limits = new Map<string, number>();
  for (const r of await context.records.list(spec.collection, { limit: 200 })) {
    const key = r.data[spec.key], v = r.data[spec.field];
    if (typeof key === "string" && isNumber(v) && !limits.has(key)) limits.set(key, v);
  }
  return limits;
}
/** One card, account or mail sender on the sources block. */
export type SourceGroup = {
  kind: "sender" | "card";
  key: string;
  label: string;
  /** The sender address or @domain, for senders. */
  address?: string;
  /** The sender's record ids (the same address can be saved twice), so the page can stop reading it. */
  senderIds?: string[];
  month: number;
  total: number;
  count: number;
  last: string | null;
  rows: { id: string; data: RecordData }[];
};
const SOURCE_ROWS = 40;
/**
 * Group a dated collection by mail sender and by a card or account field. A record from mail knows
 * its message; records saved before senders were noted on them are matched through the message.
 */
async function resolveSources(context: ExtensionContext, block: Extract<ViewBlock, { type: "sources" }>,
  text: (value: { en: string } & Record<string, string | undefined>) => string, unit?: string): Promise<ResolvedBlock> {
  // Totals so far: a future-dated entry doesn't count, and isn't read in place of a past one.
  // "This month" is month to date whatever the block's range, so the read covers both.
  const to = rangeEnd(block.range, context.today, context.period) ?? context.today;
  const monthStart = rangeStart("month", context.today)!;
  const rangeFrom = rangeStart(block.range, context.today, context.period);
  const rangeTo = to < context.today ? to : context.today;
  const records = filtered(await homeRows(context, block.collection, await context.records.list(block.collection, {
    from: rangeFrom && rangeFrom < monthStart ? rangeFrom : rangeFrom ? monthStart : undefined, to: context.today, where: pushableWhere(block.where),
  })), block.where);
  const mail = context.manifest.mail!;
  const senders = (await context.records.list(mail.senders.collection, { limit: 200 }))
    .map((r) => ({ id: r.id, address: cleanSender(r.data[mail.senders.field]), label: typeof r.data.label === "string" ? r.data.label.trim() : "" }))
    .filter((s): s is { id: string; address: string; label: string } => Boolean(s.address));
  const senderOf = await senderLookup(context, records, senders.map((s) => s.address));
  const dateField = context.records.collection(block.collection).dateField!;
  const group = (kind: SourceGroup["kind"], key: string, label: string, extra: Partial<SourceGroup> = {}): SourceGroup => ({ kind, key, label, month: 0, total: 0, count: 0, last: null, rows: [], ...extra });
  const groups = new Map<string, SourceGroup>();
  for (const s of senders) {
    const known = groups.get(`sender:${s.address}`);
    if (known) known.senderIds!.push(s.id);
    else groups.set(`sender:${s.address}`, group("sender", s.address, s.label || s.address, { address: s.address, senderIds: [s.id] }));
  }
  const add = (g: SourceGroup, r: StoredRecord) => {
    const v = r.data[block.field];
    const date = String(r.data[dateField]).slice(0, 10);
    if (isNumber(v) && date >= monthStart) g.month += v;
    if ((rangeFrom && date < rangeFrom) || date > rangeTo) return;
    if (isNumber(v)) g.total += v;
    g.count++;
    if (!g.last || date > g.last) g.last = date;
    if (g.rows.length < SOURCE_ROWS) g.rows.push({ id: r.id, data: r.data });
  };
  for (const r of records) {
    const sender = senderOf(r);
    const s = sender ? groups.get(`sender:${sender}`) : undefined;
    if (s) add(s, r);
    const raw = r.data[block.by];
    const card = typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "";
    if (!card) continue;
    const key = `card:${card.toLowerCase()}`;
    if (!groups.has(key)) groups.set(key, group("card", card, card));
    add(groups.get(key)!, r);
  }
  const out = [...groups.values()].map((g) => ({ ...g, month: round(g.month, 2), total: round(g.total, 2) }))
    .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "card" ? -1 : 1) || b.total - a.total || b.count - a.count || a.label.localeCompare(b.label));
  return { type: "sources", label: text(block.label), collection: block.collection, columns: block.columns, unit, range: block.range, groups: out, empty: block.empty ? text(block.empty) : undefined };
}
/**
 * The listed sender each record came from. Records note it since 0.1.9; older mail records are
 * looked up through their message, reading only the sender address.
 */
async function senderLookup(context: ExtensionContext, records: StoredRecord[], senders: string[]) {
  const pick = (address: unknown) => (typeof address === "string" ? senderFor(address, senders) : undefined);
  const byMessage = new Map<string, string | undefined>();
  // The stored sender resolves against today's list first (an address now covered by a domain);
  // one no longer covered (a domain replaced by one address) falls back to the message's address.
  const stored = (r: StoredRecord) => (typeof r.source?.sender === "string" ? (senders.includes(r.source.sender) ? r.source.sender : pick(r.source.sender)) : undefined);
  const unknown = [...new Set(records.filter((r) => r.source?.kind === "mail" && typeof r.source.messageId === "string" && !stored(r)).map((r) => String(r.source!.messageId)))];
  for (let i = 0; i < unknown.length && senders.length; i += 100) {
    const ids = unknown.slice(i, i + 100);
    const { data } = await context.records.db.from("email_messages").select("id,normalized_from_email").eq("user_id", context.records.userId).in("id", ids)
      .then((result) => result, () => ({ data: null }));
    for (const row of (data ?? []) as { id: string; normalized_from_email: string | null }[]) byMessage.set(row.id, pick(row.normalized_from_email));
  }
  return (r: StoredRecord) => {
    if (r.source?.kind !== "mail") return undefined;
    const covered = stored(r);
    if (covered) return covered;
    return typeof r.source.messageId === "string" ? byMessage.get(r.source.messageId) : undefined;
  };
}
/** Locked statements per sender, from ordinary reads and extras-only scans, each message counted once. */
export function lockedCounts(state: { locked?: { sender: string; messages: string[] }[]; extrasLocked?: { sender: string; messages: string[] }[] }) {
  const bySender = new Map<string, Set<string>>();
  for (const l of [...(state.locked ?? []), ...(state.extrasLocked ?? [])]) {
    bySender.set(l.sender, new Set([...(bySender.get(l.sender) ?? []), ...l.messages]));
  }
  return [...bySender].filter(([, ids]) => ids.size).map(([sender, ids]) => ({ sender, count: ids.size }));
}
export type BreakdownRow = { key: string; label: string; value: number; limit: number | null; before?: number; color?: string;
  subs?: { label: string; value: number }[]; entries?: { date: string; title: string; amount: number }[] };
export type BreakdownData = { label: string; total: number; gross?: number; refunds?: number; rows: BreakdownRow[]; empty?: string; totalBefore?: number };
export type ResolvedBlock =
  | { type: "targetReason"; activity: string; weight: number; logged: number; weighDays: number; adaptive: boolean }
  | { type: "conversion"; home: string; rows: { id: string; data: RecordData; date: string; merchant: string; amount: number; currency: string }[] }
  | { type: "bills"; overview: BillOverview }
  | { type: "row"; blocks: ResolvedBlock[] }
  | { type: "stat"; label: string; value: number | null; unit?: string; decimals?: number; signed?: boolean; caption?: string; of?: number | null; to?: number | null }
  | { type: "ring"; label: string; value: number | null; target: number | null; unit?: string; decimals?: number; goal: "target" | "range" | "min" | "max"; low?: number | null; high?: number | null }
  | { type: "chart"; label: string; chart: "line" | "bar"; unit?: string; from: string; to: string; points: { date: string; value: number }[]; reference?: { value: number; label: string } }
  | { type: "list"; label: string; collection: string; columns: string[]; colors?: Record<string, string>; rows: { id: string; data: RecordData }[]; empty?: string; edit?: string[]; split?: true }
  | { type: "limits"; unit?: string; rows: { key: string; label: string; value: number; limit: number }[] }
  | { type: "sources"; label: string; collection: string; columns: string[]; unit?: string; range: DateRange; groups: SourceGroup[]; empty?: string }
  | { type: "setup"; label: string; text: string; collection: string; fields: string[]; initial?: RecordData }
  | { type: "form"; label: string; collection: string; fields: string[]; submit?: string; initial?: RecordData; single: boolean }
  | { type: "markdown"; text: string }
  | { type: "callout"; tone: "good" | "info" | "warn"; text: string }
  | { type: "quick"; label: string; from: string; into: string; title: string; map: Record<string, string>; scale: string[]; choose: string[]; items: { id: string; data: RecordData }[]; empty?: string; group?: string }
  /** Past groups (a day's meal), newest first, each with its records and the total of `sum`. */
  | { type: "repeat"; label: string; collection: string; by: string; title: string; copy: string[]; sum?: string; save?: { collection: string; name: string; map: Record<string, string> };
      today: string; groups: { date: string; key: string; items: { id: string; data: RecordData }[]; total: number | null }[]; empty?: string }
  | { type: "add"; label: string; collection: string; field: string; amounts: number[]; unit?: string; total: number }
  | { type: "prompts"; label?: string; items: { label: string; ask: string }[] }
  | ({ type: "breakdown"; unit?: string; alternatives?: BreakdownData[] } & BreakdownData)
  | { type: "top"; label: string; rows: { value: string; label: string; count: number }[]; empty?: string }
  | { type: "mail"; label: string; senders: number; lastCheckedAt: string | null; imported: number; error: string | null; locked: { sender: string; count: number }[]; passwords: string[] }
  | { type: "import"; label: string }
  | { type: "suggestSenders"; label: string }
  | ResolvedTips
  | { type: "options"; label: string; collection: string; field: string; store: string; empty?: string;
      rows: { key: string; label: string; color?: string; builtIn: boolean; hidden: boolean; renamed: boolean; recordId: string | null; count: number }[] }
  | { type: "composer"; label: string; collection: string; fields: JournalFields; date: string; entries: JournalEntry[]; companion?: CompanionFlags;
      /** Yesterday, when it has no entry although the days before it do. */
      missed?: string }
  | { type: "month"; label: string; collection: string; fields: JournalFields; month: string; days: JournalDay[] }
  | { type: "pixels"; label: string; collection: string; fields: JournalFields; year: string; days: JournalDay[] }
  | { type: "trends"; label: string; collection: string; fields: JournalFields; trends: Trends; calendar: boolean }
  /** Pins for places Alba found, the entries behind them, and who was mentioned with them (for the person filter). */
  | { type: "map"; label: string; collection: string; fields: JournalFields; pins: PlacePin[]; entries: JournalEntry[]; people: { name: string; entries: string[] }[]; waiting: number; unfound: string[]; lookups: boolean }
  /** The years that have entries, newest first, with how many; the page loads the entries it prints. */
  | { type: "book"; label: string; collection: string; fields: JournalFields; years: { year: string; entries: number }[] }
  | { type: "onthisday"; label: string; collection: string; fields: JournalFields; date: string; entries: JournalEntry[]; empty?: string }
  | { type: "companion"; label: string; collection: string; fields: JournalFields; settings: CompanionSettings; proposals: JournalEntry[]; prompt: { id: string; date: string; question: string } | null }
  | { type: "companionSettings"; label: string; settings: CompanionSettings; error: string | null }
  | { type: "lockSettings"; label: string; enabled: boolean; minutes: number | null };
/** What the pages need to know about Alba's part to offer the private mark. */
export type CompanionFlags = { learning: boolean | null; defaultPrivate: boolean };
/** One record of a journal collection, as the journal blocks show it. `data` is there only when the block edits it. */
export type JournalEntry = {
  id: string; date: string; excerpt: string; mark: string | null; media: string[]; template: string | null; layout: string | null;
  /** Written by Alba (the companion), not the user. */
  alba?: true;
  /** Marked private from Alba. */
  private?: true;
  earlier?: true;
  /** A recap Alba wrote of the week that ends that day, or of the year. */
  recap?: "week" | "year";
  data?: RecordData;
  /** When it was written and last changed, with `data`. */
  createdAt?: string;
  updatedAt?: string;
  /** What Alba found in it: chips and proposals (only where the block edits it). */
  mentions?: JournalMention[];
};
export type JournalMention = { id: string; kind: string; label: string; ref: string | null; state: string };
/** A day of a journal collection: its newest mark, first photo, a short excerpt and how many records. */
export type JournalDay = { date: string; mark: string | null; media: string | null; excerpt: string; count: number; alba?: true };
export type ViewMissingInputs = { tool: string; fields: string[] };
const EXCERPT = 280;
/** How many days back "you missed yesterday" looks for a habit. */
const MISSED_LOOKBACK = 14;
export function journalEntry(context: ExtensionContext, collection: string, fields: JournalFields, record: StoredRecord, full = false): JournalEntry {
  const pick = (name?: string) => (name && typeof record.data[name] === "string" ? record.data[name] as string : null);
  return {
    id: record.id, date: dayOf(context, collection, record), excerpt: richTextPlain(record.data[fields.text], EXCERPT),
    mark: pick(fields.mark), media: fields.media ? mediaIds(record.data[fields.media]) : [], template: pick(fields.template), layout: pick(fields.layout),
    ...(fields.author && record.data[fields.author] === "alba" ? { alba: true as const } : {}),
    ...(fields.private && record.data[fields.private] === true ? { private: true as const } : {}),
    ...(fields.recap && (record.data[fields.recap] === "week" || record.data[fields.recap] === "year") ? { recap: record.data[fields.recap] as "week" | "year" } : {}),
    ...(full ? { data: record.data, createdAt: record.createdAt, updatedAt: record.updatedAt, ...(!withinReadingScope(context.install.settings.companion, record) ? { earlier: true as const } : {}) } : {}),
  };
}
export const mentionOf = (m: StoredRecord): JournalMention => ({ id: m.id, kind: String(m.data.kind), label: String(m.data.label), ref: typeof m.data.ref === "string" ? m.data.ref : null, state: String(m.data.state ?? "auto") });
/**
 * Entries that belong in the diary's pages. Alba's entries the user hasn't kept yet appear only on
 * Alba's cards, and an entry that was emptied of everything is not a day written.
 */
export const shown = (fields: JournalFields) => (record: StoredRecord) => !isBlankEntry(fields, record.data)
  && !(fields.author && fields.status && record.data[fields.author] === "alba" && record.data[fields.status] === "proposed");
/** Every record of a collection up to a day, newest first, past the limit of one read. */
export async function allRecords(records: ExtensionRecords, collection: string, to: string) {
  const all: StoredRecord[] = [];
  for (;;) {
    const page = await records.list(collection, { to, offset: all.length });
    all.push(...page);
    if (page.length < RECORD_READ_LIMIT) return all;
  }
}
export function companionFlags(context: ExtensionContext, collection: string): CompanionFlags | undefined {
  if (context.manifest.companion?.collection !== collection) return undefined;
  const { learning, defaultPrivate } = companionSettings(context.install.settings.companion);
  return { learning, defaultPrivate };
}
/** Records grouped by day (records arrive newest first, so the first one seen is the newest). */
export function journalDays(context: ExtensionContext, collection: string, fields: JournalFields, records: StoredRecord[]): JournalDay[] {
  const days = new Map<string, JournalDay>();
  for (const record of records.filter(shown(fields))) {
    const entry = journalEntry(context, collection, fields, record);
    const day = days.get(entry.date) ?? { date: entry.date, mark: null, media: null, excerpt: "", count: 0, alba: true as const };
    day.count++;
    if (!entry.alba) delete day.alba;
    day.mark ??= entry.mark;
    day.media ??= entry.media[0] ?? null;
    if (!day.excerpt && entry.excerpt) day.excerpt = entry.excerpt;
    days.set(entry.date, day);
  }
  return [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
}
export const monthEnd = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
};
/** A calendar layer's days between two dates, for Albarque's Calendar. */
export async function calendarLayerDays(context: ExtensionContext, from: string, to: string) {
  const layer = context.manifest.calendarLayer;
  if (!layer) return [];
  return journalDays(context, layer.collection, layer.fields, await context.records.list(layer.collection, { from, to }));
}
/** Fill a view's blocks with values from the extension's own records. */
export async function resolveView(context: ExtensionContext, viewId: string, locale: string) {
  const view = context.manifest.views.find((v) => v.id === viewId) ?? context.manifest.views[0];
  const text = (value: { en: string } & Record<string, string | undefined>) => value[locale] ?? value.en;
  const list = lister(context);
  const computeCache = new Map<string, ReturnType<typeof compute>>();
  const missing: ViewMissingInputs[] = [];
  const computed = (name: string) => {
    if (!computeCache.has(name)) {
      const tool = context.manifest.tools.find((t) => t.name === name && t.kind === "compute") as ComputeTool;
      computeCache.set(name, compute(context, tool, list).then((result) => {
        if (!result.ok && !tool.quiet) missing.push({ tool: name, fields: result.missing });
        return result;
      }));
    }
    return computeCache.get(name)!;
  };
  const value = async (binding: Binding): Promise<number | null> => {
    if ("compute" in binding) {
      const result = await computed(binding.compute);
      return result.ok ? result.outputs[binding.output] ?? null : null;
    }
    const collection = context.records.collection(binding.collection);
    const records = collection.single
      ? filtered([await context.records.single(binding.collection)].filter((r): r is StoredRecord => Boolean(r)), binding.where)
      : filtered(await list(binding.collection, binding.range ?? "all", binding.excludeToday, binding.where), binding.where);
    if (binding.op === "count") return records.length;
    if (binding.op === "daily_avg") {
      const days = perDay(context, binding.collection, records, binding.field!, "sum");
      return days.length ? round(days.reduce((a, [, v]) => a + v, 0) / days.length) : null;
    }
    const numbers = records.map((r) => r.data[binding.field!]).filter(isNumber);
    if (!numbers.length) return binding.op === "sum" ? 0 : null;
    switch (binding.op) {
      case "sum": return round(numbers.reduce((a, b) => a + b, 0), money ? 2 : 1);
      case "avg": return round(numbers.reduce((a, b) => a + b, 0) / numbers.length, money ? 2 : 1);
      case "min": return Math.min(...numbers);
      case "max": return Math.max(...numbers);
      case "latest": return numbers[0];
    }
  };
  const units = new Map<string, Promise<string | undefined>>();
  const unitOf = (unit: string | undefined): Promise<string | undefined> => {
    if (!unit?.startsWith("=")) return Promise.resolve(unit);
    if (!units.has(unit)) {
      const [collection, field] = unit.slice(1).split(".");
      units.set(unit, context.records.single(collection).then((r) => {
        const v = r?.data[field];
        return typeof v === "string" && v.trim() ? v.trim().toUpperCase() : undefined;
      }));
    }
    return units.get(unit)!;
  };
  const money = context.manifest.id === EXPENSE_BOOK;
  const colors = new Map<string, Promise<Map<string, unknown>>>();
  async function colorMap(field: string) {
    const store = field === "category" ? "categories" : "income_categories";
    if (!colors.has(store)) colors.set(store, context.records.list(store, { limit: 200 })
      .then(rows => new Map(rows.map(r => [String(r.data.key), r.data.color]))));
    return colors.get(store)!;
  }
  const resolve = async (block: ViewBlock): Promise<ResolvedBlock | null> => {
    const unit = "unit" in block ? await unitOf(block.unit) : undefined;
    switch (block.type) {
      case "row": return { type: "row", blocks: (await Promise.all(block.blocks.map(resolve))).filter((b): b is ResolvedBlock => Boolean(b)) };
      case "stat": if (block.show && ((await value(block.show)) ?? 0) <= 0) return null; return { of: block.of ? await value(block.of) : undefined, to: block.to ? await value(block.to) : undefined, type: "stat", label: text(block.label), value: await value(block.value), unit, decimals: currencyDigits(unit) ?? block.decimals, signed: block.signed, caption: block.caption ? text(block.caption) : undefined };
      case "ring": {
        const goal = block.goal ?? "target";
        const range = goal === "range" && block.low && block.high ? { low: await value(block.low), high: await value(block.high) } : {};
        return { type: "ring", label: text(block.label), value: await value(block.value), target: await value(block.target), unit, decimals: block.decimals, goal, ...range };
      }
      case "chart": {
        const records = filtered(await list(block.collection, block.range, block.excludeToday, block.where), block.where);
        const points = perDay(context, block.collection, records, block.field, block.perDay ?? "latest").map(([date, v]) => ({ date, value: round(v, money ? 2 : 1) }));
        const base = block.excludeToday ? addDays(context.today, -1) : context.today;
        const from = rangeStart(block.range, base, context.period) ?? points[0]?.date ?? base;
        const to = rangeEnd(block.range, base, context.period) ?? base;
        const reference = block.reference ? await value(block.reference.value) : null;
        return { type: "chart", label: text(block.label), chart: block.chart, unit, from, to, points,
          ...(reference ? { reference: { value: reference, label: text(block.reference!.label) } } : {}) };
      }
      case "list": {
        const records = filtered(await list(block.collection, block.range, undefined, block.where), block.where).slice(0, block.limit ?? 50);
        if (block.hideEmpty && !records.length) return null;
        const colored = money && block.columns.find(f => f === "category" || f === "income_source");
        const overrides = colored ? await colorMap(colored) : undefined;
        return { type: "list", ...(overrides ? { colors: Object.fromEntries([...overrides].map(([k, v]) => [k, categoryColor(k, v)])) } : {}), label: text(block.label), collection: block.collection, columns: block.columns,
          rows: records.map((r) => ({ id: r.id, data: r.data })), empty: block.empty ? text(block.empty) : undefined, ...(block.edit?.length ? { edit: block.edit } : {}),
          ...(block.split ? { split: true } : {}) };
      }
      case "form": {
        const collection = context.records.collection(block.collection);
        const initial = collection.single ? (await context.records.single(block.collection))?.data : undefined;
        return { type: "form", label: text(block.label), collection: block.collection, fields: block.fields, submit: block.submit ? text(block.submit) : undefined, initial, single: Boolean(collection.single) };
      }
      case "markdown": return { type: "markdown", text: text(block.text) };
      case "callout": {
        if (block.show && ((await value(block.show)) ?? 0) <= 0) return null;
        const v = await value(block.value);
        if (v === null) return null;
        const chosen = block.cases.find((c) => c.below === undefined || v < c.below) ?? block.cases[block.cases.length - 1];
        return { type: "callout", tone: chosen.tone, text: text(chosen.text) };
      }
      case "quick": {
        let items = await context.records.list(block.from, { limit: block.group ? RECORD_READ_LIMIT : 24 });
        if (block.group) {
          // Pick up to 24 groups from the newest records, then read each group on its own, so a meal
          // whose older foods fell past the read limit is still shown whole. A group too big for one
          // read is left out rather than shown with foods missing.
          const group = block.group;
          const names = [...new Set(items.map((r) => r.data[group]).filter((v): v is string => typeof v === "string" && v.trim().length > 0))].slice(0, 24);
          // The reads go one after another and stop once RECORD_READ_LIMIT records were read in all.
          items = [];
          let budget = RECORD_READ_LIMIT;
          for (const name of names) {
            if (budget <= 0) break;
            const read = await context.records.list(block.from, { match: { field: group, values: [name] }, limit: budget });
            budget -= read.length;
            if (budget > 0) items.push(...read);
          }
        }
        return { type: "quick", label: text(block.label), from: block.from, into: block.into, title: block.title, map: block.map, scale: block.scale ?? [], choose: block.choose ?? [],
          items: items.map((r) => ({ id: r.id, data: r.data })), empty: block.empty ? text(block.empty) : undefined, ...(block.group ? { group: block.group } : {}) };
      }
      case "repeat": {
        const by = context.records.collection(block.collection).fields.find((f) => f.name === block.by)!;
        const order = (key: string) => { const i = by.options?.indexOf(key) ?? -1; return i < 0 ? 99 : i; };
        const groups = new Map<string, { date: string; key: string; items: { id: string; data: RecordData }[]; total: number | null }>();
        let recent = await context.records.list(block.collection, { from: addDays(context.today, -(block.days ?? 7)), to: context.today, limit: 400 });
        // At the limit the oldest day may be cut short, so it is left out.
        if (recent.length >= 400) {
          const oldest = dayOf(context, block.collection, recent[recent.length - 1]);
          recent = recent.filter((r) => dayOf(context, block.collection, r) !== oldest);
        }
        for (const r of recent) {
          const date = dayOf(context, block.collection, r), key = typeof r.data[block.by] === "string" ? String(r.data[block.by]) : "";
          if (!date || !key) continue;
          const group = groups.get(`${date}:${key}`) ?? { date, key, items: [], total: block.sum ? 0 : null };
          group.items.push({ id: r.id, data: r.data });
          const v = block.sum ? r.data[block.sum] : undefined;
          if (group.total !== null && isNumber(v)) group.total = round(group.total + v);
          groups.set(`${date}:${key}`, group);
        }
        return { type: "repeat", label: text(block.label), collection: block.collection, by: block.by, title: block.title, copy: block.copy, today: context.today,
          ...(block.sum ? { sum: block.sum } : {}), ...(block.save ? { save: block.save } : {}), empty: block.empty ? text(block.empty) : undefined,
          groups: [...groups.values()].sort((a, b) => b.date.localeCompare(a.date) || order(a.key) - order(b.key)).slice(0, 40) };
      }
      case "add": {
        const total = (await list(block.collection, "today")).map((r) => r.data[block.field]).filter(isNumber).reduce((a, b) => a + b, 0);
        return { type: "add", label: text(block.label), collection: block.collection, field: block.field, amounts: block.amounts, unit, total: round(total) };
      }
      case "breakdown": {
        const by = context.records.collection(block.collection).fields.find((f) => f.name === block.by)!;
        const current = filtered(await list(block.collection, block.range, undefined, block.where), block.where);
        const sums = sumBy(current, block.by, block.field, by);
        // Per row, the totals by `sub` (tags within a category); entries without one count as untagged.
        const subs = new Map<string, Map<string, number>>();
        if (block.sub) {
          for (const r of current) {
            const raw = r.data[block.by], v = r.data[block.field];
            const key = typeof raw === "string" && raw.trim() ? raw : by.custom?.fallback ?? "";
            if (!key || !isNumber(v)) continue;
            const tag = typeof r.data[block.sub] === "string" ? String(r.data[block.sub]).trim() : "";
            const m = subs.get(key) ?? new Map<string, number>();
            m.set(tag, (m.get(tag) ?? 0) + v);
            subs.set(key, m);
          }
        }
        const subRows = (key: string) => {
          const m = subs.get(key);
          // Only worth opening when something in the row is tagged.
          if (!m || ![...m.keys()].some(Boolean)) return {};
          return { subs: [...m].map(([label, value]) => ({ label, value: round(value, 2) })).filter((x) => x.value !== 0).sort((a, b) => (a.label ? 0 : 1) - (b.label ? 0 : 1) || b.value - a.value) };
        };
        const limits = block.limits ? await limitsOf(context, block.limits) : new Map<string, number>();
        const before = block.compare ? sumBy(filtered(await list(block.collection, "prev_period", undefined, block.where), block.where), block.by, block.field, by) : new Map<string, number>();
        const keys = new Set([...sums.keys(), ...limits.keys(), ...before.keys()]);
        const category = money && (block.by === "category" || block.by === "income_source");
        const overrides = category ? await colorMap(block.by) : undefined;
        const detail = new Map<string, NonNullable<BreakdownRow["entries"]>>();
        if (category || (money && block.by === "merchant")) {
          for (const { data } of current) {
            const key = String(data[block.by] || by.custom?.fallback || "");
            const entries = detail.get(key) ?? [];
            if (entries.length < 20) entries.push({ date: String(data.date), title: String(data.item || data.merchant), amount: Number(data.amount) });
            detail.set(key, entries);
          }
        }
        const rows = [...keys].map((key) => ({ key, ...(category ? { color: categoryColor(key, overrides?.get(key)) } : {}),
          ...(detail.has(key) ? { entries: detail.get(key) } : {}), label: by.optionLabels?.[key] ? text(by.optionLabels[key]) : key, value: round(sums.get(key) ?? 0, 2), limit: limits.get(key) ?? null,
          ...(block.compare ? { before: round(before.get(key) ?? 0, 2) } : {}), ...subRows(key) }))
          .sort((a, b) => b.value - a.value || (b.limit ?? 0) - (a.limit ?? 0) || (b.before ?? 0) - (a.before ?? 0));
        const alternatives: BreakdownData[] = [];
        if (money && block.by === "category" && block.range === "period") {
          for (const [kind, field, label] of [
            ["income", "income_source", { en: "Income", "zh-CN": "收入", ja: "収入" }],
            ["transfer", "merchant", { en: "Transfers", "zh-CN": "转账", ja: "振替" }],
          ] as const) {
            const other = await resolve({ type: "breakdown", collection: "expenses", field: "amount", by: field,
              range: block.range, label, compare: true, where: [{ field: "kind", is: [kind] }] });
            if (other?.type === "breakdown") alternatives.push(other);
          }
        }
        const refunds = money && block.by === "category"
          ? round(current.reduce((sum, r) => sum + Math.max(0, -Number(r.data[block.field])), 0), 2) : 0;
        const gross = refunds ? round(current.reduce((sum, r) => sum + Math.max(0, Number(r.data[block.field])), 0), 2) : 0;
        return { type: "breakdown", ...(refunds ? { refunds, gross } : {}), ...(alternatives.length ? { alternatives } : {}), label: text(block.label), unit, total: round(rows.reduce((a, r) => a + r.value, 0), 2), rows, empty: block.empty ? text(block.empty) : undefined,
          ...(block.compare ? { totalBefore: round([...before.values()].reduce((a, v) => a + v, 0), 2) } : {}) };
      }
      case "options": {
        const field = context.records.collection(block.collection).fields.find((f) => f.name === block.field)!;
        const base = context.records.base.collections.find((c) => c.id === block.collection)!.fields.find((f) => f.name === block.field)!;
        const store = field.custom!.collection;
        const stored = new Map((await context.records.list(store, { limit: 200 })).map((r) => [String(r.data.key), r]));
        const counts = new Map<string, number>();
        const dated = context.records.collection(block.collection).dateField;
        for (const r of await context.records.list(block.collection, dated ? { from: addDays(context.today, -89) } : {})) {
          const key = r.data[block.field];
          if (typeof key === "string") counts.set(key, (counts.get(key) ?? 0) + 1);
        }
        const hidden = new Set(field.hiddenOptions ?? []);
        const rows = (field.options ?? []).map((key) => {
          const builtIn = Boolean(base.options?.includes(key));
          const own = stored.get(key);
          return { key, ...(money ? { color: categoryColor(key, own?.data.color) } : {}), label: field.optionLabels?.[key] ? text(field.optionLabels[key]) : key, builtIn, hidden: hidden.has(key),
            renamed: builtIn && typeof own?.data.name === "string" && own.data.name.trim() !== "", recordId: own?.id ?? null, count: counts.get(key) ?? 0 };
        });
        return { type: "options", label: text(block.label), collection: block.collection, field: block.field, store, rows, empty: block.empty ? text(block.empty) : undefined };
      }
      case "limits": {
        const by = context.records.collection(block.collection).fields.find((f) => f.name === block.by)!;
        // Spending so far: an entry dated later this month doesn't count yet, as in the desktop alert.
        const sums = sumBy(filtered(await homeRows(context, block.collection, await context.records.list(block.collection, {
          from: rangeStart(block.range, context.today, context.period), to: context.today, where: pushableWhere(block.where),
        })), block.where), block.by, block.field, by);
        const rows = [...await limitsOf(context, block.limits)].filter(([, limit]) => limit > 0)
          .map(([key, limit]) => ({ key, label: by.optionLabels?.[key] ? text(by.optionLabels[key]) : key, value: round(sums.get(key) ?? 0, 2), limit }))
          .filter((r) => r.value >= r.limit * block.near)
          .sort((a, b) => b.value / b.limit - a.value / a.limit);
        return rows.length ? { type: "limits", unit, rows } : null;
      }
      case "sources": return await resolveSources(context, block, text, unit);
      case "optionTips": return context.install.settings.access?.read === false ? null : await resolveTips(context, block, text, unit);
      case "top": {
        const field = context.records.collection(block.collection).fields.find((f) => f.name === block.field)!;
        const counts = new Map<string, { label: string; count: number }>();
        for (const r of filtered(await list(block.collection, block.range, undefined, block.where), block.where)) {
          const raw = r.data[block.field];
          if (typeof raw !== "string" || !raw.trim()) continue;
          const key = raw.trim().toLowerCase();
          const entry = counts.get(key) ?? { label: field.optionLabels?.[raw] ? text(field.optionLabels[raw]) : raw.trim(), count: 0 };
          entry.count++;
          counts.set(key, entry);
        }
        const rows = [...counts.entries()].map(([value, e]) => ({ value, ...e })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)).slice(0, block.limit ?? 8);
        return { type: "top", label: text(block.label), rows, empty: block.empty ? text(block.empty) : undefined };
      }
      case "mail": {
        const mail = context.manifest.mail!;
        const senders = await context.records.list(mail.senders.collection, { limit: 200 });
        const state = context.install.settings.mail ?? {};
        return { type: "mail", label: text(block.label), senders: senders.length, lastCheckedAt: state.lastCheckedAt ?? null, imported: state.imported ?? 0, error: state.error ?? null,
          locked: lockedCounts(state), passwords: Object.keys(state.pdfPasswords ?? {}) };
      }
      case "import": return { type: "import", label: text(block.label) };
      case "suggestSenders": return { type: "suggestSenders", label: text(block.label) };
      case "composer": {
        const yesterday = addDays(context.today, -1);
        const recent = (await context.records.list(block.collection, { from: addDays(context.today, -MISSED_LOOKBACK), to: context.today })).filter(shown(block.fields));
        const entries = recent.filter((r) => dayOf(context, block.collection, r) === context.today).map((r) => journalEntry(context, block.collection, block.fields, r, true));
        const companion = companionFlags(context, block.collection);
        if (companion) {
          const mentions = await mentionsOf(context, entries.map((e) => e.id), context.today, context.today);
          for (const entry of entries) entry.mentions = mentions.filter((m) => m.data.entry === entry.id).map(mentionOf);
        }
        // Someone who writes most days may want to fill the gap. After a longer break nothing is said.
        const earlier = recent.map((r) => dayOf(context, block.collection, r)).filter((date) => date < context.today);
        return { type: "composer", label: text(block.label), collection: block.collection, fields: block.fields, date: context.today, entries,
          ...(companion ? { companion } : {}), ...(earlier.length && !earlier.includes(yesterday) ? { missed: yesterday } : {}) };
      }
      case "companion": {
        const companion = context.manifest.companion!;
        const settings = companionSettings(context.install.settings.companion);
        const from = addDays(context.today, -PROPOSAL_DAYS + 1);
        const dateField = context.manifest.collections.find((c) => c.id === companion.collection)?.dateField ?? "date";
        const pending = settings.learning
          ? (await context.records.list(companion.collection, { from: addDays(context.today, -PROPOSAL_LOOKBACK), to: context.today }))
            .filter((r) => isPendingAlba(companion, r.data) && proposalDay(r, dateField) >= from)
          : [];
        const prompts = settings.learning ? await context.records.list(companion.prompts, { from: addDays(context.today, -1), to: context.today }) : [];
        const open = prompts.find((p) => p.data.state === "asked");
        return { type: "companion", label: text(block.label), collection: companion.collection, fields: companion.fields, settings,
          proposals: pending.map((r) => journalEntry(context, companion.collection, companion.fields, r, true)),
          prompt: open ? { id: open.id, date: String(open.data.date), question: String(open.data.question) } : null };
      }
      case "bills": return { type: "bills", overview: await billOverview(context) };
      case "lockSettings":
        return { type: "lockSettings", label: text(block.label), enabled: Boolean(context.install.settings.lock), minutes: context.install.settings.lock?.minutes ?? null };
      case "companionSettings":
        return { type: "companionSettings", label: text(block.label), settings: companionSettings(context.install.settings.companion), error: context.install.settings.companionState?.error ?? null };
      case "month": {
        const month = (context.at ?? context.today).slice(0, 7);
        const records = await context.records.list(block.collection, { from: `${month}-01`, to: monthEnd(month) });
        return { type: "month", label: text(block.label), collection: block.collection, fields: block.fields, month, days: journalDays(context, block.collection, block.fields, records) };
      }
      case "trends": {
        const today = context.today;
        const from = addDays(today, -7 * TREND_WEEKS - 7);
        const records = (await context.records.list(block.collection, { from, to: today })).filter(shown(block.fields))
          .filter((r) => !block.fields.author || r.data[block.fields.author] !== "alba");
        const markField = context.manifest.collections.find((c) => c.id === block.collection)?.fields.find((f) => f.name === block.fields.mark);
        const scores = moodScores(markField);
        const byDay = new Map<string, { mood: number | null; energy: number[]; at: string }>();
        for (const r of records) {
          const date = dayOf(context, block.collection, r);
          const day = byDay.get(date) ?? { mood: null, energy: [], at: "" };
          const mark = block.fields.mark ? r.data[block.fields.mark] : undefined;
          if (typeof mark === "string" && scores.has(mark) && r.updatedAt >= day.at) { day.mood = scores.get(mark)!; day.at = r.updatedAt; }
          const energy = block.fields.energy ? r.data[block.fields.energy] : undefined;
          if (typeof energy === "number") day.energy.push(energy);
          byDay.set(date, day);
        }
        const days = [...byDay].map(([date, d]) => ({ date, mood: d.mood, energy: d.energy.length ? d.energy.reduce((a, b) => a + b, 0) / d.energy.length : null }));
        // The calendar comparison only once the user let Alba help with the diary.
        const calendar = companionSettings(context.install.settings.companion).learning === true;
        const busy = calendar ? await busyDays(context.records.db, context.records.userId, from, today, context.timeZone) : undefined;
        return { type: "trends", label: text(block.label), collection: block.collection, fields: block.fields, calendar: Boolean(busy),
          trends: computeTrends(days, today, busy, [...scores].map(([key, score]) => ({ key, score }))) };
      }
      case "pixels": {
        const year = (context.at ?? context.today).slice(0, 4);
        const records = await context.records.list(block.collection, { from: `${year}-01-01`, to: `${year}-12-31` });
        return { type: "pixels", label: text(block.label), collection: block.collection, fields: block.fields, year, days: journalDays(context, block.collection, block.fields, records) };
      }
      case "map": {
        const companion = context.manifest.companion;
        const settings = companionSettings(context.install.settings.companion);
        const mentions = companion ? await allRecords(context.records, companion.mentions, context.today) : [];
        const records = mentions.length ? (await allRecords(context.records, block.collection, context.today)).filter(shown(block.fields)) : [];
        const ids = new Set(records.map((r) => r.id));
        const pins = pinsOf(mentions, ids);
        const pinned = new Set(pins.flatMap((p) => p.entries));
        const people = new Map<string, { name: string; entries: string[] }>();
        for (const m of mentions) {
          const entry = String(m.data.entry);
          if (m.data.kind !== "person" || !pinned.has(entry)) continue;
          const name = String(m.data.label);
          const person = people.get(placeKey(name)) ?? { name, entries: [] };
          if (!person.entries.includes(entry)) person.entries.push(entry);
          people.set(placeKey(name), person);
        }
        const unfound = [...new Set(mentions.filter((m) => m.data.kind === "place" && m.data.geo === "none" && ids.has(String(m.data.entry))).map((m) => String(m.data.label)))];
        return { type: "map", label: text(block.label), collection: block.collection, fields: block.fields, pins,
          entries: records.filter((r) => pinned.has(r.id)).map((r) => journalEntry(context, block.collection, block.fields, r)),
          people: [...people.values()].sort((a, b) => b.entries.length - a.entries.length).slice(0, 40),
          waiting: waitingPlaces(mentions.filter((m) => ids.has(String(m.data.entry)))).size, unfound: unfound.slice(0, 50), lookups: settings.placeLookups };
      }
      case "book": {
        const counts = new Map<string, number>();
        for (const r of (await allRecords(context.records, block.collection, context.today)).filter(shown(block.fields))) {
          const year = dayOf(context, block.collection, r).slice(0, 4);
          if (/^\d{4}$/.test(year)) counts.set(year, (counts.get(year) ?? 0) + 1);
        }
        return { type: "book", label: text(block.label), collection: block.collection, fields: block.fields,
          years: [...counts].sort((a, b) => b[0].localeCompare(a[0])).map(([year, entries]) => ({ year, entries })) };
      }
      case "onthisday": {
        // Each day is asked for by date, so an anniversary is found however many entries came after it.
        const [oldest] = await context.records.list(block.collection, { to: addDays(context.today, -1), oldestFirst: true, limit: 1 });
        const first = oldest ? Number(dayOf(context, block.collection, oldest).slice(0, 4)) : Infinity;
        const thisYear = Number(context.today.slice(0, 4));
        const days = [monthsBefore(context.today, 1), monthsBefore(context.today, 6)];
        for (let year = thisYear - 1; year >= Math.max(first, thisYear - 120); year--) days.push(`${String(year).padStart(4, "0")}-${monthDay(context.today)}`);
        const records = (await Promise.all(days.filter((day) => day !== undefined).map((day) => context.records.list(block.collection, { from: day, to: day })))).flat()
          .filter(shown(block.fields)).filter((r) => lookBack(context.today, dayOf(context, block.collection, r)) !== undefined);
        return { type: "onthisday", label: text(block.label), collection: block.collection, fields: block.fields, date: context.today,
          entries: records.map((r) => journalEntry(context, block.collection, block.fields, r)), empty: block.empty ? text(block.empty) : undefined };
      }
      case "prompts": return { type: "prompts", label: block.label ? text(block.label) : undefined, items: block.items.map((i) => ({ label: text(i.label), ask: text(i.ask) })) };
    }
  };
  const blocks = (await Promise.all(view.blocks.map(resolve))).filter((b): b is ResolvedBlock => Boolean(b));
  if (context.manifest.id === NUTRITION && (view.id === "today" || view.id === "goals")) {
    const target = await computed("targets");
    if (target.ok) {
      const profile = await context.records.single("profile");
      const activity = context.records.collection("profile").fields.find(f => f.name === "activity")?.optionLabels?.[String(profile?.data.activity)];
      const logged = async (collection: string, exclude = false) => new Set((await list(collection, "30d", exclude)).map(r => r.data.date)).size;
      blocks.splice(1, 0, { type: "targetReason", activity: activity ? text(activity) : "", weight: target.outputs.weight_now,
        logged: await logged("food_entries", true), weighDays: await logged("body_stats"), adaptive: target.outputs.adaptive === 1 });
    }
  }
  if (money && (view.id === "month" || view.id === "report")) {
    const home = await unitOf("=settings.currency");
    if (home) {
      const range = view.id === "month" ? "month" : "period";
      const raw = await context.records.list("expenses", { from: rangeStart(range, context.today, context.period), to: rangeEnd(range, context.today, context.period) ?? context.today });
      const pending = raw.filter(r => needsConversion(r.data, home)).map(({ id, data }) => ({ id, data, date: String(data.date),
        merchant: String(data.merchant), currency: transactionCurrency(data), amount: Number(data.amount) }));
      if (pending.length) blocks.unshift({ type: "conversion", home, rows: pending });
    }
  }
  // Keep future-dated entries accessible for correction without counting them as history.
  const workout = context.manifest.id === WORKOUT && view.id === "sessions";
  if ((money && view.id === "month") || workout) {
    const collection = workout ? "sessions" : "expenses";
    const where = workout ? [{ field: "status", is: ["completed", "cancelled"] }] : undefined;
    const future = filtered(await context.records.list(collection, {
      from: addDays(context.today, 1), oldestFirst: true, where, limit: 50,
    }), where);
    if (future.length) blocks.push({
      type: "list", collection,
      label: text({ en: "Future entries", "zh-CN": "未来记录", ja: "今後の記録" }),
      columns: workout ? ["date", "activity", "minutes", "intensity", "status"] : ["date", "merchant", "kind", "currency", "amount"],
      edit: workout ? ["status"] : ["kind"],
      rows: future.map(({ id, data }) => ({ id, data })),
    });
  }
  const setup = context.manifest.setup;
  if (setup) {
    const initial = (await context.records.single(setup.collection))?.data;
    const empty = (v: unknown) => v === null || v === undefined || (typeof v === "string" && !v.trim());
    if (setup.fields.some((f) => empty(initial?.[f]))) {
      blocks.unshift({ type: "setup", label: text(setup.label), text: text(setup.text), collection: setup.collection, fields: setup.fields, ...(initial ? { initial } : {}) });
    }
  }
  const nutrition = context.manifest.id === NUTRITION ? await nutritionView(context, view.id, computed) : undefined;
  const period = view.periods ? context.period ?? (view.periods === "months" ? "month" : 7) : undefined;
  // Forms and lists on the page show the user's own option names.
  const fields = context.manifest.collections.flatMap((c) => c.fields.filter((f) => f.custom).map((f) => ({ collection: c.id, field: f.name, options: f.options ?? [], optionLabels: f.optionLabels ?? {}, hiddenOptions: f.hiddenOptions ?? [] })));
  return { view: view.id, today: context.today, period, periods: view.periods, blocks, fields, missing: [...new Map(missing.map((m) => [m.tool, m])).values()], ...(nutrition ? { nutrition } : {}) };
}
