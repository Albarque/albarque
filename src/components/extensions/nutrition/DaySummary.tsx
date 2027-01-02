"use client";
import type { ReactNode } from "react";
import { ArrowUp, Check } from "lucide-react";
import { isEstimate, num, sumFoods, type NutritionData } from "@/lib/extensions/nutrition/model";
import { dayRanges, fullAt, standing, TRACKED, type DayRange, type Tracked } from "@/lib/extensions/nutrition/ranges";
import { formats, metricLabel, rangeText, standingText, type Screen } from "./fields";
import styles from "./nutrition.module.css";
type Today = Extract<NutritionData, { view: "today" }>;
const INNER = 40, OUTER = 48;
const around = (radius: number) => 2 * Math.PI * radius;
/** An amount as part of a circle, with the range to aim for marked outside it. Decoration: the words beside it say the same. */
function Ring({ range, value, children }: { range: DayRange; value: number | null; children: ReactNode }) {
  const full = fullAt(range), part = value === null ? 0 : Math.min(1, value / full);
  const from = range.low !== null && range.high !== null ? range.low / full : null;
  return (
    <span className={styles.ring} data-state={value === null ? "unknown" : standing(range, value)}>
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle className={styles.ringTrack} cx="50" cy="50" r={INNER} />
        {part > 0 ? <circle className={styles.ringFill} cx="50" cy="50" r={INNER} strokeDasharray={`${part * around(INNER)} ${around(INNER)}`} /> : null}
        {from !== null ? <circle className={styles.ringAim} cx="50" cy="50" r={OUTER} strokeDasharray={`${(1 - from) * around(OUTER)} ${around(OUTER)}`} strokeDashoffset={-from * around(OUTER)} /> : null}
      </svg>
      <span className={styles.ringText}>{children}</span>
    </span>
  );
}
function State({ screen, range, value, live }: { screen: Screen; range: DayRange; value: number; live: boolean }) {
  const state = standing(range, value);
  return <span className={styles.state} data-state={state}>{state === "in" ? <Check size={13} aria-hidden="true" /> : state === "over" ? <ArrowUp size={13} aria-hidden="true" /> : null}{standingText(screen, range, value, live)}</span>;
}
/** How the day stands, in plain words. Going over is stated like anything else, without alarm. */
function daySentence(screen: Screen, data: Today, eaten: number) {
  const { copy, locale } = screen;
  const f = formats(locale);
  const t = data.targets;
  const near = (kcal: number) => f.number(Math.round(kcal / 10) * 10);
  if (!t) return null;
  // The range is right above.
  if (!data.entries.length || (eaten >= t.kcal_low && eaten <= t.kcal_high)) return null;
  if (eaten < t.kcal_low) return data.date === data.today ? copy(`Room for about ${near(t.kcal_low - eaten)} to ${near(t.kcal_high - eaten)} more.`, `还可以吃约 ${near(t.kcal_low - eaten)} 至 ${near(t.kcal_high - eaten)} 千卡。`, `あと約 ${near(t.kcal_low - eaten)}〜${near(t.kcal_high - eaten)} kcal 食べられます。`)
    : copy(`About ${near(t.kcal_low - eaten)} below your range. Something may be missing here.`, `比你的范围低约 ${near(t.kcal_low - eaten)} 千卡，可能有漏记。`, `目安の範囲より約 ${near(t.kcal_low - eaten)} kcal 少なめです。記録漏れがあるかもしれません。`);
  return copy(`About ${near(eaten - t.kcal_high)} above your range. One day makes little difference.`, `比你的范围高约 ${near(eaten - t.kcal_high)} 千卡。一天的影响很小。`, `目安の範囲より約 ${near(eaten - t.kcal_high)} kcal 多めです。1日だけなら影響はわずかです。`);
}
/** Everything the day adds up to, each against its range. */
export function DaySummary({ screen, data }: { screen: Screen; data: Today }) {
  const { copy, locale } = screen;
  const f = formats(locale);
  const { sums, unknown } = sumFoods(data.entries);
  const { own, of } = dayRanges(data.targets, data.waterGoal);
  const eaten = Math.round(sums.kcal), live = data.date === data.today;
  const rough = data.entries.some((r) => isEstimate(r.data));
  const sentence = daySentence(screen, data, eaten);
  const water = data.water.reduce((a, r) => a + (num(r.data.ml) ?? 0), 0);
  // Nothing eaten so far says how much, which is not the same as none.
  const amount = (name: Tracked) => (name === "water" ? water : unknown[name] && !sums[name] ? null : sums[name]);
  const rest = TRACKED.filter((name) => name !== "kcal");
  const gaps = rest.filter((name) => name !== "water" && unknown[name]);
  return (
    <section className={`${styles.card} ${styles.day}`} aria-label={copy("The day so far", "当天概况", "この日のまとめ")} data-tour="nutrition-day">
      <div className={styles.total}>
        <Ring range={of.kcal} value={eaten}><strong>{f.number(eaten)}</strong><span>kcal</span></Ring>
        <div>
          <p className={styles.label}>{metricLabel(screen, "kcal")}{rough ? <span className={styles.sub}> {copy("including estimates", "含估算", "推定を含む")}</span> : null}</p>
          {sentence ? <p className={styles.sentence}>{sentence}</p> : <State screen={screen} range={of.kcal} value={eaten} live={live} />}
          <p className={styles.sub}><i className={styles.aimKey} aria-hidden="true" />{own ? copy("Your range", "你的范围", "あなたの目安") : copy("General range", "一般参考范围", "一般的な目安")} {rangeText(screen, of.kcal)}</p>
        </div>
      </div>
      <dl className={styles.nutrients}>
        {rest.map((name) => { const value = amount(name); return (
          <div key={name}>
            <dt>{metricLabel(screen, name)}</dt>
            <dd>
              <Ring range={of[name]} value={value}>{value === null ? <strong data-word="">{copy("Unknown", "未知", "不明")}</strong> : <><strong>{f.number(value, value < 10 ? 1 : 0)}</strong><span>{name === "water" ? "ml" : "g"}</span></>}</Ring>
              {value === null ? null : <State screen={screen} range={of[name]} value={value} live={live} />}
              <span className={styles.sub}>{rangeText(screen, of[name])}</span>
            </dd>
          </div>
        ); })}
      </dl>
      {gaps.length ? <p className={styles.hint}>{gaps.length === rest.length - 1 ? copy("Some foods have only calories, so the other totals are really higher.", "部分食物只有热量，其他各项的实际总量会更高。", "カロリーだけの食品があるため、ほかの合計は実際にはもっと多くなります。") : copy(`Some foods have no value for ${gaps.map((name) => metricLabel(screen, name)).join(", ").toLowerCase()}, so the real totals are higher.`, `部分食物没有${gaps.map((name) => metricLabel(screen, name)).join("、")}的数值，实际总量会更高。`, `${gaps.map((name) => metricLabel(screen, name)).join("、")}の値がない食品があるため、実際の合計はもっと多くなります。`)}</p> : null}
      {own ? null : <p className={styles.hint}>{copy("These are general ranges for an adult who eats about 2,000 kcal a day. ", "这些是每天约吃 2,000 千卡的成年人的一般参考范围。", "1日に約2,000 kcalを食べる成人の一般的な目安です。")}<button type="button" className={styles.link} onClick={() => screen.selectView("goals")}>{copy("Work out my daily range", "计算我的每日范围", "1日の目安を計算する")}</button></p>}
    </section>
  );
}
