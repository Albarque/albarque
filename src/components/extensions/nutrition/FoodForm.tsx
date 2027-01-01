"use client";
import { useId, useState, type FormEvent, type ReactNode } from "react";
import type { RecordData } from "@/lib/extensions/records";
import { foodKey, isEstimate, kcalFromMacros, KJ_PER_KCAL, NUTRIENTS, num, saltFromSodium, scaleFood, tidyAmount, type Nutrient, type Row } from "@/lib/extensions/nutrition/model";
import { draftOf, fieldOf, foodValues, formats, labelOf, readDraft, readNumber, type Draft, type Screen } from "./fields";
import { useChanges, useForm } from "./use-nutrition";
import styles from "./nutrition.module.css";
const EXTRA = ["protein_g", "fat_g", "carbs_g", "fibre_g", "salt_g"] as const;
const AMOUNTS = ["grams", ...NUTRIENTS] as const;
/** The form that is being saved, and what closes it once that has worked. */
export type Saving = { form: string; done: () => void };
/** A labelled input with its unit and, when there is one, what is wrong with it. */
export function Field({ label, unit, value, onChange, problem, optional, placeholder, list, type = "text", number, required, autoFocus, max }: {
  label: string; unit?: string; value: string; onChange: (value: string) => void; problem?: string; optional?: string; placeholder?: string;
  list?: string; type?: "text" | "date" | "time"; number?: boolean; required?: boolean; autoFocus?: boolean; max?: string;
}) {
  const id = useId();
  return (
    <div className={styles.field}>
      <label htmlFor={id}>{label}{optional ? <span className={styles.optional}> {optional}</span> : null}</label>
      <span className={styles.inputWrap}>
        <input id={id} type={type} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} list={list} max={max} autoFocus={autoFocus}
          inputMode={number ? "decimal" : undefined} autoComplete="off" required={required} aria-invalid={problem ? true : undefined} aria-describedby={problem ? `${id}-problem` : undefined} />
        {unit ? <span className={styles.unit} aria-hidden="true">{unit}</span> : null}
      </span>
      {problem ? <span id={`${id}-problem`} className={styles.problem}>{problem}</span> : null}
    </div>
  );
}
export function Choices<T extends string>({ label, options, value, onChange }: { label: string; options: { value: T; label: ReactNode }[]; value: T | null; onChange: (value: T) => void }) {
  return (
    <div className={styles.choices} role="group" aria-label={label}>
      {options.map((o) => <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>{o.label}</button>)}
    </div>
  );
}
function Nutrients({ screen, collection, draft, problems, set, names = EXTRA }: { screen: Screen; collection: string; draft: Draft; problems: Record<string, string>; set: (name: string, value: string) => void; names?: readonly Nutrient[] }) {
  return names.map((name) => <Field key={name} number label={labelOf(screen, collection, name)} unit={name === "kcal" ? "kcal" : "g"} value={draft[name] ?? ""} problem={problems[name]} onChange={(v) => set(name, v)} />);
}
/** The numbers of a food as typed; null where there is none. */
const readAmounts = (draft: Draft): RecordData => Object.fromEntries(AMOUNTS.map((name) => [name, readNumber(draft[name]) ?? null]));
/**
 * Edit a saved food in place. The portion buttons change every value together, so correcting "I had
 * half of that" is one click. Typing an amount rescales the values nobody retyped; clearing it, on the
 * way to another number or for good, puts them back.
 */
