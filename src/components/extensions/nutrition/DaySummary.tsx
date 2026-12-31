"use client";
import type { ReactNode } from "react";
import { isEstimate, sumFoods, type Nutrient, type NutritionData } from "@/lib/extensions/nutrition/model";
import { formats, labelOf, type Screen } from "./fields";
import styles from "./nutrition.module.css";
type Today = Extract<NutritionData, { view: "today" }>;
/** A value on a line, with the part to aim for marked; a minimum has no `high`. Decoration: the numbers say the same. */
function RangeBar({ value, low, high }: { value: number; low: number; high?: number }) {
  const end = Math.max((high ?? low) * 1.2, value, 1);
  const at = (n: number) => `${Math.min(100, (n / end) * 100)}%`;
  return (
    <span className={styles.bar} aria-hidden="true">
      <span className={styles.band} style={{ insetInlineStart: at(low), inlineSize: at((high ?? end) - low) }} />
      <span className={styles.fill} style={{ inlineSize: at(value) }} />
    </span>
  );
}
/** How the day stands, in plain words. Going over is stated like anything else, without alarm. */
function dayStatus(screen: Screen, data: Today) {
  const { copy, locale } = screen;
  const f = formats(locale);
  const t = data.targets;
  const eaten = Math.round(sumFoods(data.entries).sums.kcal);
  const near = (kcal: number) => f.number(Math.round(kcal / 10) * 10);
  const sentence = !t ? null : !data.entries.length ? copy(`Your range is ${f.range(t.kcal_low, t.kcal_high)} kcal.`, `你的范围是 ${f.range(t.kcal_low, t.kcal_high)} 千卡。`, `目安の範囲は ${f.range(t.kcal_low, t.kcal_high)} kcal です。`)
    : eaten < t.kcal_low ? (data.date === data.today ? copy(`Room for about ${near(t.kcal_low - eaten)} to ${near(t.kcal_high - eaten)} more.`, `还可以吃约 ${near(t.kcal_low - eaten)} 至 ${near(t.kcal_high - eaten)} 千卡。`, `あと約 ${near(t.kcal_low - eaten)}〜${near(t.kcal_high - eaten)} kcal 食べられます。`)
      : copy(`About ${near(t.kcal_low - eaten)} below your range. Something may be missing here.`, `比你的范围低约 ${near(t.kcal_low - eaten)} 千卡，可能有漏记。`, `目安の範囲より約 ${near(t.kcal_low - eaten)} kcal 少なめです。記録漏れがあるかもしれません。`))
    : eaten <= t.kcal_high ? copy("Inside your range.", "在你的范围内。", "目安の範囲内です。")
    : copy(`About ${near(eaten - t.kcal_high)} above your range. One day makes little difference.`, `比你的范围高约 ${near(eaten - t.kcal_high)} 千卡。一天的影响很小。`, `目安の範囲より約 ${near(eaten - t.kcal_high)} kcal 多めです。1日だけなら影響はわずかです。`);
  return { eaten, sentence };
}
/** The day in one line, above the food search where the full summary is further down the page. */
export function DayLine({ screen, data }: { screen: Screen; data: Today }) {
  const { eaten, sentence } = dayStatus(screen, data);
  return <p className={styles.dayLine}><strong>{formats(screen.locale).kcal(eaten)}</strong>{sentence ? ` · ${sentence}` : null}</p>;
}
export function DaySummary({ screen, data, children }: { screen: Screen; data: Today; children?: ReactNode }) {
  const { copy, locale } = screen;
  const f = formats(locale);
  const { sums, unknown } = sumFoods(data.entries);
  const t = data.targets;
  const rough = data.entries.some((r) => isEstimate(r.data));
  const { eaten, sentence } = dayStatus(screen, data);
  const rows: { name: Nutrient; aim: string | null; low: number; high?: number }[] = [
    { name: "protein_g", aim: t && copy(`${f.grams(t.protein_g)} or more`, `至少 ${f.grams(t.protein_g)}`, `${f.grams(t.protein_g)}以上`), low: t?.protein_g ?? 0 },
    { name: "carbs_g", aim: t && `${f.range(t.carbs_low, t.carbs_high)} g`, low: t?.carbs_low ?? 0, high: t?.carbs_high ?? 0 },
    { name: "fat_g", aim: t && `${f.range(t.fat_low, t.fat_high)} g`, low: t?.fat_low ?? 0, high: t?.fat_high ?? 0 },
    { name: "fibre_g", aim: t && copy(`${f.grams(t.fibre_g)} or more`, `至少 ${f.grams(t.fibre_g)}`, `${f.grams(t.fibre_g)}以上`), low: t?.fibre_g ?? 0 },
    { name: "salt_g", aim: t && copy(`up to ${f.grams(t.salt_max_g)}`, `不超过 ${f.grams(t.salt_max_g)}`, `${f.grams(t.salt_max_g)}まで`), low: 0, high: t?.salt_max_g ?? 0 },
  ];
  // Nothing eaten so far says how much, which is not the same as none.
  const missing = (name: Nutrient) => Boolean(unknown[name]) && !sums[name];
  const gaps = rows.filter((r) => unknown[r.name]).map((r) => labelOf(screen, "food_entries", r.name));
  return (
    <section className={styles.card} aria-label={copy("The day so far", "当天概况", "この日のまとめ")} data-tour="nutrition-day">
      <div className={styles.total}>
        <p><strong>{f.number(eaten)}</strong> kcal{rough ? <span className={styles.sub}> {copy("including estimates", "含估算", "推定を含む")}</span> : null}</p>
        {sentence ? <p className={styles.sentence}>{sentence}</p> : null}
        {t ? <RangeBar value={eaten} low={t.kcal_low} high={t.kcal_high} /> : null}
      </div>
      <dl className={styles.nutrients}>
        {rows.map((r) => <div key={r.name}>
          <dt>{labelOf(screen, "food_entries", r.name)}</dt>
          <dd><strong>{missing(r.name) ? copy("Unknown", "未知", "不明") : f.grams(sums[r.name])}</strong>{r.aim ? <span className={styles.sub}> / {r.aim}</span> : null}</dd>
          {t && !missing(r.name) ? <RangeBar value={sums[r.name]} low={r.low} high={r.high} /> : null}
        </div>)}
      </dl>
      {gaps.length ? <p className={styles.hint}>{gaps.length === rows.length ? copy("Some foods have only calories, so the other totals are really higher.", "部分食物只有热量，其他各项的实际总量会更高。", "カロリーだけの食品があるため、ほかの合計は実際にはもっと多くなります。") : copy(`Some foods have no value for ${gaps.join(", ").toLowerCase()}, so the real totals are higher.`, `部分食物没有${gaps.join("、")}的数值，实际总量会更高。`, `${gaps.join("、")}の値がない食品があるため、実際の合計はもっと多くなります。`)}</p> : null}
      {children}
    </section>
  );
}
