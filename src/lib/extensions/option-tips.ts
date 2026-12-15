import { addDays, matchText } from "./records";
/** How far back the counts look. */
export const TIP_DAYS = 90;
/** A catch-all holding more than this share of spending is worth splitting. */
export const CATCH_ALL_SHARE = 0.25;
/** Entries in the window before shares mean anything. */
export const MIN_ENTRIES = 20;
/** Entries in the fallback option (Other) worth sorting even when it is a small share. */
export const FALLBACK_ENTRIES = 5;
/** A dismissed suggestion may come back after this many months. */
export const DISMISS_MONTHS = 6;
const CATCH_ALL_SHOPS = 4;
/** Hiding never leaves fewer options than this to choose from. */
const KEEP_VISIBLE = 3;
export type TipOption = { key: string; label: string; hidden: boolean; builtIn: boolean; addedAt?: string };
export type TipRecord = { key: string; amount: number; text: string; date: string };
export type TipShop = { match: string; text: string; count: number; total: number };
export type OptionTip =
  | { id: string; kind: "unused"; options: { key: string; label: string }[] }
  | { id: string; kind: "catchAll"; key: string; label: string; share: number; total: number; count: number; shops: TipShop[] };
/** What the user has done with suggestions: the month they last dealt with the card and what they turned down. */
export type TipsState = { month?: string; ids?: string[]; dismissed?: Record<string, string> };
export type TipInput = {
  options: TipOption[];
  /** Records of the last TIP_DAYS days. */
  records: TipRecord[];
  today: string;
  /** The date of the oldest record of all, or null if there are none. */
  oldest: string | null;
  /** The option a record without one counts as ("other"). */
  fallback?: string;
  /** Options that collect what doesn't fit elsewhere ("other", "shopping"). */
  catchAll: string[];
  /** Options with a limit set: the user cares about them, so they are never suggested for hiding. */
  limited: Set<string>;
  dismissed: Set<string>;
};
export const unusedId = (key: string) => `unused:${key}`;
export const catchAllId = (key: string) => `catchAll:${key}`;
const money = (v: number) => Math.round(v * 100) / 100;
/** Shops in a list of records, by their matched name, most visits first. */
export function shopsOf(records: TipRecord[]) {
  const shops = new Map<string, { names: Map<string, number>; count: number; total: number }>();
  for (const r of records) {
    const match = matchText(r.text);
    if (!match) continue;
    const shop = shops.get(match) ?? { names: new Map<string, number>(), count: 0, total: 0 };
    const name = r.text.trim().replace(/\s+/g, " ");
    shop.names.set(name, (shop.names.get(name) ?? 0) + 1);
    shop.count++;
    shop.total += r.amount;
    shops.set(match, shop);
  }
  return [...shops].map(([match, s]): TipShop => ({
    match, text: [...s.names].sort((a, b) => b[1] - a[1])[0][0], count: s.count, total: money(s.total),
  })).sort((a, b) => b.count - a.count || b.total - a.total || a.text.localeCompare(b.text));
}
export function findTips(input: TipInput): OptionTip[] {
  const { options, today, fallback, dismissed } = input;
  const since = addDays(today, -(TIP_DAYS - 1));
  const records = input.records.filter((r) => r.date >= since && r.date <= today).map((r) => ({ ...r, key: r.key || fallback || "" }));
  const label = (key: string) => options.find((o) => o.key === key)?.label ?? key;
  const tips: OptionTip[] = [];

  // 1. Options nobody used in 90 days, once there are 90 days of records to tell.
  if (input.oldest && input.oldest <= addDays(today, -TIP_DAYS)) {
    const used = new Set(records.map((r) => r.key));
    const visible = options.filter((o) => !o.hidden);
    const unused = visible.filter((o) => o.key !== fallback && !used.has(o.key) && !input.limited.has(o.key)
      && !(o.addedAt && o.addedAt.slice(0, 10) > addDays(today, -TIP_DAYS)) && !dismissed.has(unusedId(o.key)));
    const room = Math.max(0, visible.length - KEEP_VISIBLE);
    const offered = unused.slice(0, room);
    if (offered.length) tips.push({ id: "unused", kind: "unused", options: offered.map((o) => ({ key: o.key, label: o.label })) });
  }

  // 2. A catch-all holding too much of the spending, or a fallback (Other) that keeps filling up,
  // sorted entry by entry by what was bought: Amazon sells everything, so a shop says little.
  const spend = records.filter((r) => r.amount > 0);
  const total = spend.reduce((a, r) => a + r.amount, 0);
  for (const key of input.catchAll) {
    if (dismissed.has(catchAllId(key)) || options.find((o) => o.key === key)?.hidden) continue;
    const inside = spend.filter((r) => r.key === key);
    const sum = inside.reduce((a, r) => a + r.amount, 0);
    const big = spend.length >= MIN_ENTRIES && total > 0 && sum / total > CATCH_ALL_SHARE;
    if (!big && !(key === fallback && inside.length >= FALLBACK_ENTRIES)) continue;
    tips.push({ id: catchAllId(key), kind: "catchAll", key, label: label(key), share: total > 0 ? Math.round((sum / total) * 100) / 100 : 0, total: money(sum), count: inside.length, shops: shopsOf(inside).slice(0, CATCH_ALL_SHOPS) });
  }
  return tips;
}
const monthOf = (date: string) => date.slice(0, 7);
function monthsBetween(a: string, b: string) {
  const [ya, ma] = a.split("-").map(Number), [yb, mb] = b.split("-").map(Number);
  return (yb - ya) * 12 + (mb - ma);
}
/** Dismissals still in force on `today`. */
export function activeDismissals(state: TipsState | undefined, today: string) {
  return new Set(Object.entries(state?.dismissed ?? {}).filter(([, month]) => monthsBetween(month, monthOf(today)) < DISMISS_MONTHS).map(([id]) => id));
}
/**
 * The suggestions to show this month. Once the user has dealt with the card in a month (acted on a
 * suggestion or chose "Not now"), only the ones offered then and not yet handled stay, so the card
 * never grows again before the next month.
 */
export function tipsToShow(tips: OptionTip[], state: TipsState | undefined, today: string) {
  if (state?.month !== monthOf(today)) return tips;
  const offered = new Set(state.ids ?? []);
  return tips.flatMap((tip): OptionTip[] => {
    if (tip.kind !== "unused") return offered.has(tip.id) ? [tip] : [];
    const options = tip.options.filter((o) => offered.has(unusedId(o.key)));
    return options.length ? [{ ...tip, options }] : [];
  });
}
