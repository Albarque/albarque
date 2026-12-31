"use client";
import { useId, useState, type FormEvent, type PointerEvent } from "react";
import { Trash2 } from "lucide-react";
import { addDays, type RecordData } from "@/lib/extensions/records";
import { num, type NutritionData, type Row } from "@/lib/extensions/nutrition/model";
import { text } from "../copy";
import { hasAssistant } from "@/lib/extensions/edition";
import { Choices, Field, Select } from "./FoodForm";
import { WeighIn } from "./DayExtras";
import { draftOf, fieldOf, fieldsOf, formats, labelOf, readDraft, readNumber, type Draft, type Screen } from "./fields";
import { StatusLine } from "./StatusLine";
import { useChanges, useFocusBack, useForm } from "./use-nutrition";
import styles from "./nutrition.module.css";
type GoalsData = Extract<NutritionData, { view: "goals" }>;
type Props = { screen: Screen; data: GoalsData };
const dayNumber = (date: string) => Date.parse(`${date}T00:00:00Z`) / 864e5;
/** Body weight over the last three months, with the goal as a dashed line. The list below it has every value. */
function WeightChart({ screen, data, goal }: Props & { goal: number | null }) {
  const { copy, locale } = screen;
  const f = formats(locale);
  const [shown, setShown] = useState<number | null>(null);
  // Newest first in the data; one point a day, oldest first here.
  const points = [...new Map(data.weights.map((r) => [String(r.data.date), Number(r.data.weight_kg)] as const).reverse())].map(([date, kg]) => ({ date, kg }));
  const from = [points[0].date, addDays(data.today, -13)].sort()[0];
  const span = Math.max(1, dayNumber(data.today) - dayNumber(from));
  const values = [...points.map((p) => p.kg), ...(goal ? [goal] : [])];
  const low = Math.floor(Math.min(...values) - 0.5), high = Math.ceil(Math.max(...values) + 0.5);
  const x = (date: string) => ((dayNumber(date) - dayNumber(from)) / span) * 100;
  const y = (kg: number) => ((high - kg) / (high - low)) * 100;
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const at = ((event.clientX - box.left) / box.width) * 100;
    setShown(points.reduce((best, p, i) => (Math.abs(x(p.date) - at) < Math.abs(x(points[best].date) - at) ? i : best), 0));
  };
  const point = points[shown ?? points.length - 1];
  return (
    <figure className={styles.chart}>
      <figcaption><span className={styles.label}>{copy("Last 90 days", "近 90 天", "過去90日")}</span><span className={styles.readout}>{f.shortDay(point.date)}: {f.number(point.kg, 1)} kg</span></figcaption>
      <div className={styles.weightPlot} role="img" onPointerMove={move} onPointerLeave={() => setShown(null)}
        aria-label={copy(`Weight from ${f.number(points[0].kg, 1)} kg on ${f.shortDay(points[0].date)} to ${f.number(points.at(-1)!.kg, 1)} kg on ${f.shortDay(points.at(-1)!.date)}.`, `体重从${f.shortDay(points[0].date)}的 ${f.number(points[0].kg, 1)} 公斤变为${f.shortDay(points.at(-1)!.date)}的 ${f.number(points.at(-1)!.kg, 1)} 公斤。`, `体重は${f.shortDay(points[0].date)}の ${f.number(points[0].kg, 1)} kg から${f.shortDay(points.at(-1)!.date)}の ${f.number(points.at(-1)!.kg, 1)} kg になりました。`)}>
        {[high, (high + low) / 2, low].map((kg) => <span key={kg} className={styles.gridLine} style={{ insetBlockStart: `${y(kg)}%` }}><span>{f.number(kg, 1)}</span></span>)}
        {goal ? <span className={styles.goalLine} style={{ insetBlockStart: `${y(goal)}%` }}><span>{copy("Goal", "目标", "目標")} {f.number(goal, 1)}</span></span> : null}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><polyline points={points.map((p) => `${x(p.date)},${y(p.kg)}`).join(" ")} vectorEffect="non-scaling-stroke" /></svg>
        {points.map((p, i) => (points.length <= 30 || i === shown || i === points.length - 1 ? <span key={p.date} className={styles.point} data-shown={i === shown || undefined} style={{ insetInlineStart: `${x(p.date)}%`, insetBlockStart: `${y(p.kg)}%` }} /> : null))}
      </div>
      <div className={styles.axis} aria-hidden="true"><span>{f.shortDay(from)}</span><span>{f.shortDay(data.today)}</span></div>
    </figure>
  );
}
function WeighInEditor({ screen, row, today, day, close }: { screen: Screen; row: Row; today: string; day: string; close: () => void }) {
  const { copy, actions } = screen;
  const [draft, setDraft] = useState<Draft>(() => draftOf(row.data, ["date", "weight_kg", "note"]));
  const [problems, setProblems] = useState<Record<string, string>>({});
  const set = (name: string, value: string) => setDraft((d) => ({ ...d, [name]: value }));
  const form = useForm(actions, draft), changes = useChanges(row);
  const cancel = () => form.leave(close);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const { data, problems: found } = readDraft(screen, "body_stats", draft);
    setProblems(found);
    if (Object.keys(found).length) return;
    const changed = changes(data);
    if (!Object.keys(changed).length) return cancel();
    actions.update("weight", "body_stats", [{ id: row.id, data: changed, before: Object.fromEntries(Object.keys(changed).map((name) => [name, row.data[name] ?? null])) }], copy("Weigh-in updated.", "已更新体重记录。", "体重の記録を更新しました。"), { what: copy(`the weigh-in of ${day}`, `${day}的体重记录`, `${day}の体重`), form: form.id, done: form.saved(close) });
  };
  return (
    <form className={styles.inlineForm} data-form={form.id} onSubmit={submit} noValidate onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); cancel(); } }}>
      <Field autoFocus number required label={labelOf(screen, "body_stats", "weight_kg")} unit="kg" value={draft.weight_kg} problem={problems.weight_kg} onChange={(v) => set("weight_kg", v)} />
      <Field type="date" required max={today} label={labelOf(screen, "body_stats", "date")} value={draft.date} problem={problems.date} onChange={(v) => set("date", v)} />
      <Field label={labelOf(screen, "body_stats", "note")} value={draft.note} problem={problems.note} onChange={(v) => set("note", v)} />
      <button type="submit" className="om-button om-button-primary">{copy("Save", "保存", "保存")}</button>
      <button type="button" className="om-button om-button-quiet" onClick={cancel}>{copy("Cancel", "取消", "キャンセル")}</button>
    </form>
  );
}
function WeighInRow({ screen, row, today }: { screen: Screen; row: Row; today: string }) {
  const { copy, locale, actions } = screen;
  const f = formats(locale);
  const [open, setOpen] = useState(false);
  const { ref: opener, back } = useFocusBack();
  const day = f.shortDay(String(row.data.date));
  return (
    <li className={styles.entry}>
      <div className={styles.entryRow}>
        <button ref={opener} type="button" className={styles.entryMain} aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className={styles.entryName}>{day}</span><span className={styles.sub}>{String(row.data.note ?? "")}</span><span className={styles.amount}>{f.number(Number(row.data.weight_kg), 1)} kg</span>
        </button>
        <button type="button" data-once="" className={styles.icon} aria-label={copy(`Remove the weigh-in of ${day}`, `删除${day}的体重记录`, `${day}の体重を削除`)} onClick={() => actions.remove("weight", "body_stats", [row], copy("Weigh-in removed.", "已删除体重记录。", "体重の記録を削除しました。"), copy(`The weigh-in of ${day}`, `${day}的体重记录`, `${day}の体重`))}><Trash2 size={15} aria-hidden="true" /></button>
      </div>
      {open ? <WeighInEditor screen={screen} row={row} today={today} day={day} close={() => { setOpen(false); back(); }} /> : null}
    </li>
  );
}
function Weight({ screen, data }: Props) {
  const { copy, locale } = screen;
  const f = formats(locale);
  const id = useId();
  const [all, setAll] = useState(false);
  const t = data.targets;
  const latest = data.weights[0];
  const goal = num(data.profile?.goal_weight_kg);
  // Half the planned change is no longer close to it, but weigh-ins can't show less than about 0.15 kg a week.
  const near = t && Math.abs(t.pace_kg_week) > 0.05 ? Math.min(0.3, Math.max(0.15, Math.abs(t.pace_kg_week) / 2)) : 0.3;
  // For someone at or under the healthy range, gaining is no slip and losing is not on track, so only eating more is suggested.
  const under = t !== null && t.weight_now <= t.healthy_min_kg;
  const trend = !t || !latest ? null : t.pace_known <= 0
    ? copy(`A trend needs 4 weigh-ins spread over two weeks; the last 30 days have ${data.weighDays}. From one day to the next, water alone can move your weight by a kilo.`, `需要在两周内称重 4 次才能看出趋势，近 30 天有 ${data.weighDays} 次。每天之间仅水分就可能相差一公斤。`, `傾向を見るには、2週間にわたる4回の記録が必要です（過去30日では${data.weighDays}回）。日ごとの変化は、水分だけでも1kgほどあります。`)
    : [copy(`Over the last 30 days: ${f.signed(t.trend_kg_week, 2)} kg a week. The range below aims for ${f.signed(t.pace_kg_week, 2)}.`, `近 30 天：每周 ${f.signed(t.trend_kg_week, 2)} 公斤。当前范围的目标是每周 ${f.signed(t.pace_kg_week, 2)} 公斤。`, `過去30日：週 ${f.signed(t.trend_kg_week, 2)} kg。いまの範囲は週 ${f.signed(t.pace_kg_week, 2)} kg を目指しています。`),
      t.pace_gap < (under ? -0.15 : -near) ? copy("That's lower than planned. Eating nearer the top of your range is fine.", "低于计划。可以吃到范围的上限附近。", "計画より低めです。範囲の上のほうまで食べて大丈夫です。")
        : under ? null : t.pace_gap > near ? copy("That's higher than planned. The range adjusts as you keep logging; drinks and cooking oil are easy to miss.", "高于计划。继续记录，范围会随之调整；饮料和烹调油容易漏记。", "計画より高めです。記録を続けると範囲が調整されます。飲み物や調理油は記録から漏れがちです。")
          : copy("That's close to plan.", "与计划接近。", "計画に近いペースです。")].filter(Boolean).join(copy(" ", "", ""));
  return (
    <section className={styles.card} aria-labelledby={id} data-tour="nutrition-weight">
      <h2 id={id} className={styles.title}>{copy("Weight", "体重", "体重")}</h2>
      {latest ? <p className={styles.bigNumber}><strong>{f.number(Number(latest.data.weight_kg), 1)}</strong> kg <span className={styles.sub}>{f.shortDay(String(latest.data.date))}</span></p> : null}
      {trend ? <p className={styles.sentence}>{trend}</p> : null}
      <WeighIn screen={screen} date={data.today} last={latest ? Number(latest.data.weight_kg) : null} pickDay />
      <StatusLine screen={screen} place="weight" />
      {new Set(data.weights.map((r) => r.data.date)).size > 1 ? <WeightChart screen={screen} data={data} goal={goal} /> : null}
      {data.weights.length ? <ul>{data.weights.slice(0, all ? undefined : 5).map((row) => <WeighInRow key={row.id} row={row} screen={screen} today={data.today} />)}</ul>
        : <p className={styles.quiet}>{copy("No weigh-ins yet. They're optional: meals work without them.", "还没有体重记录。可以不记：不影响饮食记录。", "体重の記録はまだありません。なくても食事は記録できます。")}</p>}
      {data.weights.length > 5 ? <button type="button" className={styles.link} aria-expanded={all} onClick={() => setAll(!all)}>{all ? copy("Show fewer", "收起", "少なく表示") : copy(`Show all ${data.weights.length}`, `显示全部 ${data.weights.length} 条`, `${data.weights.length}件すべて表示`)}</button> : null}
    </section>
  );
}
/** Weeks as a person would say them. A date a year away isn't known to the week. */
function duration(weeks: number, screen: Screen) {
  const { copy } = screen;
  if (weeks <= 12) return copy(`about ${weeks} ${weeks === 1 ? "week" : "weeks"}`, `约 ${weeks} 周`, `約${weeks}週間`);
  const months = Math.round(weeks / 4.345);
  return months <= 18 ? copy(`about ${months} months`, `约 ${months} 个月`, `約${months}か月`) : copy("well over a year", "一年以上", "1年以上");
}
/** What the plan can't do, or has already done, said once and plainly. */
function planNotes(t: Record<string, number>, profile: RecordData, screen: Screen): string[] {
  const { copy, locale } = screen;
  const f = formats(locale);
  const goal = num(profile.goal_weight_kg);
  const notes: string[] = [];
  const wanted = t.goal_rate_kg_week;
  const kg = (value: number) => `${f.number(value, 1)} kg`;
  if (wanted && !t.plan_rate) {
    if (wanted < 0 && t.weight_now <= t.healthy_min_kg) notes.push(copy(`${kg(t.weight_now)} is at or below the lower end of the usual healthy range for your height, so this range isn't for losing weight.`, `对你的身高来说，${kg(t.weight_now)} 已处于或低于通常健康范围的下限，因此这个范围不用于减重。`, `${kg(t.weight_now)} は、あなたの身長での一般的な健康範囲の下限以下のため、減量のための範囲にはしていません。`));
    else {
      const keeps = t.pace_kg_week <= 0.05;
      notes.push(copy(`You're already ${wanted < 0 ? "at or below" : "at or above"} your goal weight${keeps ? ", so this range keeps your weight steady" : ""}.`, `你已达到${wanted < 0 ? "或低于" : "或超过"}目标体重${keeps ? "，因此这个范围用于保持体重" : ""}。`, `すでに目標体重${wanted < 0 ? "以下" : "以上"}${keeps ? "なので、体重を保つ範囲にしています" : "です"}。`));
    }
  } else if (wanted < 0 && goal && goal < t.healthy_min_kg) {
    notes.push(copy(`Your goal is under the usual healthy range for your height, so the plan stops at ${kg(t.healthy_min_kg)}. A doctor or dietitian can help if you need to go lower.`, `你的目标低于该身高通常的健康范围，因此计划到 ${kg(t.healthy_min_kg)} 为止。如需更低，请咨询医生或营养师。`, `目標が身長に対する一般的な健康範囲を下回るため、計画は ${kg(t.healthy_min_kg)} までです。さらに下げる必要がある場合は、医師や管理栄養士に相談してください。`));
  }
  // The floor can be more than someone uses in a day. Then the plan can't be kept, whatever it was.
  const gains = t.plan_rate <= 0 && t.pace_kg_week > 0.05, steady = t.plan_rate < 0 && !gains && t.pace_kg_week >= -0.02;
  if (gains) {
    const [low, used, rate] = [f.number(t.kcal_low), f.number(Math.round(t.maintenance_kcal / 10) * 10), f.number(t.pace_kg_week, 2)];
    notes.push([copy(`The lowest amount suggested here, ${low} kcal, is more than the ${used} kcal or so you use in a day, so expect to gain about ${rate} kg a week${t.plan_rate ? " rather than lose" : ""}.`, `这里建议的最低热量是 ${low} 千卡，高于你一天约 ${used} 千卡的消耗，因此预计每周会增加约 ${rate} 公斤${t.plan_rate ? "，而不是减少" : ""}。`, `ここで提案する最低量の ${low} kcal は、1日に使う約 ${used} kcal より多いため、${t.plan_rate ? "体重は減らず、" : ""}週に約 ${rate} kg 増える見込みです。`),
      t.plan_rate ? copy("To go lower, talk to a doctor or dietitian first.", "如想更低，请先咨询医生或营养师。", "さらに減らす場合は、先に医師や管理栄養士に相談してください。") : ""].filter(Boolean).join(copy(" ", "", "")));
  }
  else if (steady) notes.push(copy(`The lowest amount suggested here is about what you use in a day, so your weight would hold steady. To go lower, talk to a doctor or dietitian first.`, "这里建议的最低热量大约等于你一天的消耗，因此体重会保持不变。如想更低，请先咨询医生或营养师。", "ここで提案する最低量は、1日に使う量とほぼ同じなので、体重は変わらない見込みです。さらに減らす場合は、先に医師や管理栄養士に相談してください。"));
  else if (t.plan_rate && Math.abs(t.plan_rate) - Math.abs(t.pace_kg_week) > 0.05) notes.push(copy(`Expect about ${f.signed(t.pace_kg_week, 2)} kg a week instead of ${f.signed(t.plan_rate, 2)}. A bigger change from what you use in a day isn't suggested here.`, `预计每周约 ${f.signed(t.pace_kg_week, 2)} 公斤，而不是 ${f.signed(t.plan_rate, 2)} 公斤。这里不建议与每日消耗相差更多。`, `見込みは週 ${f.signed(t.plan_rate, 2)} kg ではなく、約 ${f.signed(t.pace_kg_week, 2)} kg です。1日に使う量との差をこれ以上大きくすることは、ここでは提案しません。`));
  if (t.weeks_to_goal > 0 && t.plan_goal_kg && !steady) notes.push(copy(`At this pace, ${kg(t.plan_goal_kg)} is ${duration(t.weeks_to_goal, screen)} away.`, `按这个速度，${duration(t.weeks_to_goal, screen)}后达到 ${kg(t.plan_goal_kg)}。`, `このペースなら、${duration(t.weeks_to_goal, screen)}で ${kg(t.plan_goal_kg)} に届く見込みです。`));
  return notes;
}
function Targets({ screen, data, profile }: Props & { profile: RecordData }) {
  const { copy, locale } = screen;
  const f = formats(locale);
  const id = useId();
  const t = data.targets!;
  const about = (value: number) => f.number(Math.round(value / 10) * 10);
  const activity = text(fieldOf(screen.manifest, "profile", "activity")?.optionLabels?.[String(profile.activity)], locale);
  // The target is a round number, so up to 5 kcal of the difference is only that.
  const raised = t.plan_rate <= 0 && t.kcal - t.maintenance_kcal > 5;
  const rounded = Math.round((t.kcal - t.maintenance_kcal) / 10) * 10;
  const change = t.plan_rate < 0 ? Math.min(rounded, 0) : t.plan_rate > 0 ? Math.max(rounded, 0) : 0;
  const rows: [string, string][] = [
    [labelOf(screen, "food_entries", "protein_g"), copy(`${f.grams(t.protein_g)} or more`, `至少 ${f.grams(t.protein_g)}`, `${f.grams(t.protein_g)}以上`)],
    [labelOf(screen, "food_entries", "carbs_g"), `${f.range(t.carbs_low, t.carbs_high)} g`],
    [labelOf(screen, "food_entries", "fat_g"), `${f.range(t.fat_low, t.fat_high)} g`],
    [labelOf(screen, "food_entries", "fibre_g"), copy(`${f.grams(t.fibre_g)} or more`, `至少 ${f.grams(t.fibre_g)}`, `${f.grams(t.fibre_g)}以上`)],
    [labelOf(screen, "food_entries", "salt_g"), copy(`up to ${f.grams(t.salt_max_g)}`, `不超过 ${f.grams(t.salt_max_g)}`, `${f.grams(t.salt_max_g)}まで`)],
  ];
  return (
    <section className={styles.card} aria-labelledby={id} data-tour="nutrition-range">
      <h2 id={id} className={styles.title}>{copy("Your daily range", "你的每日范围", "1日の目安")}</h2>
      <p className={styles.bigNumber}><strong>{f.range(t.kcal_low, t.kcal_high)}</strong> kcal</p>
      {planNotes(t, profile, screen).map((note) => <p key={note} className={styles.sentence}>{note}</p>)}
      <dl className={styles.facts}>{rows.map(([name, value]) => <div key={name}><dt>{name}</dt><dd><strong>{value}</strong></dd></div>)}</dl>
      <details className={styles.more}>
        <summary>{copy("How this was worked out", "这是怎么算出来的", "この目安の計算方法")}</summary>
        <ol className={styles.steps}>
          <li>{copy(`At rest, someone of your age, height and weight (${f.number(t.weight_now, 1)} kg) uses about ${about(t.resting_kcal)} kcal a day.`, `以你的年龄、身高和体重（${f.number(t.weight_now, 1)} 公斤），静息时每天约消耗 ${about(t.resting_kcal)} 千卡。`, `あなたの年齢・身長・体重（${f.number(t.weight_now, 1)} kg）では、安静時に1日約 ${about(t.resting_kcal)} kcal を使います。`)}</li>
          <li>{copy(`With your activity (${activity.toLowerCase()}): about ${about(t.formula_maintenance)} kcal.`, `加上你的活动量（${activity}）：约 ${about(t.formula_maintenance)} 千卡。`, `活動量（${activity}）を加えると：約 ${about(t.formula_maintenance)} kcal。`)}</li>
          <li>{t.adaptive ? copy(`Your meals and weigh-ins from the last 30 days point to about ${about(t.observed_maintenance)} kcal. Mixed with the formula, that gives about ${about(t.maintenance_kcal)}.`, `你近 30 天的饮食和体重记录显示约为 ${about(t.observed_maintenance)} 千卡。与公式结合后约为 ${about(t.maintenance_kcal)} 千卡。`, `過去30日の食事と体重の記録からは約 ${about(t.observed_maintenance)} kcal と考えられます。式の値と合わせると約 ${about(t.maintenance_kcal)} kcal です。`)
            : copy(`Your own results join in after 14 whole logged days and 4 weigh-ins spread over two weeks. In the last 30 days you have ${data.logged} and ${data.weighDays}.`, `有 14 天完整饮食记录，并在两周内称重 4 次后，会结合你的实际结果。近 30 天已有 ${data.logged} 天和 ${data.weighDays} 次。`, `1日分そろった食事の記録が14日、2週間にわたる体重の記録が4回たまると、実際の結果も反映されます。過去30日では${data.logged}日と${data.weighDays}回です。`)}</li>
          <li>{raised ? copy(`That is under the lowest amount suggested here, so the target is ${about(t.kcal)} kcal.`, `这低于这里建议的最低量，因此目标为 ${about(t.kcal)} 千卡。`, `ここで提案する最低量を下回るため、目標は ${about(t.kcal)} kcal です。`) : change ? copy(`For your pace, ${f.number(Math.abs(change))} kcal ${change < 0 ? "less" : "more"} than that.`, `按你的速度，${change < 0 ? "减少" : "增加"} ${f.number(Math.abs(change))} 千卡。`, `ペースに合わせて ${f.number(Math.abs(change))} kcal ${change < 0 ? "減らします" : "増やします"}。`) : copy("Nothing is added or taken off, so your weight holds steady.", "不增不减，因此体重保持不变。", "増減なしなので、体重は保たれます。")}</li>
          <li>{copy("The range is 10% either side, but never under the lowest amount. Every number here is an estimate; a day outside it is ordinary.", "范围为上下各 10%，但不会低于最低量。这里的数字都是估算，偶尔超出很正常。", "範囲はその前後10%で、最低量は下回りません。数字はすべて推定で、範囲を外れる日があるのは普通のことです。")}</li>
        </ol>
      </details>
    </section>
  );
}
/** What people set out to do. The pace is a detail of losing weight, so it is asked second. */
const PACES = ["lose_slow", "lose", "lose_fast"];
/** Older names for two of the goals, which records can still hold. */
const SAME: Record<string, string> = { cut: "lose_slow", bulk: "gain_slow" };
function GoalChoice({ screen, value, problem, onChange }: { screen: Screen; value: string; problem?: string; onChange: (value: string) => void }) {
  const { copy, locale } = screen;
  const id = useId();
  const field = fieldOf(screen.manifest, "profile", "goal");
  const goal = SAME[value] ?? value;
  const losing = PACES.includes(goal);
  const name = (option: string) => text(field?.optionLabels?.[option], locale) || option;
  const about: Record<string, string> = {
    lose: copy("Eat less than you use, with enough protein to keep muscle.", "摄入少于消耗，同时保证蛋白质以保留肌肉。", "消費より少なく食べ、筋肉を保てるだけのたんぱく質をとります。"),
    maintain: copy("Hold your weight steady.", "保持体重稳定。", "体重を保ちます。"),
    gain_slow: copy("Build muscle with a small surplus and little added fat.", "小幅热量盈余，增肌并尽量少长脂肪。", "少しだけ多く食べ、脂肪を抑えて筋肉をつけます。"),
    gain: copy("Gain size faster, with some added fat.", "更快增重，也会增加一些脂肪。", "より早く体を大きくします。脂肪も少し増えます。"),
  };
  return (
    <div className={styles.goal} role="group" aria-labelledby={id} aria-describedby={problem ? `${id}-problem` : undefined}>
      <span id={id} className={styles.goalLabel}>{copy("What are you after?", "你的目标是什么？", "目標は？")}</span>
      <Choices label={text(field?.label, locale)} value={losing ? "lose" : goal || null} onChange={(next) => { if (next !== "lose" || !losing) onChange(next); }}
        options={["lose", "maintain", "gain_slow", "gain"].map((o) => ({ value: o, label: name(o) }))} />
      {losing ? <>
        <Choices label={copy("Pace", "速度", "ペース")} value={goal} onChange={onChange} options={[
          { value: "lose_slow", label: copy("Gently", "慢一点", "ゆっくり") }, { value: "lose", label: copy("Steadily", "稳步", "ふつう") }, { value: "lose_fast", label: copy("Faster", "快一点", "速め") }]} />
      </> : null}
      {goal ? <span className={styles.hint}>{about[losing ? "lose" : goal]}</span> : null}
      {problem ? <span id={`${id}-problem`} className={styles.problem}>{problem}</span> : null}
    </div>
  );
}
/** Details only the assistant makes use of. Without one they would be questions for nothing. */
const FOR_ASSISTANT = ["region", "diet_notes"];
/** The profile's own fields, so anything another edition adds to them still shows. */
function ProfileForm({ screen, data, close }: Props & { close?: () => void }) {
  const { copy, locale, actions } = screen;
  const f = formats(locale);
  const assistant = hasAssistant(screen.manifest);
  const fields = fieldsOf(screen.manifest, "profile").filter((field) => assistant || !FOR_ASSISTANT.includes(field.name) || data.profile?.[field.name]);
  const current = num(data.weights[0]?.data.weight_kg);
  const [draft, setDraft] = useState<Draft>(() => {
    const start = draftOf(data.profile ?? undefined, fields.map((field) => field.name));
    return current !== null && data.profile ? { ...start, weight_kg: String(current) } : start;
  });
  const [opened] = useState(draft.weight_kg);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const form = useForm(actions, draft);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const { data: values, problems: found } = readDraft(screen, "profile", draft);
    setProblems(found);
    if (Object.keys(found).length) return;
    const weight = Number(values.weight_kg);
    // Targets follow the newest weigh-in, so a weight typed here has to become one. One that was in the form when it opened says nothing about today.
    const weighed = weight !== readNumber(opened) && weight !== current;
    const done = weighed ? copy(`Saved. ${f.number(weight, 1)} kg is also logged as today's weight.`, `已保存，并将 ${f.number(weight, 1)} 公斤记为今天的体重。`, `保存しました。${f.number(weight, 1)} kg を今日の体重としても記録しました。`) : copy("Saved.", "已保存。", "保存しました。");
    actions.save("profile", "profile", values, done, { what: copy("Your details", "你的资料", "あなたの情報"), form: form.id, also: weighed ? { collection: "body_stats", items: [{ date: data.today, weight_kg: weight }] } : undefined, done: form.saved(() => close?.()) });
  };
  return (
    <form className={styles.profileForm} data-form={form.id} onSubmit={submit} noValidate>
      <GoalChoice screen={screen} value={draft.goal} problem={problems.goal} onChange={(goal) => setDraft((d) => ({ ...d, goal }))} />
      <div className={styles.fields}>
        {fields.filter((field) => field.name !== "goal").map((field) => {
          const label = text(field.label, locale) || field.name;
          const set = (value: string) => setDraft((d) => ({ ...d, [field.name]: value }));
          const optional = field.required ? undefined : copy("optional", "可不填", "任意");
          return field.type === "enum"
            ? <Select key={field.name} label={label} optional={optional} value={draft[field.name]} problem={problems[field.name]} onChange={set} placeholder={copy("Choose…", "请选择…", "選択…")} options={(field.options ?? []).map((o) => ({ value: o, label: text(field.optionLabels?.[o], locale) || o }))} />
            : <Field key={field.name} label={label} optional={optional} required={field.required} number={field.type !== "string"} unit={field.unit} value={draft[field.name]} problem={problems[field.name]} onChange={set} />;
        })}
      </div>
      <div className={styles.actions}>
        <button type="submit" className="om-button om-button-primary" aria-disabled={actions.busy(form.id) || undefined}>{data.profile ? copy("Save", "保存", "保存") : copy("Work out my range", "计算我的范围", "目安を計算")}</button>
        {close ? <button type="button" className="om-button om-button-quiet" onClick={() => form.leave(close)}>{copy("Cancel", "取消", "キャンセル")}</button> : null}
      </div>
    </form>
  );
}
function Profile({ screen, data }: Props) {
  const { copy, locale } = screen;
  const id = useId();
  const [editing, setEditing] = useState(false);
  const { ref: opener, back } = useFocusBack();
  const ready = Boolean(data.targets);
  const parts = fieldsOf(screen.manifest, "profile").flatMap((field) => {
    const value = data.profile?.[field.name];
    if (value === null || value === undefined || value === "") return [];
    // The current weight is the newest weigh-in, shown on its own card.
    if (field.name === "weight_kg" && data.weights.length) return [];
    return [{ name: field.name, label: text(field.label, locale), value: field.type === "enum" ? text(field.optionLabels?.[String(value)], locale) || String(value) : `${value}${field.unit ? ` ${field.unit}` : ""}` }];
  });
  return (
    <section className={styles.card} aria-labelledby={id} data-tour="nutrition-profile">
      <div className={styles.titleRow}>
        <h2 id={id} className={styles.title}>{ready ? copy("About you", "关于你", "あなたについて") : copy("Work out your daily range", "计算你的每日范围", "1日の目安を計算する")}</h2>
        {ready && !editing ? <button ref={opener} type="button" className="om-button om-button-secondary" onClick={() => setEditing(true)}>{copy("Edit", "编辑", "編集")}</button> : null}
      </div>
      {!ready ? <p className={styles.sentence}>{copy("Your goal and five details give you a calorie range and a few minimums to compare your days with. You can log food without any of this.", "填写目标和五项信息，即可得到热量范围和几项最低量作为参考。不填也可以记录饮食。", "目標と5つの項目から、カロリーの範囲といくつかの目安がわかります。入力しなくても食事は記録できます。")}</p> : null}
      {editing || !ready ? <ProfileForm screen={screen} data={data} close={ready ? () => { setEditing(false); back(); } : undefined} />
        : <dl className={styles.facts}>{parts.map((p) => <div key={p.name}><dt>{p.label}</dt><dd><strong>{p.value}</strong></dd></div>)}</dl>}
      <StatusLine screen={screen} place="profile" />
    </section>
  );
}
/** Weight and the plan behind the daily range. */
export function Goals({ screen, data, editProfile }: Props & { editProfile: boolean }) {
  const ready = data.targets && data.profile;
  return (
    <div className={styles.root}>
      <div className={styles.halves}>
        {ready ? <Weight screen={screen} data={data} /> : null}
        <div className={styles.main}>
          {ready ? <Targets screen={screen} data={data} profile={data.profile!} /> : null}
          {editProfile ? <Profile screen={screen} data={data} /> : null}
        </div>
        {ready ? null : <Weight screen={screen} data={data} />}
      </div>
    </div>
  );
}
