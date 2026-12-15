import type { ViewBlock } from "@/lib/extensions/manifest";
import { addDays, matchesWhere, type RecordData } from "@/lib/extensions/records";
import { activeDismissals, findTips, tipsToShow, TIP_DAYS, type OptionTip, type TipOption } from "@/lib/extensions/option-tips";
import type { ExtensionContext } from "./runtime";
import { RECORD_READ_LIMIT } from "./store";
export type TipsBlock = Extract<ViewBlock, { type: "optionTips" }>;
export type ResolvedTips = { type: "optionTips"; label: string; unit?: string; tips: OptionTip[]; choices: { key: string; label: string }[] };
type Text = (value: { en: string } & Record<string, string | undefined>) => string;
/** Filters the store can apply in the query; the rest are checked here. */
const pushable = (where: TipsBlock["where"]) => where?.filter((f) => f.set === true || (f.set === undefined && (f.is || f.not?.length)));
async function options(context: ExtensionContext, block: TipsBlock, label: (key: string) => string): Promise<TipOption[]> {
  const field = context.records.collection(block.collection).fields.find((f) => f.name === block.field)!;
  const base = context.records.base.collections.find((c) => c.id === block.collection)!.fields.find((f) => f.name === block.field)!;
  const stored = new Map((await context.records.list(field.custom!.collection, { limit: 200 })).map((r) => [String(r.data.key), r]));
  const hidden = new Set(field.hiddenOptions ?? []);
  return (field.options ?? []).map((key) => {
    const builtIn = Boolean(base.options?.includes(key));
    return { key, label: label(key), hidden: hidden.has(key), builtIn, ...(!builtIn && stored.get(key) ? { addedAt: stored.get(key)!.createdAt } : {}) };
  });
}
/** Every suggestion that applies now, before the monthly limit. */
export async function currentTips(context: ExtensionContext, block: TipsBlock, label: (key: string) => string) {
  const field = context.records.collection(block.collection).fields.find((f) => f.name === block.field)!;
  const where = pushable(block.where);
  const keep = (data: RecordData) => !block.where?.length || matchesWhere(data, block.where);
  const read = await context.records.list(block.collection, { from: addDays(context.today, -(TIP_DAYS - 1)), to: context.today, where });
  const recent = read.filter((r) => keep(r.data));
  // A read that hit the cap may have missed older entries of the window, so nothing can be called
  // unused then (an unknown oldest date turns those suggestions off).
  const complete = read.length < RECORD_READ_LIMIT;
  const oldest = complete ? (await context.records.list(block.collection, { oldestFirst: true, limit: 1, where })).find((r) => keep(r.data)) : undefined;
  const dateField = context.records.collection(block.collection).dateField!;
  const limited = new Set<string>();
  if (block.limits) {
    for (const r of await context.records.list(block.limits.collection, { limit: 200 })) {
      const key = r.data[block.limits.key], v = r.data[block.limits.field];
      if (typeof key === "string" && typeof v === "number" && v > 0) limited.add(key);
    }
  }
  const opts = await options(context, block, label);
  const tips = findTips({
    options: opts,
    records: recent.map((r) => ({
      key: typeof r.data[block.field] === "string" ? String(r.data[block.field]) : "",
      amount: typeof r.data[block.amount] === "number" ? Number(r.data[block.amount]) : 0,
      text: typeof r.data[block.text] === "string" ? String(r.data[block.text]) : "",
      date: String(r.data[dateField] ?? "").slice(0, 10),
    })),
    today: context.today,
    oldest: oldest ? String(oldest.data[dateField] ?? "").slice(0, 10) || null : null,
    fallback: field.custom?.fallback,
    catchAll: block.catchAll ?? [],
    limited,
    dismissed: activeDismissals(context.install.settings.tips, context.today),
  });
  return { tips, options: opts };
}
export async function resolveTips(context: ExtensionContext, block: TipsBlock, text: Text, unit: string | undefined): Promise<ResolvedTips | null> {
  const field = context.records.collection(block.collection).fields.find((f) => f.name === block.field)!;
  const label = (key: string) => (field.optionLabels?.[key] ? text(field.optionLabels[key]) : key);
  const { tips, options: opts } = await currentTips(context, block, label);
  const shown = tipsToShow(tips, context.install.settings.tips, context.today);
  if (!shown.length) return null;
  return { type: "optionTips", label: text(block.label), ...(unit ? { unit } : {}), tips: shown, choices: opts.filter((o) => !o.hidden).map((o) => ({ key: o.key, label: o.label })) };
}
