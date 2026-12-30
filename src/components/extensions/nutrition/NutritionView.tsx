"use client";
import { useEffect } from "react";
import type { ExtensionManifest } from "@/lib/extensions/manifest";
import type { NutritionData } from "@/lib/extensions/nutrition/model";
import type { ResolvedBlock } from "@/lib/server/extensions/runtime";
import type { Copy } from "../copy";
import { Blocks } from "../ExtensionView";
import { Foods } from "./Foods";
import { Goals } from "./Goals";
import { Today } from "./Today";
import { Week } from "./Week";
import type { Screen } from "./fields";
import { useNutrition } from "./use-nutrition";
import styles from "./nutrition.module.css";
/** Block types these screens show in their own way. Anything else, such as one another edition adds, is drawn as usual below. */
const REPLACED = new Set<ResolvedBlock["type"]>(["row", "stat", "ring", "chart", "list", "form", "quick", "repeat", "add", "callout", "top", "targetReason"]);
/** The Nutrition screens, drawn from the `nutrition` part of a view instead of its blocks. */
export function NutritionView({ data, blocks, manifest, locale, copy, reload, openDay, selectView }: {
  data: NutritionData; blocks: ResolvedBlock[]; manifest: ExtensionManifest; locale: string; copy: Copy;
  reload: () => void; openDay: (date?: string) => void; selectView: (view: string) => void;
}) {
  const actions = useNutrition({ id: manifest.id, copy, scope: data.view === "today" ? data.date : data.view });
  const hasForm = (collection: string) => manifest.views.some((v) => v.blocks.some((b) => b.type === "form" && b.collection === collection));
  const screen: Screen = { manifest, locale, copy, actions, today: data.today, openDay, selectView, canAddFood: hasForm("food_entries") };
  // A page left open overnight moves on to the new day.
  useEffect(() => {
    const now = new Date();
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 5);
    const timer = setTimeout(reload, midnight.getTime() - now.getTime());
    return () => clearTimeout(timer);
  }, [reload, data.today]);
  const rest = blocks.filter((b) => !REPLACED.has(b.type) && !(b.type === "prompts" && data.view === "today" && data.date !== data.today));
  return (
    <>
      {data.view === "today" ? <Today screen={screen} data={data} /> : data.view === "week" ? <Week screen={screen} data={data} /> : data.view === "foods" ? <Foods screen={screen} data={data} /> : <Goals screen={screen} data={data} editProfile={hasForm("profile")} />}
      {rest.length ? <div className={styles.rest}><Blocks blocks={rest} ctx={{ manifest, locale, copy, reload }} /></div> : null}
    </>
  );
}
