"use client";
import { useId, useRef, useState, type KeyboardEvent } from "react";
import { calorieSplit, dayAmount, dayStanding, isWhole, reviewDays, topFoods, type Metric, type NextStep, type Review } from "@/lib/extensions/nutrition/review";
import { PARTIAL_DAY_KCAL, type DayTotals, type FoodShare, type Nutrient, type NutritionData } from "@/lib/extensions/nutrition/model";
import { TRACKED, type DayRange, type Standing, type Tracked } from "@/lib/extensions/nutrition/ranges";
import { Choices } from "./FoodForm";
import { amountText, formats, metricLabel, rangeText, standingText, type Screen } from "./fields";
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
    case "pace": return step.low ? <>
      <h3>{copy("Eat a little more", "多吃一点", "もう少し食べる")}</h3>
      <p>{copy("Your weight is going down, and it's already at or below the lower end of the usual healthy range for your height. Eating at the top of your range, or above it, is fine.", "你的体重在下降，而且已处于或低于该身高通常健康范围的下限。可以吃到范围的上限，超过也没关系。", "体重が減っていて、すでに身長に対する一般的な健康範囲の下限かそれ以下です。範囲の上限まで、またはそれ以上食べて大丈夫です。")}</p>
    </> : <>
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
      <p>{step.above ? copy("Your average is a little above your range. At your weight, there's no need to eat less.", "你的平均值略高于范围。以你目前的体重，不需要少吃。", "平均が範囲を少し上回っています。今の体重なら、食べる量を減らす必要はありません。")
        : copy("Your usual days fit your range and your minimums. Keep eating like this.", "你平时的饮食符合范围和最低量，照这样继续即可。", "普段の食事は範囲と目安に合っています。このまま続けてください。")}</p>
    </>;
    case "none": return <>
      <h3>{copy("Compare it with a range of your own", "与你自己的范围对比", "自分の目安と比べる")}</h3>
      <p>{copy("With your height, weight and goal, this page can also say whether anything is worth changing.", "填写身高、体重和目标后，这里还能告诉你有没有需要调整的地方。", "身長・体重・目標を入力すると、変えたほうがよい点があるかもわかります。")}</p>
      <button type="button" className="om-button om-button-secondary" onClick={() => screen.selectView("goals")}>{copy("Work out my daily range", "计算我的每日范围", "1日の目安を計算する")}</button>
    </>;
  }
}
/** One amount by day, with the range to aim for behind it. Days that aren't whole look different, and every day opens. */
function DayChart({ days, metric, range, own, screen }: { days: DayTotals[]; metric: Metric; range: DayRange | null; own: boolean; screen: Screen }) {
  const { copy, locale } = screen;
  const f = formats(locale);
  const [shown, setShown] = useState<number | null>(null);
  const [focus, setFocus] = useState(days.length - 1);
  const list = useRef<HTMLOListElement>(null);
  const food = metric !== "water" && metric !== "minutes";
  const amounts = days.map((d) => dayAmount(d, metric));
  const top = Math.max(...amounts.map((a) => a.value ?? 0), range?.high ?? 0, (range?.low ?? 0) * 1.2, metric === "kcal" ? 1000 : metric === "minutes" ? 30 : 1) * 1.05;
  const at = (value: number) => `${(value / top) * 100}%`;
  const describe = (d: DayTotals, i: number) => {
    const { value, sure } = amounts[i];
    if (value === null) return `${f.day(d.date)}: ${copy("nothing logged", "没有记录", "記録なし")}`;
    const amount = amountText(screen, metric, value);
    if (food && !isWhole(d)) return `${f.day(d.date)}: ${copy(`${amount}, logged in part`, `${amount}，只记录了一部分`, `${amount}（一部のみ記録）`)}`;
    if (!sure) return `${f.day(d.date)}: ${copy(`${amount} or more, as some foods have no value for it`, `至少 ${amount}，部分食物没有这项数值`, `${amount}以上（この値がない食品があります）`)}`;
    if (!range) return `${f.day(d.date)}: ${amount}`;
    const stands = standingText(screen, range, value, false);
    return `${f.day(d.date)}: ${copy(`${amount}, ${stands.toLowerCase()}`, `${amount}，${stands}`, `${amount}（${stands}）`)}`;
  };
  const move = (event: KeyboardEvent) => {
    const next = event.key === "ArrowRight" ? focus + 1 : event.key === "ArrowLeft" ? focus - 1 : event.key === "Home" ? 0 : event.key === "End" ? days.length - 1 : null;
    if (next === null || next < 0 || next >= days.length) return;
    event.preventDefault();
    setFocus(next);
    list.current?.querySelectorAll("button")[next]?.focus();
  };
  const from = range?.low ?? 0, to = range?.high !== null && range && !range.soft ? range.high : top;
  const pale = food && days.some((d, i) => amounts[i].value !== null && !isWhole(d)), vague = amounts.some((a, i) => !a.sure && isWhole(days[i]));
  return (
    <figure className={styles.chart}>
      <figcaption>
        <span className={styles.label}>{copy(`${metricLabel(screen, metric)} by day`, `每日${metricLabel(screen, metric)}`, `日ごとの${metricLabel(screen, metric)}`)}</span>
        {range ? <span className={styles.key}>{own ? copy(`Your range, ${rangeText(screen, range)}`, `你的范围：${rangeText(screen, range)}`, `目安の範囲：${rangeText(screen, range)}`) : copy(`General range, ${rangeText(screen, range)}`, `一般参考范围：${rangeText(screen, range)}`, `一般的な目安：${rangeText(screen, range)}`)}</span> : null}
        <span className={styles.readout}>{shown === null ? copy("Choose a day to open it", "选择一天以打开", "日を選ぶと開きます") : describe(days[shown], shown)}</span>
      </figcaption>
      <div className={styles.plot}>
        {range ? <span className={styles.plotBand} style={{ insetBlockEnd: at(from), blockSize: at(to - from) }} /> : null}
        <ol ref={list} onKeyDown={move} data-dense={days.length > 10 || undefined}>
          {days.map((d, i) => (
            <li key={d.date}>
              <button type="button" tabIndex={i === focus ? 0 : -1} aria-label={describe(d, i)} onClick={() => screen.openDay(d.date)}
                onFocus={() => { setFocus(i); setShown(i); }} onBlur={() => setShown(null)} onMouseEnter={() => setShown(i)} onMouseLeave={() => setShown(null)}>
                <span className={styles.plotBar} data-state={amounts[i].value === null ? "empty" : amounts[i].sure ? "whole" : "part"} style={amounts[i].value === null ? undefined : { blockSize: at(amounts[i].value!) }} />
              </button>
              <span className={styles.tick} aria-hidden="true">{days.length > 10 ? (i % 7 === days.length % 7 ? f.shortDay(d.date) : "") : f.weekday(d.date)}</span>
            </li>
          ))}
        </ol>
      </div>
      {!food ? null : pale || amounts.some((a) => a.value === null) ? <p className={styles.hint}>{copy(`Dashed: nothing logged. Pale: under ${PARTIAL_DAY_KCAL} kcal, so probably only part of the day. Neither counts in the averages.`, `虚线：没有记录。浅色：低于 ${PARTIAL_DAY_KCAL} 千卡，可能只记录了一部分。两者都不计入平均值。`, `点線：記録なし。淡色：${PARTIAL_DAY_KCAL} kcal 未満で、一部だけの記録と思われる日。どちらも平均には含めません。`)}</p>
        : vague ? <p className={styles.hint}>{copy("Pale: some foods that day have no value for this, so the real amount is higher.", "浅色：当天部分食物没有这项数值，实际会更高。", "淡色：この値がない食品があるため、実際はもっと多い日。")}</p> : null}
    </figure>
  );
}
const SIGN: Record<Standing, string> = { in: "●", over: "▲", under: "▼" };
/** Everything Nutrition adds up, day by day against its range. The numbers behind the chart. */
function DayTable({ review, days, screen }: { review: Review; days: DayTotals[]; screen: Screen }) {
  const { copy, locale } = screen;
  const f = formats(locale), id = useId();
  const dense = days.length > 10;
  const word: Record<Standing, string> = { in: copy("in range", "在范围内", "範囲内"), over: copy("over", "超出", "超過"), under: copy("under", "不足", "不足") };
  const short = (name: Tracked, value: number) => f.number(value, name === "kcal" || name === "water" || value >= 10 ? 0 : 1);
  const least = Math.min(...TRACKED.filter((n) => n !== "water").map((n) => review.tallies[n].known));
  return (
    <section className={styles.card} aria-labelledby={id} data-tour="nutrition-table">
      <div className={styles.titleRow}>
        <h2 id={id} className={styles.title}>{copy("Every amount against its range", "各项数值与范围对比", "すべての値と目安")}</h2>
        <p className={styles.signs}>{(["in", "over", "under"] as const).map((state) => <span key={state}><i data-state={state} aria-hidden="true">{SIGN[state]}</i> {word[state]}</span>)}</p>
      </div>
      <div className={styles.scroll} role="region" aria-labelledby={id} tabIndex={0}>
        <table className={styles.table} data-dense={dense || undefined}>
          <thead><tr>
            <th scope="col">{copy("Amount", "项目", "項目")}</th><th scope="col">{copy("Range", "范围", "目安")}</th><th scope="col">{copy("Average", "平均", "平均")}</th><th scope="col">{copy("In range", "在范围内", "範囲内")}</th>
            {days.map((d) => <th key={d.date} scope="col"><span aria-hidden="true">{dense ? Number(d.date.slice(8)) : f.weekday(d.date)}</span><span className={styles.spoken}>{f.day(d.date)}</span></th>)}
          </tr></thead>
          <tbody>{TRACKED.map((name) => {
            const range = review.ranges.of[name], { met, known, average } = review.tallies[name];
            return <tr key={name}>
              <th scope="row">{metricLabel(screen, name)}</th><td>{rangeText(screen, range)}</td>
              <td>{average === null ? "–" : <strong>{amountText(screen, name, average)}</strong>}</td>
              <td>{known ? copy(`${met} of ${known} ${known === 1 ? "day" : "days"}`, `${known} 天中 ${met} 天`, `${known}日中${met}日`) : "–"}</td>
              {days.map((d) => {
                const { value } = dayAmount(d, name), state = dayStanding(d, range);
                if (value === null) return <td key={d.date}><span aria-hidden="true">·</span><span className={styles.spoken}>{copy("nothing logged", "没有记录", "記録なし")}</span></td>;
                const words = [amountText(screen, name, value), state ? word[state] : copy("not enough to tell", "数据不足", "判断できません")].join(", ");
                return <td key={d.date} data-state={state ?? "unsure"} title={`${f.day(d.date)}: ${words}`}>{state ? <i aria-hidden="true">{SIGN[state]}</i> : dense ? <i aria-hidden="true">○</i> : null}{dense ? null : <span aria-hidden="true">{short(name, value)}</span>}<span className={styles.spoken}>{words}</span></td>;
              })}
            </tr>;
          })}</tbody>
        </table>
      </div>
      {least < days.length ? <p className={styles.hint}>{copy(`${dense ? "○" : "Grey"}: only part of the day was logged, or some foods have no value for it. Those days are left out of the counts.`, `${dense ? "○" : "灰色"}：当天只记录了一部分，或部分食物没有该项数值，不计入天数。`, `${dense ? "○" : "灰色"}：一部だけの記録か、その値がない食品を含む日です。日数には数えていません。`)}</p> : null}
    </section>
  );
}
/** The foods that added the most of what the chart shows. */
function TopFoods({ foods, metric, screen }: { foods: FoodShare[]; metric: Nutrient; screen: Screen }) {
  const { copy, locale } = screen;
  const top = topFoods(foods, metric), name = metricLabel(screen, metric);
  if (!top.length) return null;
  return (
    <section className={styles.card} aria-label={copy("Where it came from", "主要来源", "おもな摂取源")}>
      <h2 className={styles.title}>{copy(`What added the most ${metric === "kcal" ? "calories" : name.toLowerCase()}`, `${name}的主要来源`, `${name}が多かった食品`)}</h2>
      <ol className={styles.sources}>{top.map((food) => <li key={food.name}>
        <span className={styles.entryName}>{food.name}{food.times > 1 ? <span className={styles.sub}> ×{food.times}</span> : null}</span>
        <span className={styles.amount}><strong>{amountText(screen, metric, food.amount)}</strong> · {formats(locale).number(food.share * 100)}%</span>
        <span className={styles.sourceBar} aria-hidden="true"><span style={{ inlineSize: `${(food.amount / top[0].amount) * 100}%` }} /></span>
      </li>)}</ol>
    </section>
  );
}
/** Calories by where they came from: protein, carbohydrate and fat. */
function CalorieSplit({ days, review, screen }: { days: DayTotals[]; review: Review; screen: Screen }) {
  const { copy } = screen;
  const split = calorieSplit(days);
  if (!split) return null;
  // The same share, from the range of each. Protein's own range is in grams, so its part of the calories is left out.
  const { of } = review.ranges, kcal = ((of.kcal.low ?? 0) + (of.kcal.high ?? 0)) / 2;
  const aim = ({ name }: { name: "protein_g" | "carbs_g" | "fat_g" }) => { const { low, high } = of[name], by = (name === "fat_g" ? 900 : 400) / kcal; return low === null || high === null ? null : `${Math.round(low * by)}–${Math.round(high * by)}%`; };
  return (
    <section className={styles.card} aria-label={copy("Where your calories came from", "热量来源", "カロリーの内訳")}>
      <h2 className={styles.title}>{copy("Where your calories came from", "热量来源", "カロリーの内訳")}</h2>
      <div className={styles.split} aria-hidden="true">{split.shares.map(({ name, percent }, i) => (percent > 0 ? <span key={name} data-slot={i} style={{ flexGrow: percent }} /> : null))}</div>
      <dl className={styles.facts}>{split.shares.map((part, i) => { const range = aim(part); return <div key={part.name}>
        <dt><i className={styles.swatch} data-slot={i} aria-hidden="true" />{metricLabel(screen, part.name)}</dt>
        <dd><strong>{part.percent}%</strong>{range ? <span className={styles.sub}>{copy(`range ${range}`, `范围 ${range}`, `目安 ${range}`)}</span> : null}</dd>
      </div>; })}</dl>
      <p className={styles.hint}>{copy(`From ${split.days} whole ${split.days === 1 ? "day" : "days"}. Protein and carbohydrate have 4 kcal a gram, fat has 9.`, `依据 ${split.days} 天的完整记录。蛋白质和碳水每克 4 千卡，脂肪每克 9 千卡。`, `1日分そろった${split.days}日の記録から。たんぱく質と炭水化物は1gで4 kcal、脂質は9 kcalです。`)}</p>
    </section>
  );
}
/** Exercise and weight over the period, which have no range of their own. */
function Facts({ review, data, screen }: { review: Review; data: WeekData; screen: Screen }) {
  const { copy, locale } = screen;
  const f = formats(locale);
  // Rounded as the report tool rounds it, so both say the same.
  const change = data.weight ? Math.round(Math.round((data.weight.to - data.weight.from) * 1000) / 100) / 10 : null;
  const rows: [string, string, string][] = [
    ...(review.minutes ? [[copy("Exercise", "运动", "運動"), copy(`${f.number(review.minutes)} min in all`, `共 ${f.number(review.minutes)} 分钟`, `合計${f.number(review.minutes)}分`), copy(`on ${review.activeDays} ${review.activeDays === 1 ? "day" : "days"}`, `共 ${review.activeDays} 天`, `${review.activeDays}日`)] as [string, string, string]] : []),
    ...(data.weight && change !== null ? [[copy("Weight", "体重", "体重"), `${f.number(data.weight.to, 1)} kg`, data.weight.within ? copy(`${f.signed(change)} kg since your first weigh-in in this period`, `较本时段首次称重 ${f.signed(change)} kg`, `この期間の最初の記録から ${f.signed(change)} kg`)
      : copy(`${f.signed(change)} kg since the period before`, `较上一时段 ${f.signed(change)} kg`, `前の期間から ${f.signed(change)} kg`)] as [string, string, string]] : []),
  ];
  if (!rows.length) return null;
  return <section className={styles.card} aria-label={copy("Also logged", "其他记录", "そのほかの記録")}>
    <h2 className={styles.title}>{copy("Also logged", "其他记录", "そのほかの記録")}</h2>
    <dl className={styles.facts}>{rows.map(([name, value, note]) => <div key={name}><dt>{name}</dt><dd><strong>{value}</strong><span className={styles.sub}>{note}</span></dd></div>)}</dl>
    {change !== null ? <button type="button" className={styles.link} onClick={() => screen.selectView("measurements")}>{copy("See the trend", "查看趋势", "推移を見る")}</button> : null}
  </section>;
}
/** How the last week or month went, and one thing to try next. */
export function Week({ screen, data }: { screen: Screen; data: WeekData }) {
  const { copy, locale } = screen;
  const f = formats(locale);
  const [metric, setMetric] = useState<Metric>("kcal");
  const review = reviewDays(data, data.targets, data.waterGoal);
  const t = data.targets;
  const metrics: Metric[] = [...TRACKED, ...(review.minutes || metric === "minutes" ? ["minutes" as const] : [])];
  const logged = data.days.some((d) => d.entries || d.water !== null);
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
            <Choices label={copy("Show by day", "按天显示", "日ごとに表示")} value={metric} onChange={setMetric} options={metrics.map((name) => ({ value: name, label: metricLabel(screen, name) }))} />
            <DayChart key={data.days[0]?.date + String(all)} days={data.days} metric={metric} range={metric === "minutes" ? null : review.ranges.of[metric]} own={review.ranges.own} screen={screen} />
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
      {logged ? <DayTable review={review} days={data.days} screen={screen} /> : null}
      <div className={styles.halves}>
        <TopFoods foods={data.foods} metric={metric === "water" || metric === "minutes" ? "kcal" : metric} screen={screen} />
        <CalorieSplit days={data.days} review={review} screen={screen} />
      </div>
    </div>
  );
}