export function FoodEditor({ screen, collection, row, title, extra, onSave, onCancel, onRemove }: {
  screen: Screen; collection: string; row: Row; title: "item" | "name";
  /** More fields to edit, such as the day and the time. */
  extra?: readonly ("date" | "meal_time" | "serving")[];
  onSave: (data: RecordData, before: RecordData, saving: Saving) => void; onCancel: () => void; onRemove?: () => void;
}) {
  const { copy, actions } = screen;
  const names = [title, ...(extra ?? []), ...AMOUNTS];
  const [draft, setDraft] = useState<Draft>(() => draftOf(row.data, names));
  /** The fields show `base` times `factor`. `portion` is the factor of the last button, `amount` says the amount was typed since, and `typed` which values were. */
  const [scale, setScale] = useState({ base: readAmounts(draftOf(row.data, AMOUNTS)), factor: 1, portion: 1, amount: false, typed: [] as string[] });
  const [corrected, setCorrected] = useState(false);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const form = useForm(actions, draft), changes = useChanges(row);
  const cancel = () => form.leave(onCancel);
  const set = (name: string, value: string) => setDraft((d) => ({ ...d, [name]: value }));
  const setNutrient = (name: string, raw: string) => {
    const value = readNumber(raw) ?? null;
    set(name, raw);
    if (name === "kcal") setCorrected(true);
    setScale((s) => ({ ...s, base: { ...s.base, [name]: value === null ? null : value / s.factor }, typed: [...new Set([...s.typed, name])] }));
  };
  const setGrams = (raw: string) => {
    const typed = readNumber(raw), grams = typed && typed > 0 ? typed : null;
    const own = num(row.data.grams) ? num(scale.base.grams) : null;
    // Without an amount of its own there is nothing to compare with: the values are for whatever is typed.
    if (!own) { set("grams", raw); setScale((s) => ({ ...s, base: { ...s.base, grams: grams === null ? null : grams / s.factor } })); return; }
    const factor = grams === null ? scale.portion : grams / own;
    const next = draftOf(scaleFood(scale.base, factor), NUTRIENTS);
    const kept = Object.fromEntries(scale.typed.map((name) => [name, draft[name]]));
    const shown = { ...draft, ...next, ...kept, grams: raw };
    setDraft(shown);
    const values = readAmounts(shown);
    setScale({ ...scale, factor, amount: grams !== null, base: { ...scale.base, ...Object.fromEntries(scale.typed.map((name) => { const value = num(values[name]); return [name, value === null ? null : value / factor]; })) } });
  };
  /** "This amount" is what the fields say, so a typed amount counts. From here on typed values follow the amount too. */
  const pickPortion = (portion: number) => {
    const base = scale.amount ? readAmounts(draft) : scale.base;
    const next = draftOf(scaleFood(base, portion), AMOUNTS);
    setDraft({ ...draft, ...Object.fromEntries(Object.entries(next).filter(([name]) => num(base[name]) !== null)) });
    setScale({ base, factor: portion, portion, amount: false, typed: [] });
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const { data, problems: found } = readDraft(screen, collection, draft);
    setProblems(found);
    if (Object.keys(found).length) return;
    const changed = changes(data);
    if (!Object.keys(changed).length) { cancel(); return; }
    // Calories someone typed over an estimate are no longer one.
    if (corrected && "kcal" in changed && isEstimate(row.data) && fieldOf(screen.manifest, collection, "confidence")) changed.confidence = "high";
    if (changed.meal_time) changed.meal_zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    else if ("meal_time" in changed) changed.meal_zone = null;
    onSave(changed, Object.fromEntries(Object.keys(changed).map((name) => [name, row.data[name] ?? null])), { form: form.id, done: form.saved(onCancel) });
  };
  return (
    <form className={styles.editor} data-form={form.id} onSubmit={submit} noValidate onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); cancel(); } }}>
      <div className={styles.portions} role="group" aria-label={copy("Portion", "份量", "量")}>
        {([[0.5, "½"], [1, "1"], [1.5, "1½"], [2, "2"]] as const).map(([factor, label]) => (
          <button key={factor} type="button" onClick={() => pickPortion(factor)} aria-label={copy(`${label} times this amount`, `此份量的 ${label} 倍`, `この量の${label}倍`)}>×{label}</button>
        ))}
        <span className={styles.hint}>{copy("Changes every value together", "所有数值一起调整", "すべての値がまとめて変わります")}</span>
      </div>
      <div className={styles.fields}>
        <Field autoFocus required label={labelOf(screen, collection, title)} value={draft[title]} problem={problems[title]} onChange={(v) => set(title, v)} />
        {extra?.includes("serving") ? <Field label={labelOf(screen, collection, "serving")} placeholder={copy("1 bowl", "1 碗", "1杯")} value={draft.serving} problem={problems.serving} onChange={(v) => set("serving", v)} /> : null}
        <Field number label={labelOf(screen, collection, "grams")} unit="g" value={draft.grams} problem={problems.grams} onChange={setGrams} />
        <Nutrients screen={screen} collection={collection} draft={draft} problems={problems} set={setNutrient} names={NUTRIENTS} />
        {extra?.includes("date") ? <Field type="date" max={screen.today} label={labelOf(screen, collection, "date")} value={draft.date} problem={problems.date} onChange={(v) => set("date", v)} /> : null}
        {extra?.includes("meal_time") ? <Field type="time" label={copy("Time", "时间", "時刻")} optional={copy("optional", "可不填", "任意")} value={draft.meal_time} problem={problems.meal_time} onChange={(v) => set("meal_time", v)} /> : null}
      </div>
      <div className={styles.actions}>
        <button type="submit" className="om-button om-button-primary" aria-disabled={actions.busy(`update:${row.id}`) || undefined}>{copy("Save", "保存", "保存")}</button>
        <button type="button" className="om-button om-button-quiet" onClick={cancel}>{copy("Cancel", "取消", "キャンセル")}</button>
        {onRemove ? <button type="button" className={`om-button om-button-quiet ${styles.end}`} onClick={onRemove}>{copy("Delete", "删除", "削除")}</button> : null}
      </div>
    </form>
  );
}
export function Select({ label, value, options, onChange, problem, optional, placeholder }: {
  label: string; value: string; options: { value: string; label: string }[]; onChange: (value: string) => void; problem?: string; optional?: string; placeholder?: string;
}) {
  const id = useId();
  return (
    <div className={styles.field}>
      <label htmlFor={id}>{label}{optional ? <span className={styles.optional}> {optional}</span> : null}</label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={problem ? true : undefined} aria-describedby={problem ? `${id}-problem` : undefined}>
        {placeholder ? <option value="" disabled={!optional}>{placeholder}</option> : null}
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      {problem ? <span id={`${id}-problem`} className={styles.problem}>{problem}</span> : null}
    </div>
  );
}
type Mode = "known" | "label" | "guess";
/** Rough sizes for a food whose calories nobody knows. They are stored as low confidence. */
const SIZES = [["small", 150], ["medium", 350], ["large", 600], ["huge", 900]] as const;
/**
 * A food that isn't in any list yet: from its known values, from a label per 100 g, or as a rough
 * guess by size. `onAdd` gets the values, and whether to keep it as a usual food. Once that has worked,
 * `onSaved` closes the form, or `onCancel` when there is none.
 */
