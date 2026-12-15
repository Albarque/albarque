import type { SupabaseClient } from "@supabase/supabase-js";
import type { ExtensionField } from "@/lib/extensions/manifest";
import { addDays } from "@/lib/extensions/records";
export const TREND_WEEKS = 12;
/** Fewer days than this in a group and the observation is not shown. */
export const MIN_DAYS = 4;
export type TrendDay = { date: string; mood: number | null; energy: number | null };
export type TrendWeek = { start: string; mood: number | null; energy: number | null; days: number };
export type TrendInsight =
  | { kind: "busy"; busyMood: number; quietMood: number; busyAt: number; busyDays: number; quietDays: number }
  | { kind: "weekday"; best: number; worst: number; bestMood: number; worstMood: number }
  | { kind: "energy"; highMood: number; lowMood: number };
export type Trends = {
  from: string; to: string; weeks: TrendWeek[]; weekdays: { day: number; mood: number | null; days: number }[];
  insights: TrendInsight[]; written: { thisMonth: number; daysSoFar: number }; moodScale: { key: string; score: number }[];
};
/** A mood option's score: the first option is the best (5), the last the worst (1), spread evenly. */
export function moodScores(field: ExtensionField | undefined) {
  const options = field?.options ?? [];
  const top = Math.max(1, options.length - 1);
  return new Map(options.map((o, i) => [o, Math.round((5 - (4 * i) / top) * 100) / 100]));
}
const average = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);
const round = (value: number | null) => (value === null ? null : Math.round(value * 100) / 100);
/** Monday-based weekday of a date: 0 = Monday … 6 = Sunday. */
export const weekdayOf = (date: string) => (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
const mondayOf = (date: string) => addDays(date, -weekdayOf(date));
/**
 * Everything the trends view shows, from one value per day (the day's mood and
 * energy) and, optionally, how many timed calendar events each day had.
 */
export function computeTrends(days: TrendDay[], today: string, busy?: Map<string, number>, moodScale: { key: string; score: number }[] = []): Trends {
  const firstWeek = addDays(mondayOf(today), -7 * (TREND_WEEKS - 1));
  const inRange = days.filter((d) => d.date >= firstWeek && d.date <= today);
  const weeks: TrendWeek[] = Array.from({ length: TREND_WEEKS }, (_, i) => {
    const start = addDays(firstWeek, 7 * i), end = addDays(start, 6);
    const week = inRange.filter((d) => d.date >= start && d.date <= end);
    return {
      start,
      mood: round(average(week.flatMap((d) => (d.mood === null ? [] : [d.mood])))),
      energy: round(average(week.flatMap((d) => (d.energy === null ? [] : [d.energy])))),
      days: week.length,
    };
  });
  const rated = inRange.filter((d): d is TrendDay & { mood: number } => d.mood !== null);
  const weekdays = Array.from({ length: 7 }, (_, day) => {
    const group = rated.filter((d) => weekdayOf(d.date) === day);
    return { day, mood: round(average(group.map((d) => d.mood))), days: group.length };
  });

  const insights: TrendInsight[] = [];
  if (busy) {
    // "Busy" is a day with four or more timed events; "quiet" one with at most one.
    const busyDays = rated.filter((d) => (busy.get(d.date) ?? 0) >= 4), quietDays = rated.filter((d) => (busy.get(d.date) ?? 0) <= 1);
    const busyMood = average(busyDays.map((d) => d.mood)), quietMood = average(quietDays.map((d) => d.mood));
    if (busyDays.length >= MIN_DAYS && quietDays.length >= MIN_DAYS && busyMood !== null && quietMood !== null && Math.abs(busyMood - quietMood) >= 0.5) {
      insights.push({ kind: "busy", busyMood: round(busyMood)!, quietMood: round(quietMood)!, busyAt: 4, busyDays: busyDays.length, quietDays: quietDays.length });
    }
  }
  const counted = weekdays.filter((w) => w.days >= MIN_DAYS && w.mood !== null) as { day: number; mood: number; days: number }[];
  if (counted.length >= 3) {
    const sorted = [...counted].sort((a, b) => b.mood - a.mood);
    const best = sorted[0], worst = sorted[sorted.length - 1];
    if (best.mood - worst.mood >= 0.7) insights.push({ kind: "weekday", best: best.day, worst: worst.day, bestMood: best.mood, worstMood: worst.mood });
  }
  const high = rated.filter((d) => d.energy !== null && d.energy >= 4), low = rated.filter((d) => d.energy !== null && d.energy <= 2);
  const highMood = average(high.map((d) => d.mood)), lowMood = average(low.map((d) => d.mood));
  if (high.length >= MIN_DAYS && low.length >= MIN_DAYS && highMood !== null && lowMood !== null && highMood - lowMood >= 0.7) {
    insights.push({ kind: "energy", highMood: round(highMood)!, lowMood: round(lowMood)! });
  }

  const month = today.slice(0, 7);
  return {
    from: firstWeek, to: today, weeks, weekdays, insights, moodScale,
    // A quiet count, never a streak to break: days written out of the days of this month so far.
    written: { thisMonth: new Set(days.filter((d) => d.date.startsWith(month) && d.date <= today).map((d) => d.date)).size, daysSoFar: Number(today.slice(8, 10)) },
  };
}
/**
 * Timed calendar events per local day, from Albarque's own calendar (events from
 * connected calendars are kept there too). All-day items don't make a day busy.
 */
export async function busyDays(db: SupabaseClient, userId: string, from: string, to: string, timeZone: string) {
  const { data, error } = await db.from("workspace_calendar_items").select("starts_at,all_day")
    .eq("user_id", userId).gte("starts_at", `${addDays(from, -1)}T00:00:00Z`).lt("starts_at", `${addDays(to, 2)}T00:00:00Z`).limit(5000);
  if (error) return undefined;
  const day = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  const counts = new Map<string, number>();
  for (const row of (data ?? []) as { starts_at: string; all_day: boolean | null }[]) {
    if (row.all_day) continue;
    const date = day.format(new Date(row.starts_at));
    if (date >= from && date <= to) counts.set(date, (counts.get(date) ?? 0) + 1);
  }
  return counts;
}
