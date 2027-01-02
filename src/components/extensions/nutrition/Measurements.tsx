"use client";
import { useId, useState, type FormEvent } from "react";
import { Plus, Trash2 } from "lucide-react";
import type { ExtensionField } from "@/lib/extensions/manifest";
import { hasAssistant } from "@/lib/extensions/edition";
import { matchText, addDays, type RecordData } from "@/lib/extensions/records";
import { MEASURES, summarize, trackers, type Tracker, WEIGHT } from "@/lib/extensions/nutrition/measures";
import { num, type NutritionData, type Row } from "@/lib/extensions/nutrition/model";
import { text } from "../copy";
import { Choices, Field, Select } from "./FoodForm";
import { deviceTime, draftOf, fieldsOf, formats, labelOf, readDraft, type Draft, type Screen } from "./fields";
import { StatusLine } from "./StatusLine";
import { TrendChart } from "./Trend";
import { newBatch, useChanges, useFocusBack, useForm, type Place } from "./use-nutrition";
import styles from "./nutrition.module.css";
type Data = Extract<NutritionData, { view: "measurements" }>;
type Props = { screen: Screen; data: Data; tracker: Tracker };
const placeOf = (tracker: Tracker): Place => (tracker.id === WEIGHT ? "weight" : `measure:${tracker.id}`);
const nameOf = ({ locale }: Screen, { own, measure, fields }: Tracker) => (own ? String(own.data.name) : text(measure?.label ?? fields[0]?.label, locale));
/** The unit of the values as they were logged in a row, or as the whole trend is drawn. */
function unitOf(screen: Screen, tracker: Tracker, row?: Row) {
  if (tracker.own) return String(tracker.own.data.unit ?? "");
  const { unit } = tracker.measure ?? {};
  if (!unit) return tracker.fields[0]?.unit ?? "";
  const option = row ? String(row.data[unit.field]) : tracker.unitOption;
  return text(fieldsOf(screen.manifest, tracker.collection).find((f) => f.name === unit.field)?.optionLabels?.[option ?? ""], screen.locale);
}
/** "66.2 kg", "120/80 mmHg", "18%". */
function amount({ locale }: Screen, values: (number | null)[], unit: string, places = 2) {
  const f = formats(locale), number = values.map((v) => (v === null ? "–" : f.number(v, places))).join("/");
  return unit ? `${number}${unit === "%" ? "" : " "}${unit}` : number;
}
const dayOf = (screen: Screen, row: Row) => [formats(screen.locale).shortDay(String(row.data.date)), row.data.time].filter(Boolean).join(", ");
/** The fields of one measure: what other measures keep in the same record is left alone. */
function ownFields(screen: Screen, { collection, measure }: Tracker) {
  const all = screen.manifest.collections.find((c) => c.id === collection);
  const others = new Set((all?.measures ?? []).filter((m) => m.id !== measure?.id).flatMap((m) => m.fields));
  return (all?.fields ?? []).filter((f) => f.name !== "measure" && !others.has(f.name));
}
/** The fields of a reading as inputs, with messages for what can't be saved. */
function Inputs({ screen, tracker, fields, draft, problems, set, today, focus }: { screen: Screen; tracker: Tracker; fields: ExtensionField[]; draft: Draft; problems: Record<string, string>; set: (name: string, value: string) => void; today: string; focus?: boolean }) {
  const { copy, locale } = screen;
  const f = formats(locale), latest = tracker.rows[0];
  return fields.map((field) => {
    const label = tracker.own && field.name === "value" ? nameOf(screen, tracker) : text(field.label, locale), value = draft[field.name] ?? "", onChange = (v: string) => set(field.name, v), problem = problems[field.name];
    if (field.type === "enum") return <Select key={field.name} label={label} value={value} problem={problem} onChange={onChange} optional={field.required ? undefined : copy("optional", "可不填", "任意")} placeholder={field.required ? undefined : copy("Choose…", "请选择…", "選択…")} options={(field.options ?? []).map((o) => ({ value: o, label: text(field.optionLabels?.[o], locale) || o }))} />;
    if (field.type === "date") return <Field key={field.name} type="date" required max={today} label={label} value={value} problem={problem} onChange={onChange} />;
    if (field.format === "time") return <Field key={field.name} type="time" required={field.required} label={label} value={value} problem={problem} onChange={onChange} />;
    const main = tracker.fields.includes(field), before = main && latest ? num(latest.data[field.name]) : null;
    return <Field key={field.name} number={main} required={main} autoFocus={focus && field === tracker.fields[0]} label={label} unit={main ? (tracker.own ? unitOf(screen, tracker) || undefined : field.unit) : undefined} value={value} problem={problem} placeholder={before === null ? undefined : f.number(before, 2)} onChange={onChange} />;
  });
}
/** Check a reading. The numbers of its own measure are needed, also where the record can do without them. */
function readReading(screen: Screen, tracker: Tracker, draft: Draft) {
  const { copy } = screen, { data, problems } = readDraft(screen, tracker.collection, draft);
  for (const { name, label } of tracker.fields) if (data[name] === null && !problems[name]) problems[name] = copy(`${text(label, screen.locale)} is needed.`, `请填写${text(label, screen.locale)}。`, `${text(label, screen.locale)}を入力してください。`);
  const [first, second] = tracker.fields;
  if (tracker.measure?.descending && !problems[first.name] && !problems[second.name] && Number(data[first.name]) <= Number(data[second.name])) {
    const [high, low] = [first, second].map((f) => text(f.label, screen.locale));
    problems[first.name] = copy(`${high} should be higher than ${low.toLowerCase()}.`, `${high}应高于${low}。`, `${high}は${low}より高い値にしてください。`);
  }
  return { data, problems };
}
/** Add a reading: its numbers, and a day that is already filled in. */
function AddReading({ screen, data: { today }, tracker, close }: Props & { close: () => void }) {
  const { copy, locale, actions } = screen;
  const [now] = useState(deviceTime);
  const [draft, setDraft] = useState<Draft>({});
  const [problems, setProblems] = useState<Record<string, string>>({});
  const { unit } = tracker.measure ?? {};
  const fields = ownFields(screen, tracker).filter((f) => f.type === "date" || f.type === "enum" || tracker.fields.includes(f) || (f.format === "time" && f.required));
  const ready: Draft = Object.fromEntries(fields.map((f) => [f.name, f.type === "date" ? today : f.format === "time" ? now : f.name === unit?.field ? tracker.unitOption ?? unit.usual?.[locale as "en"] ?? f.options?.[0] ?? "" : ""]));
  const values = { ...ready, ...draft };
  // A try that failed can still go through while the next day is being typed, so each day has its own record.
  const form = useForm(actions, draft, `:${values.date}`);
  const cancel = () => form.leave(close);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const { data, problems: found } = readReading(screen, tracker, values);
    setProblems(found);
    if (Object.keys(found).length) return;
    // One taken today was taken about now. That tells several in a day apart.
    const timed: RecordData = ownFields(screen, tracker).some((f) => f.name === "time") && !data.time && data.date === today ? { time: deviceTime() } : {};
    const row: RecordData = { ...data, ...timed, ...(tracker.own ? { measure: tracker.own.data.key } : {}) };
    const shown = amount(screen, tracker.fields.map((f) => num(row[f.name])), unitOf(screen, tracker, { id: "", data: row })), day = formats(locale).shortDay(String(row.date));
    actions.add(placeOf(tracker), tracker.collection, [row], copy(`${shown} saved for ${day}.`, `已保存${day}的 ${shown}。`, `${day}の ${shown} を保存しました。`),
      { form: form.id, what: copy(`The reading of ${shown}`, `${shown} 这条记录`, `${shown} の記録`), done: form.saved(close) });
  };
  return (
    <form className={styles.inlineForm} data-form={form.id} onSubmit={submit} noValidate onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); cancel(); } }}>
      <Inputs screen={screen} tracker={tracker} fields={fields.sort((a, b) => Number(tracker.fields.includes(b)) - Number(tracker.fields.includes(a)))} draft={values} problems={problems} set={(name, value) => setDraft((d) => ({ ...d, [name]: value }))} today={today} focus />
      <button type="submit" className="om-button om-button-primary">{copy("Save", "保存", "保存")}</button>
      <button type="button" className="om-button om-button-quiet" onClick={cancel}>{copy("Cancel", "取消", "キャンセル")}</button>
    </form>
  );
}
function EditReading({ screen, data: { today }, tracker, row, close }: Props & { row: Row; close: () => void }) {
  const { copy, actions } = screen;
  const fields = ownFields(screen, tracker);
  const [draft, setDraft] = useState<Draft>(() => draftOf(row.data, fields.map((f) => f.name)));
  const [problems, setProblems] = useState<Record<string, string>>({});
  const form = useForm(actions, draft), changes = useChanges(row), day = dayOf(screen, row);
  const cancel = () => form.leave(close);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const { data, problems: found } = readReading(screen, tracker, draft);
    setProblems(found);
    if (Object.keys(found).length) return;
    const changed = changes(data);
    if (!Object.keys(changed).length) return cancel();
    actions.update(placeOf(tracker), tracker.collection, [{ id: row.id, data: changed, before: Object.fromEntries(Object.keys(changed).map((name) => [name, row.data[name] ?? null])) }], copy("Reading updated.", "已更新记录。", "記録を更新しました。"), { what: copy(`the reading of ${day}`, `${day}的记录`, `${day}の記録`), form: form.id, done: form.saved(close) });
  };
  return (
    <form className={styles.inlineForm} data-form={form.id} onSubmit={submit} noValidate onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); cancel(); } }}>
      <Inputs screen={screen} tracker={tracker} fields={fields} draft={draft} problems={problems} set={(name, value) => setDraft((d) => ({ ...d, [name]: value }))} today={today} focus />
      <button type="submit" className="om-button om-button-primary">{copy("Save", "保存", "保存")}</button>
      <button type="button" className="om-button om-button-quiet" onClick={cancel}>{copy("Cancel", "取消", "キャンセル")}</button>
    </form>
  );
}
function ReadingRow({ screen, data, tracker, row }: Props & { row: Row }) {
  const { copy, locale, actions } = screen;
  const [open, setOpen] = useState(false);
  const { ref: opener, back } = useFocusBack();
  const day = dayOf(screen, row), what = copy(`The reading of ${day}`, `${day}的记录`, `${day}の記録`), gone = copy("Reading removed.", "已删除记录。", "記録を削除しました。");
  const all = screen.manifest.collections.find((c) => c.id === tracker.collection);
  const more = ownFields(screen, tracker).filter((f) => !tracker.fields.includes(f) && f.name !== tracker.measure?.unit?.field && f.type !== "date" && f.format !== "time")
    .map((f) => (f.type === "enum" ? text(f.optionLabels?.[String(row.data[f.name])], locale) : String(row.data[f.name] ?? ""))).filter(Boolean).join(" · ");
  const remove = () => {
    // A record can hold another measure's reading as well, which stays.
    const shared = (all?.measures ?? []).some((m) => m.id !== tracker.measure?.id && m.fields.some((name) => num(row.data[name]) !== null));
    if (!shared) return actions.remove(placeOf(tracker), tracker.collection, [row], gone, what);
    const names = tracker.fields.map((f) => f.name);
    actions.update(placeOf(tracker), tracker.collection, [{ id: row.id, data: Object.fromEntries(names.map((n) => [n, null])), before: Object.fromEntries(names.map((n) => [n, row.data[n] ?? null])) }], gone, { what, follow: true });
  };
  return (
    <li className={styles.entry}>
      <div className={styles.entryRow}>
        <button ref={opener} type="button" className={styles.entryMain} aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className={styles.entryName}>{day}</span><span className={styles.sub}>{more}</span><span className={styles.amount}>{amount(screen, tracker.fields.map((f) => num(row.data[f.name])), unitOf(screen, tracker, row))}</span>
        </button>
        <button type="button" data-once="" className={styles.icon} aria-label={copy(`Remove the reading of ${day}`, `删除${day}的记录`, `${day}の記録を削除`)} onClick={remove}><Trash2 size={15} aria-hidden="true" /></button>
      </div>
      {open ? <EditReading screen={screen} data={data} tracker={tracker} row={row} close={() => { setOpen(false); back(); }} /> : null}
    </li>
  );
}
/** How weight moves against the plan, or what is missing to tell. */
function weightSentence({ copy, locale }: Screen, { targets: t, weighDays }: Data) {
  if (!t) return null;
  const f = formats(locale);
  if (t.pace_known <= 0) return copy(`A trend needs 4 weigh-ins spread over two weeks; the last 30 days have ${weighDays}. From one day to the next, water alone can move your weight by a kilo.`, `需要在两周内称重 4 次才能看出趋势，近 30 天有 ${weighDays} 次。每天之间仅水分就可能相差一公斤。`, `傾向を見るには、2週間にわたる4回の記録が必要です（過去30日では${weighDays}回）。日ごとの変化は、水分だけでも1kgほどあります。`);
  // Half the planned change is no longer close to it, but weigh-ins can't show less than about 0.15 kg a week.
  const near = Math.abs(t.pace_kg_week) > 0.05 ? Math.min(0.3, Math.max(0.15, Math.abs(t.pace_kg_week) / 2)) : 0.3;
  // For someone at or under the healthy range, gaining is no slip and losing is not on track, so only eating more is suggested.
  const under = t.weight_now <= t.healthy_min_kg;
  const steady = Math.abs(t.pace_kg_week) < 0.005;
  return [copy(`Over the last 30 days: ${f.signed(t.trend_kg_week, 2)} kg a week.`, `近 30 天：每周 ${f.signed(t.trend_kg_week, 2)} 公斤。`, `過去30日：週 ${f.signed(t.trend_kg_week, 2)} kg。`),
    steady ? copy("Your calorie range aims to keep it steady.", "你的热量范围以保持体重为目标。", "カロリーの範囲は今の体重を保つ設定です。") : copy(`Your calorie range aims for ${f.signed(t.pace_kg_week, 2)}.`, `你的热量范围的目标是每周 ${f.signed(t.pace_kg_week, 2)} 公斤。`, `カロリーの範囲は週 ${f.signed(t.pace_kg_week, 2)} kg を目指しています。`),
    t.pace_gap < (under ? -0.15 : -near) ? copy("That's lower than planned. Eating nearer the top of your range is fine.", "低于计划。可以吃到范围的上限附近。", "計画より低めです。範囲の上のほうまで食べて大丈夫です。")
      : under ? null : t.pace_gap > near ? copy("That's higher than planned. The range adjusts as you keep logging; drinks and cooking oil are easy to miss.", "高于计划。继续记录，范围会随之调整；饮料和烹调油容易漏记。", "計画より高めです。記録を続けると範囲が調整されます。飲み物や調理油は記録から漏れがちです。")
        : copy("That's close to plan.", "与计划接近。", "計画に近いペースです。")].filter(Boolean).join(copy(" ", "", ""));
}
/** Lets the assistant read a measurement, or stops it. The user's own say so themselves, the rest have a setting. */
function Sharing({ screen, data, tracker }: Props) {
  const { copy, actions } = screen;
  const { share } = tracker.measure ?? {};
  if (!hasAssistant(screen.manifest) || (!share && !tracker.own)) return null;
  const on = tracker.own ? tracker.own.data.share === true : data.sharing[`${share!.collection}.${share!.field}`] === true;
  const label = tracker.own ? copy("Share with Alba", "与 Alba 分享", "Alba と共有") : labelOf(screen, share!.collection, share!.field);
  // Another setting can share it for something else, and then it isn't out of reach.
  const still = share?.also?.find((field) => data.sharing[`${share.collection}.${field}`]), also = still && labelOf(screen, share!.collection, still);
  const said = on ? also ? copy(`Alba no longer reads this when you ask about it, but “${also}” is still on in Settings.`, `你询问时，Alba 不再读取这项数据，但设置中的“${also}”仍然开启。`, `質問しても Alba はこの項目を読まなくなりましたが、設定の「${also}」はオンのままです。`)
    : copy("Alba can no longer read this.", "Alba 不再能读取这项数据。", "Alba はこの項目を読めなくなりました。") : copy("Alba can read this when you ask about it.", "你询问时，Alba 可以读取这项数据。", "質問したときに Alba がこの項目を読めます。");
  const what = copy("The sharing choice", "分享设置", "共有の設定");
  const change = () => {
    if (tracker.own) actions.update(placeOf(tracker), MEASURES, [{ id: tracker.own.id, data: { share: !on }, before: { share: on } }], said, { what });
    else actions.save(placeOf(tracker), share!.collection, { [share!.field]: !on }, said, { what, key: `share:${tracker.id}` });
  };
  return <label className={styles.check}><input type="checkbox" checked={on} onChange={change} />{label}</label>;
}
/** One measurement: the newest value, how it has moved, and every reading behind that. */
function Card({ screen, data, tracker, days, start }: Props & { days: number; start: boolean }) {
  const { copy, locale } = screen;
  const f = formats(locale), id = useId();
  const weight = tracker.id === WEIGHT;
  const [adding, setAdding] = useState(start), [editing, setEditing] = useState(false), [all, setAll] = useState(false);
  const { ref: opener, back } = useFocusBack(), { ref: editor, back: toEdit } = useFocusBack();
  const name = nameOf(screen, tracker), unit = unitOf(screen, tracker), from = addDays(data.today, 1 - days);
  const latest = tracker.readings.at(-1), within = tracker.readings.filter((r) => r.date >= from);
  const lines = tracker.fields.map((_, i) => summarize(within, i));
  const low = num(tracker.own?.data.low), high = num(tracker.own?.data.high), goal = weight ? num(data.profile?.goal_weight_kg) : null;
  const show = (values: number[]) => amount(screen, values, unit, tracker.places);
  const each = (pick: (s: NonNullable<(typeof lines)[number]>) => number) => show(lines.map((s) => pick(s!)));
  const inside = within.filter((r) => (low === null || r.values[0] >= low) && (high === null || r.values[0] <= high)).length;
  const target = low !== null && high !== null ? `${f.number(low, 2)}–${amount(screen, [high], unit)}` : low !== null ? copy(`${amount(screen, [low], unit)} or more`, `至少 ${amount(screen, [low], unit)}`, `${amount(screen, [low], unit)}以上`) : high !== null ? copy(`up to ${amount(screen, [high], unit)}`, `不超过 ${amount(screen, [high], unit)}`, `${amount(screen, [high], unit)}まで`) : null;
  const single = lines.length === 1 ? lines[0] : null;
  const facts: [string, string][] = within.length > 1 ? [
    ...(single ? [[copy("Change", "变化", "変化"), `${f.signed(single.change, 2)}${unit === "%" ? "" : " "}${unit}`] as [string, string]] : []),
    ...(single && single.perWeek !== null && !weight ? [[copy("Per week", "每周", "1週間あたり"), `${f.signed(single.perWeek, 2)}${unit === "%" ? "" : " "}${unit}`] as [string, string]] : []),
    [copy("Average", "平均", "平均"), amount(screen, lines.map((s) => s!.average), unit, Math.max(1, tracker.places))], [copy("Lowest", "最低", "最低"), each((s) => s.min)], [copy("Highest", "最高", "最高"), each((s) => s.max)],
  ] : [];
  const sentence = weight ? weightSentence(screen, data) : !target || !within.length ? null
    : within.length === 1 ? copy(`Your target is ${target}. This reading is ${inside ? "inside" : "outside"} it.`, `你的目标是 ${target}。这次${inside ? "在" : "不在"}目标内。`, `目標は ${target} です。この記録は${inside ? "範囲内" : "範囲外"}です。`)
      : copy(`Your target is ${target}. ${inside} of ${within.length} readings were inside it.`, `你的目标是 ${target}。${within.length} 次中有 ${inside} 次在目标内。`, `目標は ${target} です。${within.length}回のうち${inside}回が範囲内でした。`);
  return (
    <section className={styles.card} aria-labelledby={id} data-tour={weight ? "nutrition-weight" : undefined}>
      <div className={styles.titleRow}>
        <h2 id={id} className={styles.title}>{name}</h2>
        {tracker.own && !editing ? <button ref={editor} type="button" className="om-button om-button-quiet" aria-label={copy(`Edit ${name}`, `编辑${name}`, `${name}を編集`)} onClick={() => setEditing(true)}>{copy("Edit", "编辑", "編集")}</button> : null}
      </div>
      {editing ? <MeasureForm screen={screen} own={data.own} row={tracker.own!} readings={tracker.rows.length} close={() => { setEditing(false); toEdit(); }} /> : null}
      {latest ? <p className={styles.bigNumber}><strong>{latest.values.map((v) => f.number(v, tracker.places)).join("/")}</strong> {unit} <span className={styles.sub}>{[f.shortDay(latest.date), latest.time].filter(Boolean).join(", ")}</span></p> : null}
      {sentence ? <p className={styles.sentence}>{sentence}</p> : null}
      {within.length > 1 ? <TrendChart screen={screen} readings={within} names={tracker.fields.map((field) => text(field.label, locale))} show={show} today={data.today} from={from} low={low} high={high} goal={goal ? { value: goal, name: `${copy("Goal", "目标", "目標")} ${f.number(goal, 1)}` } : null}
        label={copy(`${name} from ${show(within[0].values)} on ${f.shortDay(within[0].date)} to ${show(within.at(-1)!.values)} on ${f.shortDay(within.at(-1)!.date)}. Use the arrow keys to go through the readings.`, `${name}：从${f.shortDay(within[0].date)}的 ${show(within[0].values)} 到${f.shortDay(within.at(-1)!.date)}的 ${show(within.at(-1)!.values)}。可用方向键逐条查看。`, `${name}：${f.shortDay(within[0].date)}の ${show(within[0].values)} から${f.shortDay(within.at(-1)!.date)}の ${show(within.at(-1)!.values)} まで。矢印キーで記録を順に見られます。`)} />
        : <p className={styles.quiet}>{!latest ? weight ? copy("No weigh-ins yet. They're optional: meals work without them.", "还没有体重记录。可以不记：不影响饮食记录。", "体重の記録はまだありません。なくても食事は記録できます。") : copy("No readings yet. Two of them draw the first line.", "还没有记录。有两次记录后就会画出曲线。", "まだ記録がありません。2回記録すると線が引かれます。")
          : within.length ? copy("One more reading draws the first line.", "再记录一次就会画出曲线。", "もう1回記録すると線が引かれます。") : copy("Nothing in this period. Choose a longer one above to see older readings.", "这段时间没有记录。可在上方选择更长的时间段查看。", "この期間の記録はありません。上で長い期間を選ぶと、前の記録が見られます。")}</p>}
      {facts.length ? <dl className={styles.stats}>{facts.map(([title, value]) => <div key={title}><dt>{title}</dt><dd>{value}</dd></div>)}</dl> : null}
      {adding ? <AddReading screen={screen} data={data} tracker={tracker} close={() => { setAdding(false); back(); }} /> : null}
      <div className={styles.small}>
        {adding ? null : <button ref={opener} type="button" onClick={() => setAdding(true)}><Plus size={14} aria-hidden="true" />{copy("Add a reading", "添加记录", "記録を追加")}</button>}
        {tracker.rows.length ? <button type="button" aria-expanded={all} onClick={() => setAll(!all)}>{all ? copy("Hide readings", "收起记录", "記録を閉じる") : copy(`See readings (${tracker.rows.length})`, `查看记录（${tracker.rows.length}）`, `記録を見る（${tracker.rows.length}件）`)}</button> : null}
      </div>
      <StatusLine screen={screen} place={placeOf(tracker)} />
      {all && tracker.rows.length ? <ul>{tracker.rows.map((row) => <ReadingRow key={row.id} screen={screen} data={data} tracker={tracker} row={row} />)}</ul> : null}
      <Sharing screen={screen} data={data} tracker={tracker} />
    </section>
  );
}
/** Set up a measurement of one's own, or change it. Its readings are tied to a key, so a new name keeps them. */
function MeasureForm({ screen, own, row, readings = 0, close }: { screen: Screen; own: Row[]; row?: Row; readings?: number; close: (added?: string) => void }) {
  const { copy, actions } = screen;
  const [key] = useState(newBatch);
  const [draft, setDraft] = useState<Draft>(() => draftOf(row?.data, ["name", "unit", "low", "high"]));
  const [share, setShare] = useState(row?.data.share === true);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [sure, setSure] = useState(false);
  const form = useForm(actions, [draft, share]), changes = useChanges({ data: { ...row?.data, share: row?.data.share === true } });
  const set = (name: string) => (value: string) => setDraft((d) => ({ ...d, [name]: value }));
  const cancel = () => form.leave(() => close());
  const ideas: [string, string][] = [
    [copy("Resting heart rate", "静息心率", "安静時心拍数"), copy("bpm", "次/分", "拍/分")], [copy("Sleep", "睡眠", "睡眠"), copy("h", "小时", "時間")], [copy("Steps", "步数", "歩数"), ""],
    [copy("Hips", "臀围", "ヒップ"), "cm"], [copy("Chest", "胸围", "胸囲"), "cm"], [copy("Upper arm", "上臂围", "上腕囲"), "cm"], [copy("Muscle mass", "肌肉量", "筋肉量"), "kg"], [copy("Energy, 1 to 10", "精力（1–10）", "元気度（1〜10）"), ""],
  ];
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const { data, problems: found } = readDraft(screen, MEASURES, { ...draft, name: draft.name.trim() });
    if (!found.name && own.some((r) => r.id !== row?.id && matchText(r.data.name) === matchText(data.name))) found.name = copy("You already have this one.", "已经有这一项了。", "この項目はすでにあります。");
    const [low, high] = [num(data.low), num(data.high)];
    if (!found.high && low !== null && high !== null && low > high) found.high = copy("This should be more than where the target starts.", "应大于目标下限。", "下限より大きい値にしてください。");
    setProblems(found);
    if (Object.keys(found).length) return;
    const name = String(data.name), values = { ...data, share };
    if (!row) return actions.add("measures", MEASURES, [{ key, ...values }], copy(`${name} is ready. Add its first reading.`, `${name}已建好，可以添加第一条记录了。`, `${name}を作成しました。最初の記録を追加できます。`), { form: form.id, what: name, undo: false, done: form.saved(() => close(key)) });
    const changed = changes(values);
    if (!Object.keys(changed).length) return cancel();
    actions.update(`measure:own:${row.data.key}`, MEASURES, [{ id: row.id, data: changed, before: Object.fromEntries(Object.keys(changed).map((field) => [field, row.data[field] ?? null])) }], copy("Saved.", "已保存。", "保存しました。"), { what: name, form: form.id, done: form.saved(() => close()) });
  };
  const optional = copy("optional", "可不填", "任意");
  return (
    <form className={styles.newFood} data-form={form.id} onSubmit={submit} noValidate onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); cancel(); } }}>
      {!row ? <div className={styles.chips}>{ideas.filter(([name]) => !own.some((r) => matchText(r.data.name) === matchText(name))).map(([name, unit]) => <button key={name} type="button" className={styles.chip} data-done={draft.name === name || undefined} onClick={() => setDraft((d) => ({ ...d, name, unit }))}><span>{name}</span></button>)}</div> : null}
      <div className={styles.fields}>
        <Field autoFocus required label={labelOf(screen, MEASURES, "name")} value={draft.name} problem={problems.name} onChange={set("name")} />
        <Field label={labelOf(screen, MEASURES, "unit")} optional={optional} value={draft.unit} problem={problems.unit} onChange={set("unit")} />
        <Field number label={labelOf(screen, MEASURES, "low")} optional={optional} value={draft.low} problem={problems.low} onChange={set("low")} />
        <Field number label={labelOf(screen, MEASURES, "high")} optional={optional} value={draft.high} problem={problems.high} onChange={set("high")} />
      </div>
      {hasAssistant(screen.manifest) ? <label className={styles.check}><input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} />{copy("Share with Alba, so it can answer questions about this", "与 Alba 分享，以便回答相关问题", "Alba と共有して、この項目について質問できるようにする")}</label> : null}
      <div className={styles.actions}>
        <button type="submit" className="om-button om-button-primary">{row ? copy("Save", "保存", "保存") : copy("Start tracking", "开始记录", "記録を始める")}</button>
        <button type="button" className="om-button om-button-quiet" onClick={cancel}>{copy("Cancel", "取消", "キャンセル")}</button>
        {row && !sure ? <button type="button" className={`om-button om-button-quiet ${styles.end}`} onClick={() => setSure(true)}>{copy("Delete…", "删除…", "削除…")}</button> : null}
      </div>
      {row && sure ? <div className={styles.ask} role="group">
        <p className={styles.sentence}>{readings ? copy(`Delete ${row.data.name} and all its readings? This can't be undone.`, `删除${row.data.name}及其全部记录？此操作无法撤销。`, `${row.data.name}とそのすべての記録を削除しますか？ この操作は取り消せません。`) : copy(`Delete ${row.data.name}? This can't be undone.`, `删除${row.data.name}？此操作无法撤销。`, `${row.data.name}を削除しますか？ この操作は取り消せません。`)}</p>
        <div className={styles.actions}>
          <button type="button" data-once="" className="om-button om-button-danger" onClick={() => actions.remove("measures", MEASURES, [row], copy(`${row.data.name} deleted.`, `已删除${row.data.name}。`, `${row.data.name}を削除しました。`), String(row.data.name), false)}>{copy("Delete", "删除", "削除")}</button>
          <button type="button" autoFocus className="om-button om-button-secondary" onClick={() => setSure(false)}>{copy("Keep it", "保留", "残す")}</button>
        </div>
      </div> : null}
    </form>
  );
}
const PERIODS = [30, 90, 365] as const;
/** Weight, health readings and whatever else someone wants to follow, each with its trend. */
export function Measurements({ screen, data }: { screen: Screen; data: Data }) {
  const { copy, actions } = screen;
  const [days, setDays] = useState<number>(90);
  // The ones picked below, which open with their form.
  const [picked, setPicked] = useState<string[]>([]);
  const pick = (id: string) => setPicked((ids) => [...ids, id]);
  // One that was shown stays, also without readings: its form can be half filled in, and its messages are in it.
  const [kept, setKept] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);
  const { ref: opener, back } = useFocusBack();
  const all = trackers(screen.manifest, data.readings, data.own);
  const shown = all.filter((t) => t.id === WEIGHT || t.own || t.rows.length || picked.includes(t.id) || kept.includes(t.id) || actions.failures.some((f) => f.place === placeOf(t))), rest = all.filter((t) => !shown.includes(t));
  if (shown.some((t) => !kept.includes(t.id))) setKept(shown.map((t) => t.id));
  return (
    <div className={styles.root}>
      <div className={styles.titleRow}>
        <Choices label={copy("Period", "时间段", "期間")} value={String(days)} onChange={(v) => setDays(Number(v))} options={PERIODS.map((n) => ({ value: String(n), label: n === 30 ? copy("30 days", "30 天", "30日") : n === 90 ? copy("3 months", "3 个月", "3か月") : copy("1 year", "1 年", "1年") }))} />
        <div className={styles.small} role="group" aria-label={copy("Track something else", "记录其他项目", "ほかの項目を記録")}>
          {rest.map((t) => <button key={t.id} type="button" onClick={() => pick(t.id)}><Plus size={14} aria-hidden="true" />{nameOf(screen, t)}</button>)}
          <button ref={opener} type="button" aria-expanded={creating} onClick={() => setCreating(true)}><Plus size={14} aria-hidden="true" />{copy("Something of your own", "自定义项目", "自分で決めた項目")}</button>
        </div>
      </div>
      <StatusLine screen={screen} place="measures" />
      {creating ? <section className={styles.card} aria-label={copy("A measurement of your own", "自定义项目", "自分で決めた項目")}>
        <div><h2 className={styles.title}>{copy("What do you want to follow?", "你想记录什么？", "何を記録しますか？")}</h2>
          <p className={styles.sub}>{copy("Anything with a number: pick an idea or type your own. A target is drawn on its chart.", "任何能用数字表示的内容：选一个，或自己输入。设置目标后会画在图表上。", "数字で表せるものなら何でも。候補から選ぶか、自分で入力してください。目標はグラフに表示されます。")}</p></div>
        <MeasureForm screen={screen} own={data.own} close={(added) => { setCreating(false); if (added) pick(`own:${added}`); else back(); }} />
      </section> : null}
      <div className={styles.halves}>
        {shown.map((tracker) => <Card key={tracker.id} screen={screen} data={data} tracker={tracker} days={days} start={picked.includes(tracker.id)} />)}
      </div>
    </div>
  );
}
