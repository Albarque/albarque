"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useProductTransport } from "@/lib/product-transport/context";
import { useEffect, useState } from "react";
import { useLocale } from "next-intl";
import { resolveAlbarqueCalendarColor, type SavedCalendarScheme } from "@/lib/calendar-scheme";
/** Read the owner's saved scheme, never infer a color from the proposal's event kind. */
export function CalendarProposalColor({ title, colorId, compact }: { title: string; colorId?: string; compact?: boolean }) {
  const { workspaceOps } = useProductTransport();
  const interfaceLocale = useLocale(), zh = interfaceLocale === "zh-CN", ja = interfaceLocale === "ja";
  const [saved, setSaved] = useState<SavedCalendarScheme>();
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  if (useInputsChanged(retry, workspaceOps)) {
    setError(false);
    setSaved(undefined);
  }
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const value = await workspaceOps.calendar.readScheme("Color scheme unavailable", controller.signal);
        if (!value?.scheme) throw new Error("Color scheme unavailable");
        if (!controller.signal.aborted) setSaved(value);
      } catch {
        if (!controller.signal.aborted) setError(true);
      }
    }
    void load();
    return () => controller.abort();
  }, [retry, workspaceOps]);
  if (error) return <div role="alert" className="quiet">{(interfaceLocale === "ja" ? "カレンダーの色を読み込めませんでした。" : zh ? "无法加载日历配色。" : "Could not load calendar color.")} <button type="button" className="om-button om-button-quiet" onClick={event => { event.preventDefault(); event.stopPropagation(); setRetry(value => value + 1); }}>{(interfaceLocale === "ja" ? "再試行" : zh ? "重试" : "Retry")}</button></div>;
  if (!saved) return <p role="status" className="quiet">{(interfaceLocale === "ja" ? "カレンダーの色を読み込み中…" : zh ? "正在加载日历配色…" : "Loading calendar color…")}</p>;
  const match = resolveAlbarqueCalendarColor({ id: "preview", title, explicitColorId: colorId }, saved.scheme);
  const category = match.category?.name ?? ((interfaceLocale === "ja" ? "デフォルト" : zh ? "默认" : "Default"));
  return <div className="om-calendar-proposal-color" aria-label={(interfaceLocale === "ja" ? "カレンダーの色" : zh ? "日历颜色" : "Calendar color")}>
    <span className="om-calendar-color-dot" aria-hidden="true" style={{ backgroundColor: match.displayColor }} />
    <span><strong>{category}</strong> · {match.colorName}{!compact && <small className="quiet" style={{ display: "block" }}>{match.explanation}</small>}</span>
  </div>;
}