export function NewFood({ screen, name, grams = null, submit, guess = true, keep, taken, onAdd, onCancel, onSaved = onCancel }: {
  screen: Screen; name: string; submit: string;
  /** The weight already typed with the name. */
  grams?: number | null; guess?: boolean; keep?: boolean;
  /** Names already in use, as `foodKey`s, where two of the same would be confusing. */
  taken?: Set<string>;
  onAdd: (food: RecordData, keep: boolean, saving: Saving) => void; onCancel: () => void; onSaved?: () => void;
}) {
  const { copy, locale, actions } = screen;
  const f = formats(locale);
  // Chinese labels give energy in kilojoules and sodium instead of salt.
  const chinese = locale === "zh-CN";
  const [mode, setMode] = useState<Mode>("known");
  const [draft, setDraft] = useState<Draft>({ item: name, grams: grams === null ? "" : String(grams), per: "100", kcal: "", sodium: "", ...draftOf(undefined, EXTRA) });
  const [energy, setEnergy] = useState<"kcal" | "kJ">(chinese ? "kJ" : "kcal");
  const [salt, setSalt] = useState<"salt" | "sodium">(locale === "ja" ? "salt" : chinese ? "sodium" : "salt");
  const [size, setSize] = useState<(typeof SIZES)[number][0] | null>(null);
  const [kept, setKept] = useState(false);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const form = useForm(actions, [draft, mode, energy, salt, size, kept]);
  const cancel = () => form.leave(onCancel);
  const set = (field: string, value: string) => setDraft((d) => ({ ...d, [field]: value }));
  const value = (field: string) => readNumber(draft[field]) ?? null;
  const fromMacros = kcalFromMacros(value("protein_g"), value("fat_g"), value("carbs_g"));
  /** The food as it would be saved, before it is checked. */
  const food = (): RecordData => {
    const item = draft.item.trim();
    if (mode === "guess") return { item, kcal: SIZES.find(([s]) => s === size)?.[1] ?? null, source: "manual", confidence: "low" };
    const label = mode === "label";
    const kcal = value("kcal");
    const sodium = value("sodium");
    const values: RecordData = {
      grams: label ? value("per") : value("grams"), kcal: kcal === null ? fromMacros : label && energy === "kJ" ? Math.round((kcal / KJ_PER_KCAL) * 10) / 10 : kcal,
      ...Object.fromEntries(EXTRA.map((n) => [n, value(n)])),
      ...(label && salt === "sodium" ? { salt_g: sodium === null ? null : saltFromSodium(sodium) } : {}),
    };
    const [per, eaten] = [value("per"), value("grams")];
    const scaled = label && per && eaten ? { ...scaleFood(values, eaten / per), grams: tidyAmount("grams", eaten) } : values;
    return { item, ...scaled, source: label ? "label" : "manual", ...(label ? { confidence: "high" } : {}) };
  };
  const preview = food();
  const submitForm = (event: FormEvent) => {
    event.preventDefault();
    // What was typed first, then the food it makes. Sodium takes the place of salt, and isn't a field of the food itself.
    const sodium = mode === "label" && salt === "sodium";
    const typed = readDraft(screen, "food_entries", { item: draft.item, ...(mode === "guess" ? {} : { ...Object.fromEntries(["grams", ...EXTRA].filter((n) => !sodium || n !== "salt_g").map((n) => [n, draft[n]])) }) }).problems;
    const next = { ...typed };
    if (sodium && readNumber(draft.sodium) === undefined) next.salt_g = copy("Sodium should be a number.", "钠应为数字。", "ナトリウムは数字で入力してください。");
    if (taken?.has(foodKey(draft.item))) next.item = copy("You already have this one. Change it in the list, or add a detail such as “large”.", "已有这种食物。请在列表中修改，或加上“大份”等说明。", "すでに登録されています。一覧で変更するか、「大」などの説明を付けてください。");
    const bad = copy("Use a number above 0.", "请填写大于 0 的数字。", "0より大きい数字を入力してください。");
    if (mode === "label") for (const field of ["per", "grams"]) if (!((readNumber(draft[field]) ?? 0) > 0)) next[field] = bad;
    if (mode === "guess") { if (!size) next.size = copy("Choose a size.", "请选择份量。", "量を選んでください。"); }
    else if (preview.kcal === null || readNumber(draft.kcal) === undefined) next.kcal = copy("Add the calories, or the protein, fat and carbs.", "请填写热量，或填写蛋白质、脂肪和碳水。", "カロリー、またはたんぱく質・脂質・炭水化物を入力してください。");
    const checked = readDraft(screen, "food_entries", draftOf(preview, Object.keys(preview)));
    for (const [field, problem] of Object.entries(checked.problems)) next[field] ??= problem;
    setProblems(next);
    if (!Object.keys(next).length) onAdd(preview, kept, { form: form.id, done: form.saved(onSaved) });
  };
  const eaten = num(preview.grams);
  const optional = copy("optional", "可不填", "任意");
  return (
    <form className={styles.newFood} data-form={form.id} onSubmit={submitForm} noValidate onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); cancel(); } }}>
      <Field autoFocus required label={copy("What was it?", "吃了什么？", "何を食べましたか？")} value={draft.item} problem={problems.item} onChange={(v) => set("item", v)} />
      <Choices label={copy("How to add it", "添加方式", "入力方法")} value={mode} onChange={(m) => { setMode(m); setProblems({}); }} options={[
        { value: "known", label: copy("I know the calories", "知道热量", "カロリーがわかる") },
        { value: "label", label: copy("From a label", "看营养标签", "成分表示から") },
        ...(guess ? [{ value: "guess" as const, label: copy("Rough guess", "大概估算", "だいたいの量") }] : []),
      ]} />
      {mode === "guess" ? <>
        <Choices label={copy("How much was it?", "大概吃了多少？", "どれくらいの量でしたか？")} value={size} onChange={setSize} options={SIZES.map(([s, kcal]) => ({
          value: s, label: <><strong>{s === "small" ? copy("Small", "少", "少なめ") : s === "medium" ? copy("Medium", "中", "ふつう") : s === "large" ? copy("Large", "多", "多め") : copy("Very large", "很多", "とても多い")}</strong><span>{f.kcal(kcal, true)}</span></>,
        }))} />
        {problems.size ? <p className={styles.problem}>{problems.size}</p> : null}
        <p className={styles.hint}>{copy("Small is like a biscuit or a banana with yoghurt; medium a sandwich; large a full dinner plate. It's kept as a rough guess and marked with ≈. You can correct it later.", "“少”约等于一份小点心或香蕉配酸奶，“中”约等于一个三明治，“多”约等于满满一盘正餐。会以粗略估算保存，并标上 ≈，之后可以修改。", "「少なめ」は軽いおやつやバナナとヨーグルト、「ふつう」はサンドイッチ、「多め」は夕食1皿くらいです。おおよその値として ≈ を付けて保存し、後から直せます。")}</p>
      </> : <>
        {mode === "label" ? <div className={styles.fields}>
          <Field number label={copy("Label values are for", "标签数值对应", "表示の基準量")} unit="g" value={draft.per} problem={problems.per} onChange={(v) => set("per", v)} />
          <Field number required label={copy("I ate", "我吃了", "食べた量")} unit="g" value={draft.grams} problem={problems.grams} onChange={(v) => set("grams", v)} />
        </div> : null}
        <div className={styles.fields}>
          <div className={styles.withUnit}>
            <Field number label={mode === "label" ? copy("Energy", "能量", "エネルギー") : labelOf(screen, "food_entries", "kcal")} unit={mode === "label" ? undefined : "kcal"} value={draft.kcal} problem={problems.kcal}
              placeholder={fromMacros !== null && !draft.kcal ? copy(`${f.number(fromMacros)} from the rest`, `按其他数值为 ${f.number(fromMacros)}`, `他の値から ${f.number(fromMacros)}`) : undefined} onChange={(v) => set("kcal", v)} />
            {mode === "label" ? <Choices label={copy("Energy unit", "能量单位", "エネルギーの単位")} value={energy} onChange={setEnergy} options={[{ value: "kcal", label: "kcal" }, { value: "kJ", label: "kJ" }]} /> : null}
          </div>
          {mode === "known" ? <Field number label={labelOf(screen, "food_entries", "grams")} optional={optional} unit="g" value={draft.grams} problem={problems.grams} onChange={(v) => set("grams", v)} /> : null}
        </div>
        <details className={styles.more} open={mode === "label" ? true : undefined}>
          <summary>{copy("Protein, fat, carbs, fibre and salt", "蛋白质、脂肪、碳水、膳食纤维和盐", "たんぱく質・脂質・炭水化物・食物繊維・塩分")} <span className={styles.optional}>{optional}</span></summary>
          <div className={styles.fields}>
            <Nutrients screen={screen} collection="food_entries" draft={draft} problems={problems} set={set} names={mode === "label" && salt === "sodium" ? EXTRA.slice(0, 4) : EXTRA} />
            {mode === "label" && salt === "sodium" ? <Field number label={copy("Sodium", "钠", "ナトリウム")} unit="mg" value={draft.sodium} problem={problems.salt_g} onChange={(v) => set("sodium", v)} /> : null}
          </div>
          {mode === "label" ? <Choices label={copy("Salt or sodium", "盐或钠", "食塩相当量またはナトリウム")} value={salt} onChange={setSalt} options={[{ value: "salt", label: copy("Label shows salt", "标签标的是盐", "食塩相当量の表示") }, { value: "sodium", label: copy("Label shows sodium", "标签标的是钠", "ナトリウムの表示") }]} /> : null}
        </details>
        {mode === "label" && eaten && num(preview.kcal) !== null && draft.grams ? <p className={styles.preview} role="status">{f.grams(eaten)} = <strong>{f.kcal(num(preview.kcal)!)}</strong>{num(preview.protein_g) !== null ? ` · ${labelOf(screen, "food_entries", "protein_g")} ${f.grams(num(preview.protein_g)!)}` : ""}</p> : null}
      </>}
      <div className={styles.actions}>
        <button type="submit" className="om-button om-button-primary" aria-disabled={actions.busy(form.id) || undefined}>{submit}</button>
        <button type="button" className="om-button om-button-quiet" onClick={cancel}>{copy("Cancel", "取消", "キャンセル")}</button>
        {keep ? <label className={`${styles.check} ${styles.end}`}><input type="checkbox" checked={kept} onChange={(e) => setKept(e.target.checked)} />{copy("Keep as a usual food", "保存为常吃食物", "いつもの食品に保存")}</label> : null}
      </div>
    </form>
  );
}
/** A food entry as a usual food: named, with its amount and values. */
export const asUsualFood = (food: RecordData): RecordData => ({ name: String(food.item), ...foodValues(food) });
