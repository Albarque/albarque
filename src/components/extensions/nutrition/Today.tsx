"use client";
import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { addDays } from "@/lib/extensions/records";
import type { NutritionData } from "@/lib/extensions/nutrition/model";
import { Composer } from "./Composer";
import { DayExtras } from "./DayExtras";
import { DayLine, DaySummary } from "./DaySummary";
import { MealList } from "./MealList";
import { formats, type Screen } from "./fields";
import styles from "./nutrition.module.css";
/**
 * Go to a day by its date. While it is typed, the browser reports every date on the way: 1 December for
 * the "1" of 15. So a typed date waits for Enter or for the field to be left, and one picked in the
 * calendar opens at once.
 */
function DayInput({ date, today, label, go }: { date: string; today: string; label: string; go: (date: string) => void }) {
  const [value, setValue] = useState(date);
  const typing = useRef(false);
  const open = (next: string) => {
    typing.current = false;
    if (next >= "2000-01-01" && next !== date) go(next); else setValue(date);
  };
  return <input type="date" value={value} max={today} aria-label={label}
    onKeyDown={(e) => { if (e.key === "Enter") open(value); else if (e.key !== "Tab") typing.current = true; }} onPointerDown={() => { typing.current = false; }}
    onChange={(e) => { setValue(e.target.value); if (!typing.current && e.target.value) open(e.target.value); }} onBlur={() => { if (value !== date) open(value); }} />;
}
/** One day of eating: log it, see it, correct it. Opens on today and goes back to any earlier day. */
export function Today({ screen, data }: { screen: Screen; data: Extract<NutritionData, { view: "today" }> }) {
  const { copy, locale } = screen;
  const f = formats(locale);
  const isToday = data.date === data.today;
  // The day asked for, which the page may still be loading. Quick clicks on an arrow each count from it.
  const asked = useRef(data.date);
  useEffect(() => { asked.current = data.date; }, [data.date]);
  const go = (date: string) => { asked.current = date > data.today ? data.today : date; screen.openDay(date >= data.today ? undefined : date); };
  return (
    <div className={styles.root}>
      <div className={styles.dayBar} data-tour="nutrition-days">
        <button type="button" className={styles.icon} onClick={() => go(addDays(asked.current, -1))} aria-label={copy("Previous day", "前一天", "前の日")}><ChevronLeft size={18} aria-hidden="true" /></button>
        <h2>{isToday ? copy(`Today, ${f.longDay(data.date)}`, `今天，${f.longDay(data.date)}`, `今日 ${f.longDay(data.date)}`) : f.longDay(data.date)}</h2>
        <button type="button" className={styles.icon} onClick={() => go(addDays(asked.current, 1))} disabled={isToday} aria-label={copy("Next day", "后一天", "次の日")}><ChevronRight size={18} aria-hidden="true" /></button>
        <DayInput key={data.date} date={data.date} today={data.today} label={copy("Go to a day", "前往某天", "日付へ移動")} go={go} />
        {!isToday ? <button type="button" className="om-button om-button-secondary" onClick={() => go(data.today)}>{copy("Back to today", "回到今天", "今日に戻る")}</button> : null}
      </div>
      <DayLine screen={screen} data={data} />
      <div className={styles.columns}>
        <div className={styles.main}>
          <Composer key={data.date} screen={screen} data={data} />
          <MealList key={`meals-${data.date}`} screen={screen} data={data} />
        </div>
        <div className={styles.aside}>
          <DaySummary screen={screen} data={data}>
            {!data.targets ? <p className={styles.hint}>{copy("Want something to compare with? ", "想要一个参考范围？", "目安と比べたいときは、")}<button type="button" className={styles.link} onClick={() => screen.selectView("goals")}>{copy("Work out my daily range", "计算我的每日范围", "1日の目安を計算する")}</button></p> : null}
          </DaySummary>
          <DayExtras key={`extras-${data.date}`} screen={screen} data={data} />
        </div>
      </div>
    </div>
  );
}
