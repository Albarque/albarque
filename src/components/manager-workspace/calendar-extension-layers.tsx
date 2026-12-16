"use client";
import Image from "next/image";
import { useBrowserState } from "@/lib/use-render-inputs";
import { useEffect, useMemo, useState } from "react";
import { BookOpen, X } from "lucide-react";
import { localize, type Localized } from "@/lib/extensions/manifest";
import { localizedCopy } from "@/lib/preferences";
import Link from "next/link";
/**
 * Calendar layers from extensions, such as Diary: read-only marks on the days
 * that have entries. Each layer is off until the user turns it on here, and the
 * choice is kept on this device.
 */
type LayerDay = { date: string; mark: string | null; media: string | null; excerpt: string; count: number };
type Layer = { extensionId: string; slug: string; label: Localized; icons: Record<string, string>; locked?: boolean; days: LayerDay[] };
export type CalendarLayerMark = { extensionId: string; slug: string; label: string; icon: string; locked?: boolean; day: LayerDay };
const STORAGE_KEY = "albarque.calendar.layers";
function readShown(): string[] {
  try {
    const value = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}
function localDate(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
/** Layers for the days on screen, the ones turned on, and a mark per day. */
export function useCalendarLayers(first: Date | undefined, last: Date | undefined, locale: string) {
  const [layers, setLayers] = useState<Layer[]>([]);
  const [shown, setShown] = useBrowserState<string[]>([], readShown);
  const from = first ? localDate(first) : null, to = last ? localDate(last) : null;
  useEffect(() => {
    if (!from || !to) return undefined;
    const controller = new AbortController();
    let zone = "";
    try { zone = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { /* the server falls back to UTC */ }
    fetch(`/api/extensions/calendar-layers?from=${from}&to=${to}&tz=${encodeURIComponent(zone)}`, { cache: "no-store", signal: controller.signal })
      .then((r) => (r.ok ? r.json() : { layers: [] }))
      .then((body: { layers?: Layer[] }) => { if (!controller.signal.aborted) setLayers(Array.isArray(body.layers) ? body.layers : []); })
      .catch(() => undefined);
    return () => controller.abort();
  }, [from, to]);
  const toggle = (extensionId: string, on: boolean) => {
    const next = on ? [...new Set([...shown, extensionId])] : shown.filter((id) => id !== extensionId);
    setShown(next);
    try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { /* the choice lasts until the page closes */ }
  };
  const marks = useMemo(() => {
    const byDate = new Map<string, CalendarLayerMark[]>();
    for (const layer of layers) {
      if (!shown.includes(layer.extensionId)) continue;
      for (const day of layer.days) {
        const mark = { extensionId: layer.extensionId, slug: layer.slug, label: localize(layer.label, locale), icon: (day.mark && layer.icons[day.mark]) || "", ...(layer.locked ? { locked: true } : {}), day };
        byDate.set(day.date, [...(byDate.get(day.date) ?? []), mark]);
      }
    }
    return byDate;
  }, [layers, shown, locale]);
  return { layers, shown, toggle, marksFor: (date: Date) => marks.get(localDate(date)) ?? [] };
}
/** The switches under Calendar sync. Nothing shows until an extension offers a layer. */
export function CalendarLayerToggles({ layers, shown, toggle, locale }: { layers: Layer[]; shown: string[]; toggle: (id: string, on: boolean) => void; locale: string }) {
  if (!layers.length) return null;
  return (
    <div className="om-calendar-connection om-calendar-layers">
      <strong>{localizedCopy(locale, "Also show", "同时显示", "あわせて表示")}</strong>
      {layers.map((layer) => (
        <label key={layer.extensionId} className="om-calendar-filter">
          <input type="checkbox" checked={shown.includes(layer.extensionId)} onChange={(e) => toggle(layer.extensionId, e.target.checked)} />
          <BookOpen size={14} aria-hidden="true" /> {localize(layer.label, locale)}
        </label>
      ))}
    </div>
  );
}
/** A day's mark in the month grid; clicking it previews the entry in the side panel. */
export function CalendarLayerMarks({ marks, onOpen, locale }: { marks: CalendarLayerMark[]; onOpen: (mark: CalendarLayerMark) => void; locale: string }) {
  if (!marks.length) return null;
  return (
    <span className="om-month-layer-marks">
      {marks.map((mark) => (
        <button key={mark.extensionId} type="button" className="om-month-layer-mark" onClick={(e) => { e.stopPropagation(); onOpen(mark); }}
          title={mark.day.excerpt || mark.label} aria-label={localizedCopy(locale, `${mark.label} entry`, `${mark.label}内容`, `${mark.label}の記録`)}>
          {mark.day.media ? <Image unoptimized width={22} height={22} src={`/api/extensions/${encodeURIComponent(mark.extensionId)}/media/${encodeURIComponent(mark.day.media)}`} alt="" loading="lazy" /> : null}
          <span aria-hidden="true">{mark.icon || "📝"}</span>
        </button>
      ))}
    </span>
  );
}
/** The side panel's preview of one day's entry, with a way into the extension. */
export function CalendarLayerPreview({ mark, onClose, locale }: { mark: CalendarLayerMark; onClose: () => void; locale: string }) {
  const date = new Intl.DateTimeFormat(locale, { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" }).format(new Date(`${mark.day.date}T00:00:00Z`));
  const href = `/extensions/${mark.slug}?view=month&date=${mark.day.date}`;
  return (
    <div className="om-calendar-editor om-calendar-layer-preview">
      <button type="button" className="om-button om-button-secondary om-calendar-editor-close" aria-label={localizedCopy(locale, "Close", "关闭", "閉じる")} onClick={onClose}><X size={16} aria-hidden="true" /></button>
      <p className="om-eyebrow">{mark.label}</p>
      <strong>{mark.icon ? `${mark.icon} ` : ""}{date}</strong>
      {mark.day.media ? <Image unoptimized width={480} height={220} style={{ height: "auto" }} src={`/api/extensions/${encodeURIComponent(mark.extensionId)}/media/${encodeURIComponent(mark.day.media)}`} alt="" /> : null}
      {mark.day.excerpt ? <p className="om-calendar-layer-excerpt">{mark.day.excerpt}</p> : null}
      {mark.locked ? <p className="quiet">{localizedCopy(locale, `${mark.label} is locked. Open it and enter your PIN to read this day.`, `${mark.label}已上锁。打开后输入 PIN 即可查看这一天。`, `${mark.label}はロック中です。開いて PIN を入力すると読めます。`)}</p> : null}
      {mark.day.count > 1 ? <p className="quiet">{localizedCopy(locale, `${mark.day.count} entries this day`, `这一天有 ${mark.day.count} 篇`, `この日は${mark.day.count}件`)}</p> : null}
      <Link className="om-button om-button-secondary" href={href as never}>
        <BookOpen size={14} aria-hidden="true" /> {localizedCopy(locale, `Open in ${mark.label}`, `在${mark.label}中打开`, `${mark.label}で開く`)}
      </Link>
    </div>
  );
}
