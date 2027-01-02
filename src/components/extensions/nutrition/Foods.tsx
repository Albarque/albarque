"use client";
import { useId, useState, type FormEvent } from "react";
import { ChevronDown, Plus, Search, Trash2 } from "lucide-react";
import type { RecordData } from "@/lib/extensions/records";
import { foodKey, groupMeals, num, scaleFood, type NutritionData, type Row } from "@/lib/extensions/nutrition/model";
import { ownFoods, searchFoods, shareOf, type FoodChoice, type Found } from "@/lib/extensions/nutrition/search";
import { AskAmount } from "./AskAmount";
import { asUsualFood, Field, FoodEditor, NewFood } from "./FoodForm";
import { foodValues, formats, type Screen } from "./fields";
import { StatusLine } from "./StatusLine";
import { useFocusBack, useForm } from "./use-nutrition";
import styles from "./nutrition.module.css";
type FoodsData = Extract<NutritionData, { view: "foods" }>;
type Props = { screen: Screen; data: FoodsData };
function FoodRow({ row, title, screen, collection, place }: { row: Row; title: "name" | "item"; screen: Screen; collection: string; place: "foods" | "saved" }) {
  const { copy, locale, actions } = screen;
  const f = formats(locale);
  const [open, setOpen] = useState(false);
  const name = String(row.data[title]);
  const grams = num(row.data.grams);
  const { ref: opener, back } = useFocusBack();
  const close = () => { setOpen(false); back(); };
  const remove = () => { setOpen(false); actions.remove(place, collection, [row], copy(`${name} removed.`, `已删除${name}。`, `${name}を削除しました。`), name); };
  return (
    <li className={styles.entry} data-fresh={actions.fresh.includes(row.id) || undefined}>
      <div className={styles.entryRow}>
        <button ref={opener} type="button" className={styles.entryMain} aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className={styles.entryName}>{name}</span>
          <span className={styles.sub}>{[row.data.serving, grams ? f.grams(grams) : null].filter(Boolean).join(" · ")}</span>
          <span className={styles.amount}>{f.kcal(num(row.data.kcal) ?? 0)}</span>
          <ChevronDown size={15} aria-hidden="true" />
        </button>
        <button type="button" data-once="" className={styles.icon} onClick={remove} aria-label={copy(`Remove ${name}`, `删除${name}`, `${name}を削除`)}><Trash2 size={15} aria-hidden="true" /></button>
      </div>
      {open ? <FoodEditor screen={screen} collection={collection} row={row} title={title} extra={title === "name" ? ["serving"] : undefined} onCancel={close}
        onSave={(data, before, saving) => actions.update(place, collection, [{ id: row.id, data, before }], copy(`${name} updated. Meals already logged keep their values.`, `已更新${name}。已记录的饮食不受影响。`, `${name}を更新しました。記録済みの食事は変わりません。`), { what: name, ...saving })} /> : null}
    </li>
  );
}
function UsualFoods({ screen, data }: Props) {
  const { copy, locale, actions } = screen;
  const f = formats(locale);
  const id = useId();
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const { ref: opener, back } = useFocusBack();
  const close = () => { setAdding(false); back(); };
  const wanted = foodKey(query);
  const rows = data.savedFoods.filter((r) => !query.trim() || foodKey(r.data.name).includes(wanted));
  const names = new Set(data.savedFoods.map((r) => foodKey(r.data.name)));
  const [all, setAll] = useState(false);
  const short = !all && !query.trim() && rows.length > 15;
  const often = data.recent.filter((r) => r.count >= 3 && !names.has(r.key)).slice(0, 6);
  return (
    <section className={styles.card} aria-labelledby={id} data-tour="nutrition-foods">
      <div className={styles.titleRow}>
        <h2 id={id} className={styles.title}>{copy("Usual foods", "常吃食物", "いつもの食品")}{data.savedFoods.length ? <span className={styles.sub}> {f.number(data.savedFoods.length)}</span> : null}</h2>
        {!adding ? <button ref={opener} type="button" className="om-button om-button-secondary" onClick={() => setAdding(true)}><Plus size={14} aria-hidden="true" />{copy("New usual food", "新的常吃食物", "いつもの食品を追加")}</button> : null}
      </div>
      <p className={styles.hint}>{copy("They come first when you log a meal, with the values you set here.", "记录饮食时会优先显示，并使用你在这里设置的数值。", "食事を記録するときに最初に表示され、ここで設定した値が使われます。")}</p>
      {adding ? <NewFood screen={screen} name="" guess={false} taken={names} submit={copy("Save food", "保存食物", "食品を保存")} onCancel={close}
        onAdd={(food, _keep, saving) => actions.add("foods", "saved_foods", [asUsualFood(food)], copy(`${food.item} saved.`, `已保存${food.item}。`, `${food.item}を保存しました。`), { what: String(food.item), ...saving })} /> : null}
      <StatusLine screen={screen} place="foods" />
      {often.length ? <div className={styles.suggestions}>
        <p className={styles.label}>{copy("You log these often. Keep them?", "你经常记录这些，要保存吗？", "よく記録しています。保存しますか？")}</p>
        <div className={styles.chips}>{often.map((food) => (
          <button key={food.key} type="button" className={styles.chip} aria-disabled={actions.busy(`keep:${food.key}`) || undefined} onClick={() => actions.add("foods", "saved_foods", [asUsualFood({ ...food.data, item: food.name })], copy(`${food.name} saved.`, `已保存${food.name}。`, `${food.name}を保存しました。`), { key: `keep:${food.key}`, what: food.name })}>
            <Plus size={14} aria-hidden="true" /><span>{food.name}</span><span className={styles.amount}>{copy(`${food.count} times`, `${food.count} 次`, `${food.count}回`)}</span>
          </button>
        ))}</div>
      </div> : null}
      {data.savedFoods.length > 8 ? <div className={styles.search}><Search size={16} aria-hidden="true" /><input type="search" value={query} onChange={(e) => setQuery(e.target.value)} aria-label={copy("Search usual foods", "搜索常吃食物", "いつもの食品を検索")} placeholder={copy("Search usual foods", "搜索常吃食物", "いつもの食品を検索")} /></div> : null}
      {rows.length ? <><ul>{(short ? rows.slice(0, 12) : rows).map((row) => <FoodRow key={row.id} row={row} title="name" screen={screen} collection="saved_foods" place="foods" />)}</ul>
        {short ? <button type="button" className={styles.link} onClick={() => setAll(true)}>{copy(`Show all ${f.number(rows.length)}`, `显示全部 ${f.number(rows.length)} 种`, `${f.number(rows.length)}件すべて表示`)}</button> : null}</>
        : <p className={styles.quiet}>{query.trim() ? copy("No usual food matches.", "没有匹配的常吃食物。", "一致する食品がありません。") : copy("None yet. You don't need any to start: foods you log are remembered on their own.", "还没有。不添加也可以开始：记录过的食物会自动记住。", "まだありません。なくても始められます。記録した食品は自動的に覚えます。")}</p>}
    </section>
  );
}
/** Add a food to a saved meal: one eaten before, or a new one. */
function AddToMeal({ screen, data, name, close }: Props & { name: string; close: () => void }) {
  const { copy, locale, actions } = screen;
  const f = formats(locale);
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState<Found["fresh"] | null>(null);
  const [asking, setAsking] = useState<FoodChoice | null>(null);
  // The same finder as on Today, so an amount means the same here.
  const typed = query.trim() ? searchFoods({ ...data, savedMeals: [] }, query, locale, 6) : null;
  const found = (typed?.choices ?? ownFoods(data, locale).sort((a, b) => b.count - a.count).slice(0, 6)).flatMap((c) => (c.kind === "meal" ? [] : [c]));
  // Another food may be typed, or another amount, before the last one is saved.
  const search = useForm(actions, [query, asking?.id]);
  const add = (key: string, food: RecordData, saving: { form?: string; done: () => void }) => actions.add("saved", "saved_meals", [{ name, item: food.item, ...foodValues(food) }], copy(`${food.item} added to “${name}”.`, `已将${food.item}加入“${name}”。`, `${food.item}を「${name}」に追加しました。`), { key: `to-meal:${key}`, what: copy(`${food.item} for “${name}”`, `“${name}”中的${food.item}`, `「${name}」の${food.item}`), ...saving });
  const put = (choice: FoodChoice, share: number) => { if (choice.kind !== "meal") add(choice.id, scaleFood(choice.data, share), { done: search.saved(() => { setQuery(""); setAsking(null); }) }); };
  const pick = (choice: FoodChoice) => { const share = shareOf(choice, typed?.amount ?? null); if (share === null) setAsking(choice); else put(choice, share); };
  const submit = copy("Add to meal", "加入套餐", "セットに追加");
  if (creating) return <NewFood screen={screen} name={creating.name} grams={creating.grams} guess={false} submit={submit} onCancel={() => setCreating(null)} onSaved={close} onAdd={(food, _keep, saving) => add("new", food, saving)} />;
  if (asking) return <AskAmount screen={screen} choice={asking} amount={typed?.amount ?? null} typed={query.trim()} submit={submit} onPick={(share) => put(asking, share)} onValues={(grams) => { setAsking(null); setCreating({ name: asking.name, grams }); }} onCancel={() => setAsking(null)} />;
  const chipText = (choice: (typeof found)[number]) => { const share = shareOf(choice, typed?.amount ?? null); return share === null ? copy("choose an amount", "请选择份量", "量を選んでください") : f.kcal((num(choice.data.kcal) ?? 0) * share); };
  return (
    <div className={styles.addTo} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } }}>
      <form onSubmit={(e) => { e.preventDefault(); if (typed?.sure) pick(found[0]); }}>
      <Field autoFocus label={copy("Which food?", "哪种食物？", "どの食品ですか？")} value={query} onChange={setQuery} />
      </form>
      <div className={styles.chips}>
        {found.map((choice) => <button key={choice.id} type="button" className={styles.chip} onClick={() => pick(choice)}><Plus size={14} aria-hidden="true" /><span>{choice.name}</span><span className={styles.amount}>{chipText(choice)}</span></button>)}
        <button type="button" className={styles.chip} onClick={() => setCreating(typed?.fresh ?? { name: "", grams: null })}><Plus size={14} aria-hidden="true" /><span>{copy("A new food", "新食物", "新しい食品")}</span></button>
      </div>
      <button type="button" className="om-button om-button-quiet" onClick={close}>{copy("Done", "完成", "完了")}</button>
    </div>
  );
}
function SavedMeal({ screen, data, meal, taken }: Props & { meal: ReturnType<typeof groupMeals>[number]; taken: string[] }) {
  const { copy, locale, actions } = screen;
  const f = formats(locale);
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"rename" | "add" | null>(null);
  const [name, setName] = useState(meal.name);
  const [problem, setProblem] = useState<string>();
  /** A rename that was sent: its name, and every food the meal had. If only some were renamed, the next try changes them all. */
  const [begun, setBegun] = useState<{ name: string; items: Row[] }>();
  const split = begun !== undefined && meal.items.length < begun.items.length;
  const { ref: adder, back: toAdd } = useFocusBack(), { ref: renamer, back: toRename } = useFocusBack();
  const form = useForm(actions, name);
  const close = () => { setMode(null); setName(meal.name); setProblem(undefined); toRename(); };
  // The message about a half-renamed meal stays, so it can still be finished.
  const stop = () => { if (split) { form.renew(); close(); } else form.leave(close); };
  const rename = (event: FormEvent) => {
    event.preventDefault();
    const clean = name.trim();
    if (!clean || clean.length > 120) return setProblem(copy("Use a name of up to 120 characters.", "请填写不超过 120 个字符的名称。", "120文字以内で名前を入力してください。"));
    if (clean === meal.name && !split) return stop();
    const used = taken.some((t) => t !== meal.name && t.toLowerCase() === clean.toLowerCase());
    if (used && clean !== begun?.name) return setProblem(copy("There is already a saved meal with this name.", "已有同名的套餐。", "同じ名前の食事セットがあります。"));
    const items = split ? begun.items : meal.items;
    actions.update("saved", "saved_meals", items.map((r) => ({ id: r.id, data: { name: clean }, before: { name: meal.name } })), copy(`Renamed to “${clean}”.`, `已重命名为“${clean}”。`, `「${clean}」に変更しました。`), { what: copy(`“${meal.name}”`, `“${meal.name}”`, `「${meal.name}」`), form: form.id, follow: true });
    setBegun({ name: clean, items });
  };
  return (
    <li className={styles.entry}>
      <div className={styles.entryRow}>
        <button type="button" className={styles.entryMain} aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className={styles.entryName}>{meal.name}</span>
          <span className={styles.sub}>{meal.items.map((r) => String(r.data.item)).join(copy(", ", "、", "、"))}</span>
          <span className={styles.amount}>{f.kcal(meal.kcal)}</span><ChevronDown size={15} aria-hidden="true" />
        </button>
        <button type="button" data-once="" className={styles.icon} aria-label={copy(`Remove ${meal.name}`, `删除${meal.name}`, `${meal.name}を削除`)} onClick={() => actions.remove("saved", "saved_meals", meal.items, copy(`“${meal.name}” removed.`, `已删除“${meal.name}”。`, `「${meal.name}」を削除しました。`), copy(`“${meal.name}”`, `“${meal.name}”`, `「${meal.name}」`))}><Trash2 size={15} aria-hidden="true" /></button>
      </div>
      {open ? <div className={styles.savedMeal}>
        <ul>{meal.items.map((row) => <FoodRow key={row.id} row={row} title="item" screen={screen} collection="saved_meals" place="saved" />)}</ul>
        {mode === "rename" ? <form className={styles.inlineForm} data-form={form.id} onSubmit={rename} noValidate onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); stop(); } }}><Field autoFocus label={copy("Name", "名称", "名前")} value={name} problem={problem} onChange={setName} /><button type="submit" className="om-button om-button-primary">{copy("Rename", "重命名", "名前を変更")}</button><button type="button" className="om-button om-button-quiet" onClick={stop}>{copy("Cancel", "取消", "キャンセル")}</button></form>
          : mode === "add" ? <AddToMeal screen={screen} data={data} name={meal.name} close={() => { setMode(null); toAdd(); }} />
          : <div className={styles.small}><button ref={adder} type="button" onClick={() => setMode("add")}>{copy("Add a food", "添加食物", "食品を追加")}</button><button ref={renamer} type="button" onClick={() => setMode("rename")}>{copy("Rename", "重命名", "名前を変更")}</button></div>}
      </div> : null}
    </li>
  );
}
function SavedMeals({ screen, data }: Props) {
  const { copy } = screen;
  const id = useId();
  const meals = groupMeals(data.savedMeals);
  const [name, setName] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [problem, setProblem] = useState<string>();
  const { ref: opener, back } = useFocusBack();
  const stop = () => { setName(null); setProblem(undefined); back(); };
  const start = (event: FormEvent) => {
    event.preventDefault();
    const clean = (name ?? "").trim();
    if (!clean || clean.length > 120) return setProblem(copy("Use a name of up to 120 characters.", "请填写不超过 120 个字符的名称。", "120文字以内で名前を入力してください。"));
    if (meals.some((m) => m.name.toLowerCase() === clean.toLowerCase())) return setProblem(copy("There is already a saved meal with this name.", "已有同名的套餐。", "同じ名前の食事セットがあります。"));
    setProblem(undefined); setAdding(clean); setName(null);
  };
  return (
    <section className={styles.card} aria-labelledby={id}>
      <div className={styles.titleRow}>
        <h2 id={id} className={styles.title}>{copy("Saved meals", "常吃套餐", "いつもの食事セット")}</h2>
        {name === null && adding === null ? <button ref={opener} type="button" className="om-button om-button-secondary" onClick={() => setName("")}><Plus size={14} aria-hidden="true" />{copy("New meal", "新套餐", "セットを追加")}</button> : null}
      </div>
      <p className={styles.hint}>{copy("Several foods logged together in one click. The quickest way to make one is “Save as a meal” beside a meal on Today.", "几种食物一键记录。最快的方法是在“今天”的某一餐旁点“保存为套餐”。", "複数の食品をワンクリックで記録できます。「今日」の食事の横にある「セットとして保存」を使うのがいちばん簡単です。")}</p>
      {name !== null ? <form className={styles.inlineForm} onSubmit={start} noValidate onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); stop(); } }}><Field autoFocus label={copy("Name", "名称", "名前")} placeholder={copy("Usual breakfast", "常吃的早餐", "いつもの朝食")} value={name} problem={problem} onChange={setName} /><button type="submit" className="om-button om-button-primary">{copy("Next: add foods", "下一步：添加食物", "次へ：食品を追加")}</button><button type="button" className="om-button om-button-quiet" onClick={stop}>{copy("Cancel", "取消", "キャンセル")}</button></form> : null}
      {adding !== null ? <><p className={styles.label}>{adding}</p><AddToMeal screen={screen} data={data} name={adding} close={() => { setAdding(null); back(); }} /></> : null}
      <StatusLine screen={screen} place="saved" />
      {meals.length ? <ul>{meals.map((meal) => <SavedMeal key={meal.name} screen={screen} data={data} meal={meal} taken={meals.map((m) => m.name)} />)}</ul> : <p className={styles.quiet}>{copy("No saved meals yet.", "还没有常吃套餐。", "食事セットはまだありません。")}</p>}
    </section>
  );
}
/** The foods and meals someone keeps, to look after. Logging happens on Today. */
export function Foods(props: Props) {
  return <div className={styles.root}><div className={styles.halves}><UsualFoods {...props} /><SavedMeals {...props} /></div></div>;
}
