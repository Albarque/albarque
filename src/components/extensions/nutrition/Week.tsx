"use client";
import { useRef, useState, type KeyboardEvent } from "react";
import { isWhole, reviewDays, type NextStep, type Review, type Tally } from "@/lib/extensions/nutrition/review";
import { PARTIAL_DAY_KCAL, type DayTotals, type NutritionData } from "@/lib/extensions/nutrition/model";
import { formats, labelOf, type Screen } from "./fields";
import styles from "./nutrition.module.css";
type WeekData = Extract<NutritionData, { view: "week" }>;
function Days({ days, screen }: { days: string[]; screen: Screen }) {
  const f = formats(screen.locale);
  return <span className={styles.small}>{days.map((day) => <button key={day} type="button" onClick={() => screen.openDay(day)}>{f.day(day)}</button>)}</span>;
}
/** One thing to do next, in terms of foods this person already eats. */
function Next({ step, screen }: { step: NextStep; screen: Screen }) {
  const { copy, locale } = screen;
  const f = formats(locale);
  // Chinese and Japanese sentences follow each other without a space.
  const gap = copy(" ", "", "");
  const names = (foods: { name: string; amount: number }[], unit: "g" | "kcal") => foods.map((x) => `${x.name} (${unit === "g" ? f.grams(x.amount) : f.kcal(x.amount)})`).join(copy(", ", "、", "、"));
  switch (step.kind) {
    case "log": return <>
      <h3>{copy("Log a few whole days first", "先完整记录几天", "まずは数日分をしっかり記録")}</h3>
      <p>{copy("Three days with all their meals are enough to say something useful. You can still fill in a day you remember:", "有三天完整的饮食记录，就能给出有用的结论。记得的日子仍可以补上：", "3日分の食事がそろうと、役立つことがわかり始めます。覚えている日は今からでも追加できます。")}</p>
      <Days days={step.days} screen={screen} />
    </>;
    case "pace": return <>
      <h3>{copy("Eat up to your range", "吃到你的范围", "範囲いっぱいまで食べる")}</h3>
      <p>{copy("Your weight is going down faster than planned. Eating nearer the top of your range is fine, and helps you keep it up.", "你的体重下降得比计划快。可以吃到范围的上限附近，这样也更容易坚持。", "体重が計画より速く減っています。範囲の上のほうまで食べて大丈夫です。そのほうが続けやすくなります。")}</p>
    </>;
    case "below": return <>
      <h3>{copy(`Eat about ${f.number(step.by)} kcal more on a usual day`, `平时每天多吃约 ${f.number(step.by)} 千卡`, `普段の日にあと約 ${f.number(step.by)} kcal 食べる`)}</h3>
      <p>{copy("Your average is under your range.", "你的平均值低于范围。", "平均が範囲を下回っています。")}{step.foods.length ? `${gap}${copy(`A portion of one of these would cover much of it: ${names(step.foods, "kcal")}.`, `下面任意一份就能补上大部分：${names(step.foods, "kcal")}。`, `次のどれか1つで大部分を補えます：${names(step.foods, "kcal")}。`)}` : ""}</p>
    </>;
    case "protein": return <>
      <h3>{copy(`Add about ${f.grams(step.gap)} of protein a day`, `每天多吃约 ${f.grams(step.gap)} 蛋白质`, `たんぱく質を1日あと約 ${f.grams(step.gap)}`)}</h3>
      <p>{copy(`Protein was under your minimum on ${step.missed} of ${step.known} days.`, `${step.known} 天里有 ${step.missed} 天蛋白质低于最低量。`, `${step.known}日のうち${step.missed}日、たんぱく質が目安を下回りました。`)}{step.foods.length ? `${gap}${copy(`From what you already eat, these give the most each time: ${names(step.foods, "g")}.`, `在你常吃的食物中，每次含量最高的是：${names(step.foods, "g")}。`, `いつもの食品の中で多く含むのは：${names(step.foods, "g")}。`)}` : ""}</p>
    </>;
    case "fibre": return <>
      <h3>{copy(`Add about ${f.grams(step.gap)} of fibre a day`, `每天多吃约 ${f.grams(step.gap)} 膳食纤维`, `食物繊維を1日あと約 ${f.grams(step.gap)}`)}</h3>
      <p>{copy(`Fibre was under your minimum on ${step.missed} of ${step.known} days.`, `${step.known} 天里有 ${step.missed} 天膳食纤维低于最低量。`, `${step.known}日のうち${step.missed}日、食物繊維が目安を下回りました。`)}{step.foods.length ? `${gap}${copy(`From what you already eat, these give the most each time: ${names(step.foods, "g")}.`, `在你常吃的食物中，每次含量最高的是：${names(step.foods, "g")}。`, `いつもの食品の中で多く含むのは：${names(step.foods, "g")}。`)}` : copy(" Beans, wholegrains, fruit and vegetables have the most.", "豆类、全谷物、水果和蔬菜含量较高。", "豆類、全粒穀物、果物、野菜に多く含まれます。")}</p>
    </>;
    case "above": return <>
      <h3>{copy(`Take off about ${f.number(step.by)} kcal on a usual day`, `平时每天减少约 ${f.number(step.by)} 千卡`, `普段の日に約 ${f.number(step.by)} kcal 減らす`)}</h3>
      <p>{copy("Your average is a little above your range.", "你的平均值略高于范围。", "平均が範囲を少し上回っています。")}{step.foods.length ? `${gap}${copy(`These added the most: ${names(step.foods, "kcal")}. A smaller portion of one is enough.`, `贡献最多的是：${names(step.foods, "kcal")}。其中一种少吃一点就够了。`, `多かったのは：${names(step.foods, "kcal")}。どれか1つを少し減らすだけで十分です。`)}` : ""}</p>
    </>;
    case "salt": return <>
      <h3>{copy("Swap one salty food", "替换一种较咸的食物", "塩分の多い食品を1つ替える")}</h3>
      <p>{copy(`Salt was over 5 g on ${step.missed} of ${step.known} days.`, `${step.known} 天里有 ${step.missed} 天盐超过 5 克。`, `${step.known}日のうち${step.missed}日、食塩が5gを超えました。`)}{step.foods.length ? `${gap}${copy(`The saltiest things you eat: ${names(step.foods, "g")}.`, `你吃的食物中最咸的是：${names(step.foods, "g")}。`, `塩分が多いのは：${names(step.foods, "g")}。`)}` : ""}</p>
    </>;
    case "steady": return <>
      <h3>{copy("Nothing needs changing", "不需要调整", "変える必要はありません")}</h3>
      <p>{copy("Your usual days fit your range and your minimums. Keep eating like this.", "你平时的饮食符合范围和最低量，照这样继续即可。", "普段の食事は範囲と目安に合っています。このまま続けてください。")}</p>
    </>;
    case "none": return <>
      <h3>{copy("Compare it with a range of your own", "与你自己的范围对比", "自分の目安と比べる")}</h3>
      <p>{copy("With your height, weight and goal, this page can also say whether anything is worth changing.", "填写身高、体重和目标后，这里还能告诉你有没有需要调整的地方。", "身長・体重・目標を入力すると、変えたほうがよい点があるかもわかります。")}</p>
      <button type="button" className="om-button om-button-secondary" onClick={() => screen.selectView("goals")}>{copy("Work out my daily range", "计算我的每日范围", "1日の目安を計算する")}</button>
    </>;
  }
}
/** Calories by day. Days that aren't whole look different, and every day opens. */
function DayChart({ days, targets, screen }: { days: DayTotals[]; targets: Record<string, number> | null; screen: Screen }) {
  const { copy, locale } = screen;
  const f = formats(locale);
  const [shown, setShown] = useState<number | null>(null);
  const [focus, setFocus] = useState(days.length - 1);
  const list = useRef<HTMLOListElement>(null);
  const top = Math.max(...days.map((d) => d.sums.kcal), targets?.kcal_high ?? 0, 1000) * 1.05;
  const at = (kcal: number) => `${(kcal / top) * 100}%`;
  const describe = (d: DayTotals) => `${f.day(d.date)}: ${!d.entries ? copy("nothing logged", "没有记录", "記録なし") : isWhole(d) ? f.kcal(d.sums.kcal) : copy(`${f.kcal(d.sums.kcal)}, logged in part`, `${f.kcal(d.sums.kcal)}，只记录了一部分`, `${f.kcal(d.sums.kcal)}（一部のみ記録）`)}`;
  const move = (event: KeyboardEvent) => {
    const next = event.key === "ArrowRight" ? focus + 1 : event.key === "ArrowLeft" ? focus - 1 : event.key === "Home" ? 0 : event.key === "End" ? days.length - 1 : null;
    if (next === null || next < 0 || next >= days.length) return;
    event.preventDefault();
    setFocus(next);
    list.current?.querySelectorAll("button")[next]?.focus();
  };
  const current = shown === null ? null : days[shown];
  return (
    <figure className={styles.chart}>
      <figcaption>
        <span className={styles.label}>{copy("Calories by day", "每日热量", "日ごとのカロリー")}</span>
        {targets ? <span className={styles.key}>{copy(`Your range, ${f.range(targets.kcal_low, targets.kcal_high)}`, `你的范围：${f.range(targets.kcal_low, targets.kcal_high)}`, `目安の範囲：${f.range(targets.kcal_low, targets.kcal_high)}`)}</span> : null}
        <span className={styles.readout}>{current ? describe(current) : copy("Choose a day to open it", "选择一天以打开", "日を選ぶと開きます")}</span>
      </figcaption>
      <div className={styles.plot}>
        {targets ? <span className={styles.plotBand} style={{ insetBlockEnd: at(targets.kcal_low), blockSize: at(targets.kcal_high - targets.kcal_low) }} /> : null}
        <ol ref={list} onKeyDown={move} data-dense={days.length > 10 || undefined}>
          {days.map((d, i) => (
            <li key={d.date}>
              <button type="button" tabIndex={i === focus ? 0 : -1} aria-label={describe(d)} onClick={() => screen.openDay(d.date)}
                onFocus={() => { setFocus(i); setShown(i); }} onBlur={() => setShown(null)} onMouseEnter={() => setShown(i)} onMouseLeave={() => setShown(null)}>
                <span className={styles.plotBar} data-state={!d.entries ? "empty" : isWhole(d) ? "whole" : "part"} style={d.entries ? { blockSize: at(d.sums.kcal) } : undefined} />
              </button>
              <span className={styles.tick} aria-hidden="true">{days.length > 10 ? (i % 7 === days.length % 7 ? f.shortDay(d.date) : "") : f.weekday(d.date)}</span>
            </li>
          ))}
        </ol>
      </div>
      {days.some((d) => !isWhole(d)) ? <p className={styles.hint}>{copy(`Dashed: nothing logged. Pale: under ${PARTIAL_DAY_KCAL} kcal, so probably only part of the day. Neither counts in the averages.`, `虚线：没有记录。浅色：低于 ${PARTIAL_DAY_KCAL} 千卡，可能只记录了一部分。两者都不计入平均值。`, `点線：記録なし。淡色：${PARTIAL_DAY_KCAL} kcal 未満で、一部だけの記録と思われる日。どちらも平均には含めません。`)}</p> : null}
    </figure>
  );
}
function Facts({ review, data, screen }: { review: Review; data: WeekData; screen: Screen }) {
  const { copy, locale } = screen;
  const f = formats(locale);
  const t = data.targets;
  const days = (tally: Tally, most = false) => (!t || !tally.known ? null : most
    ? copy(`within ${f.grams(t.salt_max_g)} on ${tally.met} of ${tally.known} days`, `${tally.known} 天中有 ${tally.met} 天不超过 ${f.grams(t.salt_max_g)}`, `${tally.known}日中${tally.met}日が${f.grams(t.salt_max_g)}以内`)
    : copy(`reached on ${tally.met} of ${tally.known} days`, `${tally.known} 天中有 ${tally.met} 天达到`, `${tally.known}日中${tally.met}日達成`));
  const unknown = copy("Not enough values logged", "记录的数值不足", "記録された値が足りません");
  const label = (name: string) => labelOf(screen, "food_entries", name);
  // Rounded as the report tool rounds it, so both say the same.
  const change = data.weight ? Math.round(Math.round((data.weight.to - data.weight.from) * 1000) / 100) / 10 : null;
  const nutrients: [string, string, string | null][] = [
    [label("protein_g"), review.protein.average === null ? unknown : f.grams(review.protein.average), days(review.protein)],
    [label("fibre_g"), review.fibre.average === null ? unknown : f.grams(review.fibre.average), days(review.fibre)],
    [label("salt_g"), review.salt.average === null ? unknown : f.grams(review.salt.average), days(review.salt, true)],
  ];
  const rows = [
    ...(review.whole.length ? nutrients : []),
    ...(review.water !== null ? [[copy("Water", "饮水", "水分"), `${f.number(review.water)} ml`, copy("on days you logged it", "按有记录的天计算", "記録した日の平均")] as [string, string, string]] : []),
    ...(review.minutes ? [[copy("Exercise", "运动", "運動"), copy(`${f.number(review.minutes)} min in all`, `共 ${f.number(review.minutes)} 分钟`, `合計${f.number(review.minutes)}分`), copy(`on ${review.activeDays} ${review.activeDays === 1 ? "day" : "days"}`, `共 ${review.activeDays} 天`, `${review.activeDays}日`)] as [string, string, string]] : []),
    ...(data.weight && change !== null ? [[copy("Weight", "体重", "体重"), `${f.number(data.weight.to, 1)} kg`, copy(`${f.signed(change)} kg since the period before`, `较上一时段 ${f.signed(change)} kg`, `前の期間から ${f.signed(change)} kg`)] as [string, string, string]] : []),
  ];
  if (!rows.length) return null;
  const least = Math.min(review.protein.known, review.fibre.known, review.salt.known);
  return <section className={styles.card} aria-label={copy("Daily averages", "每日平均", "1日の平均")}>
    <h2 className={styles.title}>{review.whole.length ? copy("On an average whole day", "完整记录日的平均", "1日分そろった日の平均") : copy("Also logged", "其他记录", "そのほかの記録")}</h2>
    <dl className={styles.facts}>{rows.map(([name, value, note]) => <div key={name}><dt>{name}</dt><dd><strong>{value}</strong>{note ? <span className={styles.sub}>{note}</span> : null}</dd></div>)}</dl>
    {t && least < review.whole.length ? <p className={styles.hint}>{copy("A day is left out of a count when its foods have no value for that nutrient.", "如果当天的食物缺少某项数值，该天不计入该项天数。", "その栄養素の値がない食品を含む日は、日数に数えていません。")}</p> : null}
  </section>;
}
/** How the last week or month went, and one thing to try next. */
export function Week({ screen, data }: { screen: Screen; data: WeekData }) {
  const { copy, locale } = screen;
  const f = formats(locale);
  const review = reviewDays(data, data.targets);
  const t = data.targets;
  const [n, all] = [review.whole.length, review.days];
  const inside = !t || review.average === null ? "" : review.average < t.kcal_low ? copy(", a little under your range", "，略低于你的范围", "（範囲を少し下回る）") : review.average > t.kcal_high ? copy(", a little above your range", "，略高于你的范围", "（範囲を少し上回る）") : copy(", inside your range", "，在你的范围内", "（範囲内）");
  return (
    <div className={styles.root}>
      <div className={styles.columns}>
        <div className={styles.main}>
          <section className={styles.card}>
            <h2 className={styles.headline}>{!n ? copy(`No whole days logged in the last ${all}`, `近 ${all} 天没有完整记录的日子`, `過去${all}日に1日分そろった記録はありません`)
              : copy(`About ${f.number(review.average!)} kcal a day${inside}`, `平均每天约 ${f.number(review.average!)} 千卡${inside}`, `1日平均 約${f.number(review.average!)} kcal${inside}`)}</h2>
            <p className={styles.sentence}>{[
              !n ? null : t ? copy(`You logged ${n} whole ${n === 1 ? "day" : "days"} of the last ${all}, and ${review.inRange} ${review.inRange === 1 ? "was" : "were"} inside your range.`, `近 ${all} 天中有 ${n} 天记录完整，其中 ${review.inRange} 天在范围内。`, `過去${all}日のうち1日分そろった記録は${n}日、範囲内は${review.inRange}日です。`)
                : copy(`From the ${n} whole ${n === 1 ? "day" : "days"} you logged in the last ${all}.`, `依据近 ${all} 天中 ${n} 天的完整记录。`, `過去${all}日のうち1日分そろった${n}日の記録から。`),
              review.change !== null && review.change !== 0 ? copy(`That's ${f.number(Math.abs(review.change))} kcal a day ${review.change > 0 ? "more" : "less"} than in the ${all} days before.`, `与之前 ${all} 天相比，每天 ${f.signed(review.change, 0)} 千卡。`, `その前の${all}日と比べて1日 ${f.signed(review.change, 0)} kcal。`) : null,
            ].filter(Boolean).join(copy(" ", "", ""))}</p>
            <DayChart key={data.days[0]?.date + String(all)} days={data.days} targets={t} screen={screen} />
          </section>
        </div>
        <div className={styles.aside}>
          <section className={`${styles.card} ${styles.next}`} data-tour="nutrition-next" aria-label={copy("One thing to try", "可以试试的一件事", "試してみること")}>
            <p className={styles.label}>{copy("One thing to try", "可以试试的一件事", "試してみること")}</p>
            <Next step={review.step} screen={screen} />
          </section>
          <Facts review={review} data={data} screen={screen} />
        </div>
      </div>
    </div>
  );
}
