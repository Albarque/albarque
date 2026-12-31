"use client";
import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { addDays } from "@/lib/extensions/records";
import type { NutritionData } from "@/lib/extensions/nutrition/model";
import { ExtensionAgent } from "../ExtensionAgent";
import { Composer } from "./Composer";
import { DayExtras } from "./DayExtras";
import { DayLine, DaySummary } from "./DaySummary";
import { MealList } from "./MealList";
import { FIRST_DAY, formats, type Screen } from "./fields";
import styles from "./nutrition.module.css";
/**
 * Go to a day by its date. While it is typed, the browser reports every date on the way: 1 December for
 * the "1" of 15. So a typed date waits for Enter or for the field to be left, and one picked in the
 * calendar opens at once, also when a key opened the calendar. `go` hears whether the field is being left.
 */
function DayInput({ date, today, label, go }: { date: string; today: string; label: string; go: (date: string, leaving: boolean) => void }) {
  const [value, setValue] = useState(date);
  const [shown, setShown] = useState(date);
  if (shown !== date) { setShown(date); setValue(date); }
  const typing = useRef(false);
  const open = (next: string, leaving = false) => {
    typing.current = false;
    const to = next > today ? today : next;
    if (to >= FIRST_DAY && to !== date) go(to, leaving); else setValue(date);
  };
  return <input type="date" value={value} max={today} aria-label={label}
    onKeyDown={(e) => { if (e.key === "Enter") open(value); else if (e.key !== "Tab") typing.current = !(e.key === " " || e.key === "F4" || (e.altKey && /^Arrow(Up|Down)$/.test(e.key))); }} onPointerDown={() => { typing.current = false; }}
    onChange={(e) => { setValue(e.target.value); if (!typing.current && e.target.value) open(e.target.value); }} onBlur={() => { if (value !== date) open(value, true); }} />;
}
/**
 * One day of eating: log it, see it, correct it. Opens on today and goes back to any earlier day. `day`
 * is the one asked for, which can still be loading. It is in the heading at once, quick clicks on an
 * arrow each count from it, and whatever is logged in the meantime goes to it.
 */
export function Today({ screen, data, day, ask, failed }: { screen: Screen; data: Extract<NutritionData, { view: "today" }>; day: string; ask: (day: string) => void; failed: boolean }) {
  const { copy, locale } = screen;
  const f = formats(locale);
  // Going to another day starts the forms afresh at once, so nothing typed while it loads is lost. Leaving
  // the date field can mean going to one of them.
  const [visit, setVisit] = useState(0);
  // When the day asked for couldn't be loaded, what is on the page belongs to another one.
  const other = failed && day !== data.date;
  const isToday = day === data.today;
  const pointer = useRef(false), turn = useRef(0);
  useEffect(() => {
    const down = () => { pointer.current = true; }, up = () => { pointer.current = false; };
    const events = [["pointerdown", down], ["pointerup", up], ["pointercancel", up]] as const;
    for (const [name, on] of events) window.addEventListener(name, on, true);
    return () => { for (const [name, on] of events) window.removeEventListener(name, on, true); };
  }, []);
  const go = (date: string, leaving = false) => {
    const next = date > data.today ? data.today : date, mine = ++turn.current;
    ask(next);
    if (!leaving) setVisit((n) => n + 1);
    const open = () => { if (mine === turn.current) screen.openDay(next === data.today ? undefined : next); };
    if (!leaving || !pointer.current) return open();
    // The press that left the date field is meant for a button of this page, so the page stays until it is over.
    const events = ["pointerup", "pointercancel"];
    const over = () => { for (const name of events) window.removeEventListener(name, over); setTimeout(open, 50); };
    for (const name of events) window.addEventListener(name, over);
  };
  return (
    <div className={styles.root}>
      <div className={styles.dayBar} data-tour="nutrition-days">
        <button type="button" className={styles.icon} onClick={() => go(addDays(day, -1))} aria-label={copy("Previous day", "前一天", "前の日")}><ChevronLeft size={18} aria-hidden="true" /></button>
        <h2>{isToday ? copy(`Today, ${f.longDay(day)}`, `今天，${f.longDay(day)}`, `今日 ${f.longDay(day)}`) : f.longDay(day)}</h2>
        <button type="button" className={styles.icon} onClick={() => go(addDays(day, 1))} disabled={isToday} aria-label={copy("Next day", "后一天", "次の日")}><ChevronRight size={18} aria-hidden="true" /></button>
        <DayInput date={day} today={data.today} label={copy("Go to a day", "前往某天", "日付へ移動")} go={go} />
        {!isToday ? <button type="button" className="om-button om-button-secondary" onClick={() => go(data.today)}>{copy("Back to today", "回到今天", "今日に戻る")}</button> : null}
      </div>
      {other ? null : <DayLine screen={screen} data={data} />}
      <div className={styles.columns} aria-busy={(day !== data.date && !failed) || undefined}>
        <div className={styles.main}>
          <ExtensionAgent manifest={screen.manifest} locale={locale} copy={copy} day={isToday ? undefined : day} reload={screen.reload}><Composer key={visit} screen={screen} data={data} day={day} /></ExtensionAgent>
          {other ? null : <MealList key={`meals-${data.date}`} screen={screen} data={data} />}
        </div>
        <div className={styles.aside}>
          {other ? null : <DaySummary screen={screen} data={data}>
            {!data.targets ? <p className={styles.hint}>{copy("Want something to compare with? ", "想要一个参考范围？", "目安と比べたいときは、")}<button type="button" className={styles.link} onClick={() => screen.selectView("goals")}>{copy("Work out my daily range", "计算我的每日范围", "1日の目安を計算する")}</button></p> : null}
          </DaySummary>}
          {other ? null : <DayExtras key={`extras-${visit}`} screen={screen} data={data} day={day} />}
        </div>
      </div>
    </div>
  );
}
