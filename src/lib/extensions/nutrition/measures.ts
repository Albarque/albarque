import type { ExtensionField, ExtensionManifest, ExtensionMeasure } from "../manifest";
import type { RecordData } from "../records";
import { num, type Row } from "./model";
/** Weight, health readings and whatever else someone tracks over time, shaped the same way for charts and for an assistant. */
export const MEASURES = "measures";
export const READINGS = "measure_entries";
/** How far back readings are shown. */
export const MEASURE_DAYS = 365;
/** Problems with a measurement of the user's own that its fields can't tell by themselves. */
export function measureProblems(collection: string, data: RecordData) {
  const low = num(data.low), high = num(data.high);
  return collection === MEASURES && low !== null && high !== null && low > high ? ["The target must start below its end."] : [];
}
/** One reading: a value for each line of the chart. `at` is its day and time as a number of days. */
export type Reading = { id: string; date: string; time: string | null; at: number; values: number[] };
export type Tracker = {
  /** The measure's id in the manifest, or `own:` and the key of one the user made. */
  id: string;
  collection: string;
  /** The number fields of a reading, one for each line. */
  fields: ExtensionField[];
  measure: ExtensionMeasure | null;
  /** The record that holds its name, unit and target, for one the user made. */
  own: Row | null;
  /** The enum option for the unit its values are in, when readings carry their own. */
  unitOption: string | null;
  /** The newest first, as they were logged. */
  rows: Row[];
  /** The oldest first, all in one unit. */
  readings: Reading[];
  /** Decimals that show every value as it was logged, and at least one when some come from a smaller unit. */
  places: number;
};
const day = (date: string) => Date.parse(`${date}T00:00:00Z`) / 864e5;
const minutes = (time: unknown) => {
  const [, h, m] = /^(\d{1,2}):(\d{2})$/.exec(String(time ?? "")) ?? [];
  return h === undefined ? null : Number(h) * 60 + Number(m);
};
/** A reading's place in time. One without a time counts as the middle of its day. */
export const momentOf = (date: string, time?: unknown) => day(date) + (minutes(time) ?? 720) / 1440;
const decimals = (value: number) => Math.min(2, (String(value).split(".")[1] ?? "").length);
function readings(rows: Row[], fields: string[], factor: (row: Row) => number, places: number): Reading[] {
  const list = rows.flatMap((row) => {
    const values = fields.map((name) => num(row.data[name]));
    if (values.some((v) => v === null)) return [];
    const by = factor(row), date = String(row.data.date);
    return [{ id: row.id, date, time: minutes(row.data.time) === null ? null : String(row.data.time), at: momentOf(date, row.data.time), values: values.map((v) => (by === 1 ? v! : Math.round(v! * by * 10 ** places) / 10 ** places)) }];
  }).reverse().sort((a, b) => a.at - b.at);
  // Of several at one moment, the one logged last corrects the others.
  return [...new Map(list.map((r) => [r.at, r])).values()];
}
/** Newest first. Rows of one day come in the order they were logged, so a time decides where there is one. */
const newestFirst = (rows: Row[]) => rows.map((row, i) => ({ row, i })).sort((a, b) => momentOf(String(b.row.data.date), b.row.data.time) - momentOf(String(a.row.data.date), a.row.data.time) || a.i - b.i).map((x) => x.row);
export const WEIGHT = "weight";
/** Every measurement the manifest declares, then the user's own by name. `records` are newest first, by collection. */
export function trackers(manifest: Pick<ExtensionManifest, "collections">, records: Record<string, Row[]>, own: Row[]): Tracker[] {
  const declared = manifest.collections.flatMap((c) => (c.measures ?? []).map((measure): Tracker => {
    const fields = measure.fields.flatMap((name) => c.fields.filter((f) => f.name === name));
    const rows = newestFirst((records[c.id] ?? []).filter((r) => measure.fields.some((name) => num(r.data[name]) !== null)));
    const { unit } = measure, unitOption = unit ? String(rows[0]?.data[unit.field] ?? "") || null : null;
    const worth = (option: unknown) => unit?.values[String(option)] ?? 1;
    const factor = (row: Row) => (unit && row.data[unit.field] !== unitOption ? worth(row.data[unit.field]) / worth(unitOption) : 1);
    // Whole numbers of a small unit are fractions of a larger one.
    const places = Math.max(rows.some((r) => factor(r) < 1) ? 1 : 0, ...rows.filter((r) => factor(r) === 1).flatMap((r) => measure.fields.map((name) => decimals(num(r.data[name]) ?? 0))));
    return { id: measure.id, collection: c.id, fields, measure, own: null, unitOption, rows, readings: readings(rows, measure.fields, factor, places), places };
  }));
  const value = manifest.collections.find((c) => c.id === READINGS)?.fields.filter((f) => f.name === "value") ?? [];
  const custom = own.map((row): Tracker => {
    const rows = newestFirst((records[READINGS] ?? []).filter((r) => r.data.measure === row.data.key));
    return { id: `own:${row.data.key}`, collection: READINGS, fields: value, measure: null, own: row, unitOption: null, rows, readings: readings(rows, ["value"], () => 1, 2), places: Math.max(0, ...rows.map((r) => decimals(num(r.data.value) ?? 0))) };
  }).sort((a, b) => String(a.own!.data.name).localeCompare(String(b.own!.data.name), undefined, { numeric: true }));
  // Weight leads, wherever an edition declares the others.
  return [...declared.filter((t) => t.id === WEIGHT), ...declared.filter((t) => t.id !== WEIGHT), ...custom];
}
export type Summary = { count: number; first: Reading; latest: Reading; min: number; max: number; average: number; change: number; perWeek: number | null };
/** Days with a reading, and days from the first to the last, before their direction means anything. The same as for the plan. */
const TREND_DAYS = 4, TREND_SPAN = 13;
/** What one line of a set of readings (oldest first) says. `perWeek` is a fitted line, or null while there is too little to fit one. */
export function summarize(list: Reading[], line = 0): Summary | null {
  if (!list.length) return null;
  const values = list.map((r) => r.values[line]), round = (value: number, places = 2) => Math.round(value * 10 ** places) / 10 ** places;
  const first = list[0], latest = list[list.length - 1], mean = values.reduce((a, b) => a + b, 0) / values.length;
  const days = new Set(list.map((r) => r.date)).size, span = day(latest.date) - day(first.date);
  const at = list.reduce((a, r) => a + r.at, 0) / list.length;
  const over = list.reduce((a, r) => a + (r.at - at) ** 2, 0);
  const slope = days >= TREND_DAYS && span >= TREND_SPAN && over ? list.reduce((a, r, i) => a + (r.at - at) * (values[i] - mean), 0) / over : null;
  return { count: list.length, first, latest, min: Math.min(...values), max: Math.max(...values), average: round(mean), change: round(latest.values[line] - first.values[line]), perWeek: slope === null ? null : round(slope * 7) };
}
