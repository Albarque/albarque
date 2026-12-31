"use client";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { ChevronDown, Trash2 } from "lucide-react";
import { groupMeals, isEstimate, mealAt, num, sittings, sumFoods, type NutritionData, type Row, type Sitting } from "@/lib/extensions/nutrition/model";
import type { RecordData } from "@/lib/extensions/records";
import { Field, FoodEditor } from "./FoodForm";
import { foodValues, formats, mealLabel, type Screen } from "./fields";
import { StatusLine } from "./StatusLine";
import { useFocusBack, useForm } from "./use-nutrition";
import styles from "./nutrition.module.css";
type Today = Extract<NutritionData, { view: "today" }>;
/** A corrected time also corrects the part of the day that suggestions go by. */
function refile(row: Row, data: RecordData, before: RecordData) {
  const hour = Number(/^(\d{1,2}):/.exec(String(data.meal_time ?? ""))?.[1] ?? NaN);
  const meal = Number.isNaN(hour) ? row.data.meal : mealAt(hour);
  return meal === row.data.meal ? { id: row.id, data, before } : { id: row.id, data: { ...data, meal }, before: { ...before, meal: row.data.meal } };
}
/** One food of a meal. It opens to be corrected in place. */
function Entry({ row, screen, open, setOpen }: { row: Row; screen: Screen; open: boolean; setOpen: (open: boolean) => void }) {
  const { copy, locale, actions } = screen;
  const f = formats(locale);
  const name = String(row.data.item);
  const grams = num(row.data.grams), protein = num(row.data.protein_g);
  const { ref: opener, back } = useFocusBack();
  const close = () => { setOpen(false); back(); };
  const remove = () => { setOpen(false); actions.remove("meals", "food_entries", [row], copy(`${name} removed.`, `已删除${name}。`, `${name}を削除しました。`), name); };
  return (
    <li className={styles.entry} data-fresh={actions.fresh.includes(row.id) || undefined}>
      <div className={styles.entryRow}>
        <button ref={opener} type="button" className={styles.entryMain} aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className={styles.entryName}>{name}</span>
          <span className={styles.sub}>{[grams ? f.grams(grams) : null, protein !== null ? copy(`protein ${f.grams(protein)}`, `蛋白质 ${f.grams(protein)}`, `たんぱく質 ${f.grams(protein)}`) : null].filter(Boolean).join(" · ")}</span>
          <span className={styles.amount}>{f.kcal(num(row.data.kcal) ?? 0, isEstimate(row.data))}</span>
          <ChevronDown size={15} aria-hidden="true" />
        </button>
        <button type="button" data-once="" className={styles.icon} onClick={remove} aria-label={copy(`Remove ${name}`, `删除${name}`, `${name}を削除`)}><Trash2 size={15} aria-hidden="true" /></button>
      </div>
      {open ? <FoodEditor screen={screen} collection="food_entries" row={row} title="item" extra={["date", "meal_time"]} onCancel={close}
        onSave={(data, before, saving) => actions.update("meals", "food_entries", [refile(row, data, before)], copy(`${name} updated.`, `已更新${name}。`, `${name}を更新しました。`),
          // At another time or on another day the row is a new one, so the keyboard goes to the message.
          { what: name, ...saving, follow: "meal_time" in data || "date" in data })} /> : null}
    </li>
  );
}
/** Keep a logged meal as a saved meal, under a name of the user's choosing. */
function SaveMeal({ screen, meal, rows, taken, close }: { screen: Screen; meal: Sitting["meal"]; rows: Row[]; taken: string[]; close: () => void }) {
  const { copy, actions } = screen;
  const label = meal ? mealLabel(screen, meal) : copy("Meal", "套餐", "食事");
  const [name, setName] = useState(() => copy(`Usual ${label.toLowerCase()}`, `常吃的${label}`, `いつもの${label}`));
  const [problem, setProblem] = useState<string>();
  const form = useForm(actions, name);
  /** Names this form has sent. A meal that was only partly saved has one of them already. */
  const tried = useRef(new Set<string>());
  const cancel = () => form.leave(close);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const clean = name.trim();
    if (!clean) return setProblem(copy("Give it a name.", "请填写名称。", "名前を入力してください。"));
    if (clean.length > 120) return setProblem(copy("Keep the name under 120 characters.", "名称不能超过 120 个字符。", "名前は120文字以内にしてください。"));
    if (!tried.current.has(clean.toLowerCase()) && taken.some((t) => t.toLowerCase() === clean.toLowerCase())) return setProblem(copy("There is already a saved meal with this name.", "已有同名的套餐。", "同じ名前の食事セットがあります。"));
    tried.current.add(clean.toLowerCase());
    actions.add("meals", "saved_meals", rows.map((r) => ({ name: clean, item: r.data.item, ...foodValues(r.data) })), copy(`Saved as “${clean}”. It's one click away from now on.`, `已保存为“${clean}”，以后一键即可记录。`, `「${clean}」として保存しました。次からワンクリックで記録できます。`), { what: copy(`“${clean}”`, `“${clean}”`, `「${clean}」`), form: form.id, done: form.saved(close) });
  };
  return (
    <form className={styles.inlineForm} data-form={form.id} onSubmit={submit} noValidate onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); cancel(); } }}>
      <Field autoFocus label={copy("Name for this meal", "套餐名称", "食事セットの名前")} value={name} problem={problem} onChange={setName} />
      <button type="submit" className="om-button om-button-primary">{copy("Save meal", "保存套餐", "セットを保存")}</button>
      <button type="button" className="om-button om-button-quiet" onClick={cancel}>{copy("Cancel", "取消", "キャンセル")}</button>
    </form>
  );
}
export function MealList({ screen, data }: { screen: Screen; data: Today }) {
  const { copy, locale, actions } = screen;
  const f = formats(locale);
  const [open, setOpen] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  // The button is back once the form has closed, so this finds it by the meal it was for.
  const list = useRef<HTMLElement>(null);
  const [closed, setClosed] = useState<{ key: string } | null>(null);
  useEffect(() => { if (closed && document.activeElement === document.body) list.current?.querySelector<HTMLButtonElement>(`[data-save="${closed.key}"]`)?.focus(); }, [closed]);
  const heading = useId();
  const taken = groupMeals(data.savedMeals).map((m) => m.name);
  const isToday = data.date === data.today;
  const groups = sittings(data.entries);
  const labelOf = ({ time, meal }: Sitting) => time ?? (meal ? mealLabel(screen, meal) : copy("Other", "其他", "その他"));
  const copyToday = ({ key, rows, ...group }: Sitting) => {
    const label = group.time ? copy(`The meal at ${group.time}`, `${group.time}的餐食`, `${group.time}の食事`) : labelOf({ key, rows, ...group });
    actions.add("meals", "food_entries", rows.map(({ data: { meal_time: _time, meal_zone: _zone, ...food } }) => { void [_time, _zone]; return { ...food, date: data.today }; }),
      copy(`${label} copied to today.`, `已将${label}复制到今天。`, `${label}を今日にコピーしました。`), { key: `copy:${key}`, what: copy(`The copy of ${label.toLowerCase()}`, `复制的${label}`, `${label}のコピー`) });
  };
  return (
    <section ref={list} className={styles.card} aria-labelledby={heading}>
      <h2 id={heading} className={styles.title}>{isToday ? copy("Meals today", "今天的饮食", "今日の食事") : copy("Meals that day", "当天的饮食", "この日の食事")}</h2>
      <StatusLine screen={screen} place="meals" />
      {groups.length ? groups.map((group) => {
        const { key, meal, rows } = group;
        const label = labelOf(group);
        return (
          <section key={key} className={styles.meal} aria-label={label}>
            <header>
              <h3>{label}</h3><span className={styles.amount}>{f.kcal(sumFoods(rows).sums.kcal, rows.some((r) => isEstimate(r.data)))}</span>
              {saving !== key ? <span className={styles.mealActions}>
                {!isToday ? <button type="button" onClick={() => copyToday(group)}>{copy("Copy to today", "复制到今天", "今日にコピー")}</button> : null}
                {rows.length > 1 ? <button type="button" data-save={key} onClick={() => setSaving(key)}>{copy("Save as a meal", "保存为套餐", "セットとして保存")}</button> : null}
              </span> : null}
            </header>
            {saving === key ? <SaveMeal screen={screen} meal={meal} rows={rows} taken={taken} close={() => { setSaving(null); setClosed({ key }); }} /> : null}
            <ul>{rows.map((row) => <Entry key={row.id} row={row} screen={screen} open={open === row.id} setOpen={(next) => setOpen((now) => (next ? row.id : now === row.id ? null : now))} />)}</ul>
          </section>
        );
      }) : <p className={styles.quiet}>{isToday ? copy("Nothing yet today. Say or type what you ate above.", "今天还没有记录。在上方输入你吃的食物。", "今日はまだ記録がありません。上に食べたものを入力してください。") : copy("Nothing was logged this day. You can still add what you remember.", "当天没有记录。你仍可补上记得的食物。", "この日の記録はありません。思い出せるものを今から追加できます。")}</p>}
    </section>
  );
}
