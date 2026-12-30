"use client";
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { Droplets, Dumbbell, Scale, Trash2 } from "lucide-react";
import { num, type NutritionData } from "@/lib/extensions/nutrition/model";
import { text } from "../copy";
import { Choices, Field } from "./FoodForm";
import { fieldOf, formats, labelOf, readDraft, type Screen } from "./fields";
import { StatusLine } from "./StatusLine";
import { useFocusBack, useForm } from "./use-nutrition";
import styles from "./nutrition.module.css";
type Today = Extract<NutritionData, { view: "today" }>;
/** `day` is where new records go: the day someone asked for, which can still be loading. */
type Props = { screen: Screen; data: Today; day: string };
function Extra({ icon, title, value, children }: { icon: ReactNode; title: string; value: ReactNode; children: ReactNode }) {
  const id = useId();
  return <section className={styles.extra} aria-labelledby={id}><header>{icon}<h2 id={id}>{title}</h2><span className={styles.extraValue}>{value}</span></header>{children}</section>;
}
function Water({ screen, data, day }: Props) {
  const { copy, locale, actions } = screen;
  const f = formats(locale);
  const total = data.water.reduce((a, r) => a + (num(r.data.ml) ?? 0), 0);
  const last = data.water[0];
  const drink = (ml: unknown) => copy(`${f.number(Number(ml))} ml of water`, `${f.number(Number(ml))} 毫升水`, `水 ${f.number(Number(ml))} ml`);
  const add = (ml: number) => actions.add("water", "water", [{ date: day, ml }], copy(`${f.number(ml)} ml added.`, `已添加 ${f.number(ml)} 毫升。`, `${f.number(ml)} ml を追加しました。`), { key: `water:${ml}`, what: drink(ml), on: day });
  return (
    <Extra icon={<Droplets size={16} aria-hidden="true" />} title={text(screen.manifest.collections.find((c) => c.id === "water")?.label, locale)}
      value={<><strong>{f.number(total)} ml</strong>{data.waterGoal ? <span className={styles.sub}> / {copy(`about ${f.number(data.waterGoal)}`, `约 ${f.number(data.waterGoal)}`, `約 ${f.number(data.waterGoal)}`)}</span> : null}</>}>
      <div className={styles.small}>
        {[150, 250, 500].map((ml) => <button key={ml} type="button" aria-disabled={actions.busy(`water:${ml}`) || undefined} onClick={() => { if (!actions.busy(`water:${ml}`)) add(ml); }}>+{f.number(ml)} ml</button>)}
        {last ? <button type="button" data-once="" className={styles.link} onClick={() => actions.remove("water", "water", [last], copy(`${f.number(Number(last.data.ml))} ml removed.`, `已删除 ${f.number(Number(last.data.ml))} 毫升。`, `${f.number(Number(last.data.ml))} ml を削除しました。`), drink(last.data.ml))}>{copy("Remove last", "删除上一条", "直前を削除")}</button> : null}
      </div>
      <StatusLine screen={screen} place="water" />
    </Extra>
  );
}
function Weight({ screen, data, day }: Props) {
  const { copy, locale } = screen;
  const f = formats(locale);
  const [open, setOpen] = useState(false);
  const { ref: opener, back } = useFocusBack();
  const { weight } = data;
  return (
    <Extra icon={<Scale size={16} aria-hidden="true" />} title={copy("Weight", "体重", "体重")}
      value={weight ? <><strong>{f.number(weight.kg, 1)} kg</strong><span className={styles.sub}> {weight.date === data.date ? "" : f.shortDay(weight.date)}</span></> : <span className={styles.sub}>{copy("Not logged", "未记录", "未記録")}</span>}>
      {open ? <WeighIn screen={screen} date={day} on={day} last={weight?.kg ?? null} close={() => { setOpen(false); back(); }} /> : <div className={styles.small}><button ref={opener} type="button" onClick={() => setOpen(true)}>{copy("Log weight", "记录体重", "体重を記録")}</button></div>}
      <StatusLine screen={screen} place="weight" />
    </Extra>
  );
}
/** A weigh-in: the number, and a day that is already filled in. A day picked here holds for one weigh-in. */
export function WeighIn({ screen, date, last, close, pickDay, on }: { screen: Screen; date: string; last: number | null; close?: () => void; pickDay?: boolean; on?: string }) {
  const { copy, locale, actions } = screen;
  const f = formats(locale);
  const [draft, setDraft] = useState<{ weight_kg: string; date?: string }>({ weight_kg: "" });
  const [problems, setProblems] = useState<Record<string, string>>({});
  // On Goals this form never closes, so each day has its own record.
  const form = useForm(actions, draft, `:${draft.date ?? date}`);
  const cancel = close ? () => form.leave(close) : undefined;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const { data, problems: found } = readDraft(screen, "body_stats", { date, ...draft });
    setProblems(found);
    if (Object.keys(found).length) return;
    const kg = `${f.number(Number(data.weight_kg), 1)} kg`;
    actions.add("weight", "body_stats", [data], copy(`${f.number(Number(data.weight_kg), 1)} kg saved for ${f.shortDay(String(data.date))}.`, `已保存${f.shortDay(String(data.date))}的体重 ${f.number(Number(data.weight_kg), 1)} 公斤。`, `${f.shortDay(String(data.date))}の体重 ${f.number(Number(data.weight_kg), 1)} kg を保存しました。`),
      { form: form.id, what: copy(`The weight of ${kg}`, `体重 ${kg}`, `体重 ${kg}`), on, done: form.saved(() => { setDraft({ weight_kg: "" }); close?.(); }) });
  };
  return (
    <form className={styles.inlineForm} data-form={form.id} onSubmit={submit} noValidate onKeyDown={(e) => { if (e.key === "Escape" && cancel) { e.stopPropagation(); cancel(); } }}>
      <Field number required autoFocus={Boolean(close)} label={labelOf(screen, "body_stats", "weight_kg")} unit="kg" value={draft.weight_kg} problem={problems.weight_kg} placeholder={last ? f.number(last, 1) : undefined} onChange={(v) => setDraft((d) => ({ ...d, weight_kg: v }))} />
      {pickDay ? <Field type="date" required label={labelOf(screen, "body_stats", "date")} max={date} value={draft.date ?? date} problem={problems.date} onChange={(v) => setDraft((d) => ({ ...d, date: v }))} /> : null}
      <button type="submit" className="om-button om-button-primary">{copy("Save", "保存", "保存")}</button>
      {cancel ? <button type="button" className="om-button om-button-quiet" onClick={cancel}>{copy("Cancel", "取消", "キャンセル")}</button> : null}
    </form>
  );
}
function Exercise({ screen, data, day }: Props) {
  const { copy, locale, actions } = screen;
  const f = formats(locale);
  const [open, setOpen] = useState(false);
  const { ref: opener, back } = useFocusBack();
  const minutes = data.exercise.reduce((a, r) => a + (num(r.data.minutes) ?? 0), 0);
  const intensity = fieldOf(screen.manifest, "exercise", "intensity");
  return (
    <Extra icon={<Dumbbell size={16} aria-hidden="true" />} title={text(screen.manifest.collections.find((c) => c.id === "exercise")?.label, locale)}
      value={minutes ? <strong>{copy(`${f.number(minutes)} min`, `${f.number(minutes)} 分钟`, `${f.number(minutes)}分`)}</strong> : <span className={styles.sub}>{copy("None logged", "未记录", "未記録")}</span>}>
      {data.exercise.length ? <ul className={styles.plain}>{data.exercise.map((r) => (
        <li key={r.id}><span>{String(r.data.activity)}</span><span className={styles.sub}>{[copy(`${f.number(Number(r.data.minutes))} min`, `${f.number(Number(r.data.minutes))} 分钟`, `${f.number(Number(r.data.minutes))}分`), text(intensity?.optionLabels?.[String(r.data.intensity)], locale)].filter(Boolean).join(" · ")}</span>
          <button type="button" data-once="" className={styles.icon} aria-label={copy(`Remove ${r.data.activity}`, `删除${r.data.activity}`, `${r.data.activity}を削除`)} onClick={() => actions.remove("exercise", "exercise", [r], copy(`${r.data.activity} removed.`, `已删除${r.data.activity}。`, `${r.data.activity}を削除しました。`), String(r.data.activity))}><Trash2 size={15} aria-hidden="true" /></button></li>
      ))}</ul> : null}
      {open ? <ExerciseForm screen={screen} data={data} day={day} close={() => { setOpen(false); back(); }} /> : <div className={styles.small}><button ref={opener} type="button" onClick={() => setOpen(true)}>{copy("Add exercise", "添加运动", "運動を追加")}</button></div>}
      <StatusLine screen={screen} place="exercise" />
    </Extra>
  );
}
function ExerciseForm({ screen, data, day, close }: Props & { close: () => void }) {
  const { copy, locale, actions } = screen;
  const list = useId();
  const field = fieldOf(screen.manifest, "exercise", "intensity");
  const [draft, setDraft] = useState({ activity: "", minutes: "" });
  const [intensity, setIntensity] = useState<string | null>(null);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const form = useForm(actions, [draft, intensity]);
  const cancel = () => form.leave(close);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const { data: values, problems: found } = readDraft(screen, "exercise", draft);
    setProblems(found);
    if (Object.keys(found).length) return;
    actions.add("exercise", "exercise", [{ ...values, intensity, date: day }], copy(`${values.activity} added.`, `已添加${values.activity}。`, `${values.activity}を追加しました。`), { form: form.id, what: String(values.activity), on: day, done: form.saved(close) });
  };
  return (
    <form className={styles.inlineForm} data-form={form.id} onSubmit={submit} noValidate onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); cancel(); } }}>
      <Field autoFocus required label={labelOf(screen, "exercise", "activity")} value={draft.activity} problem={problems.activity} list={list} onChange={(v) => setDraft((d) => ({ ...d, activity: v }))} />
      <datalist id={list}>{data.activities.map((a) => <option key={a} value={a} />)}</datalist>
      <Field number required label={labelOf(screen, "exercise", "minutes")} value={draft.minutes} problem={problems.minutes} onChange={(v) => setDraft((d) => ({ ...d, minutes: v }))} />
      <Choices label={text(field?.label, locale)} value={intensity} onChange={(v) => setIntensity(v === intensity ? null : v)} options={(field?.options ?? []).map((o) => ({ value: o, label: text(field?.optionLabels?.[o], locale) || o }))} />
      <button type="submit" className="om-button om-button-primary">{copy("Add", "添加", "追加")}</button>
      <button type="button" className="om-button om-button-quiet" onClick={cancel}>{copy("Cancel", "取消", "キャンセル")}</button>
    </form>
  );
}
/** Water, exercise and weight: things worth one click, kept out of the way of the food. */
export function DayExtras(props: Props) {
  return <section className={styles.card} aria-label={props.screen.copy("Water, exercise and weight", "饮水、运动和体重", "水分・運動・体重")}><Water {...props} /><Exercise {...props} /><Weight {...props} /></section>;
}
