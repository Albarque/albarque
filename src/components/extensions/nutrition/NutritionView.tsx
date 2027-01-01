"use client";
import { useEffect, useState, type KeyboardEvent, type MouseEvent } from "react";
import type { ExtensionManifest } from "@/lib/extensions/manifest";
import type { NutritionData } from "@/lib/extensions/nutrition/model";
import type { ResolvedBlock } from "@/lib/server/extensions/runtime";
import type { Copy } from "../copy";
import { Blocks } from "../ExtensionView";
import { Foods } from "./Foods";
import { Goals } from "./Goals";
import { Measurements } from "./Measurements";
import { Today } from "./Today";
import { Week } from "./Week";
import type { Screen } from "./fields";
import { Elsewhere } from "./StatusLine";
import { useNutrition, useTyping, type Saves } from "./use-nutrition";
import styles from "./nutrition.module.css";
/** Block types these screens show in their own way. Anything else, such as one another edition adds, is drawn as usual below. */
const REPLACED = new Set<ResolvedBlock["type"]>(["row", "stat", "ring", "chart", "list", "form", "quick", "repeat", "add", "callout", "top", "targetReason"]);
const TEXT = "textarea, input:not([type=checkbox], [type=radio])";
/** Keys that aren't meant for a button or a form: one held down, and one that picks a word in a Chinese or Japanese keyboard. */
function onKey(event: KeyboardEvent) {
  // Safari ends the composition before it sends the Enter that confirmed it, and marks that one with 229.
  if (event.nativeEvent.isComposing || event.keyCode === 229) return event.stopPropagation();
  if (event.repeat && (event.key === "Enter" || (event.key === " " && !(event.target as Element).matches(TEXT)))) { event.preventDefault(); event.stopPropagation(); }
}
/** The second half of a double click. After the first, another row's button can be under the pointer. */
function onPress(event: MouseEvent) {
  if (event.detail > 1 && (event.target as Element).closest("[data-once], [type=submit]")) { event.preventDefault(); event.stopPropagation(); }
}
/**
 * The view to show. When the date changes at midnight while something is being filled in, the day it is
 * for stays open, as the earlier day it now is.
 */
function useDay(data: NutritionData, typing: boolean, openDay: (date?: string) => void) {
  const [kept, setKept] = useState(data);
  const stay = typing && kept.view === "today" && data.view === "today" && kept.date === kept.today && data.date === data.today && data.today > kept.today ? kept.date : undefined;
  if (!stay && kept !== data) setKept(data);
  useEffect(() => { if (stay) openDay(stay); }, [stay, openDay]);
  return stay ? kept : data;
}
/** The Nutrition screens, drawn from the `nutrition` part of a view instead of its blocks. */
export function NutritionView({ data: latest, at, saves, failed, blocks, manifest, locale, copy, reload, openDay, selectView }: {
  data: NutritionData; saves: Saves;
  /** The earlier day the page is asked to open, which `data` can still be behind. */
  at?: string;
  /** Whether the last load failed, so `data` can be another day than the one asked for. */
  failed: boolean;
  blocks: ResolvedBlock[]; manifest: ExtensionManifest; locale: string; copy: Copy;
  reload: () => void; openDay: (date?: string) => void; selectView: (view: string) => void;
}) {
  const data = useDay(latest, useTyping(saves), openDay);
  // The day asked for on Today, which the page may still be loading. One typed there counts before the page goes to it.
  const [asked, setAsked] = useState<{ at?: string; day: string } | null>(null);
  if (asked && asked.at !== at) setAsked(null);
  const day = data.view !== "today" ? null : asked && asked.at === at ? asked.day : at && at < data.today ? at : data.today;
  const actions = useNutrition({ id: manifest.id, copy, saves, scope: data.view === "today" ? (failed && day ? day : data.date) : data.view });
  const hasForm = (collection: string) => manifest.views.some((v) => v.blocks.some((b) => b.type === "form" && b.collection === collection));
  const screen: Screen = { manifest, locale, copy, actions, today: data.today, openDay, selectView, reload, canAddFood: hasForm("food_entries") };
  // A page left open overnight moves on to the new day.
  useEffect(() => {
    const now = new Date();
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 5);
    const timer = setTimeout(reload, midnight.getTime() - now.getTime());
    return () => clearTimeout(timer);
  }, [reload, data.today]);
  const rest = blocks.filter((b) => !REPLACED.has(b.type) && !(b.type === "prompts" && data.view === "today" && data.date !== data.today));
  return (
    <div className={styles.screens} onKeyDownCapture={onKey} onClickCapture={onPress}>
      <Elsewhere screen={screen} />
      {data.view === "today" ? <Today screen={screen} data={data} at={at} day={day!} ask={(next) => setAsked(next ? { at, day: next } : null)} failed={failed} /> : data.view === "week" ? <Week screen={screen} data={data} /> : data.view === "foods" ? <Foods screen={screen} data={data} /> : data.view === "measurements" ? <Measurements screen={screen} data={data} /> : <Goals screen={screen} data={data} editProfile={hasForm("profile")} />}
      {rest.length ? <div className={styles.rest}><Blocks blocks={rest} ctx={{ manifest, locale, copy, reload }} /></div> : null}
    </div>
  );
}
