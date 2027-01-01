"use client";
import Image from "next/image";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { MapPin, Minus, Plus, X } from "lucide-react";
import { hasAssistant } from "@/lib/extensions/edition";
import type { ResolvedBlock, JournalEntry } from "@/lib/server/extensions/runtime";
import type { PlacePin } from "@/lib/server/extensions/places";
import { formatDay, markOptions, type JournalConfig } from "./journal-client";
import { useDay, type JournalCtx } from "./Journal";
import { useRemovals } from "./removals";
import styles from "./journal.module.css";
type Block = Extract<ResolvedBlock, { type: "map" }>;
const TILE = 256;
const MIN_ZOOM = 2, MAX_ZOOM = 17;
/** World pixel of a place at a zoom (Web Mercator, as OpenStreetMap tiles use). */
const project = (lat: number, lon: number, zoom: number) => {
  const size = TILE * 2 ** zoom;
  const sin = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return { x: ((lon + 180) / 360) * size, y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * size };
};
/** The zoom and centre that show every pin. */
function fit(pins: PlacePin[], width: number, height: number) {
  if (!pins.length) return { zoom: 2, x: project(30, 0, 2).x, y: project(30, 0, 2).y };
  for (let zoom = Math.min(13, MAX_ZOOM); zoom >= MIN_ZOOM; zoom--) {
    const points = pins.map((p) => project(p.lat, p.lon, zoom));
    const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
    if (Math.max(...xs) - Math.min(...xs) < width - 80 && Math.max(...ys) - Math.min(...ys) < height - 80) {
      return { zoom, x: (Math.max(...xs) + Math.min(...xs)) / 2, y: (Math.max(...ys) + Math.min(...ys)) / 2 };
    }
  }
  const p = project(pins[0].lat, pins[0].lon, MIN_ZOOM);
  return { zoom: MIN_ZOOM, ...p };
}
const api = (id: string) => `/api/extensions/${encodeURIComponent(id)}/places`;
const post = (id: string, body: unknown) => fetch(api(id), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
  .then(async (r) => { if (!r.ok) throw new Error(String(r.status)); return r.json(); });
/** Places Alba found in your entries, on an OpenStreetMap map. Tiles load only while this view is open. */
export function MapBlock({ block, ctx }: { block: Block; ctx: JournalCtx }) {
  const c = ctx.copy;
  const config: JournalConfig = { manifest: ctx.manifest, collection: block.collection, fields: block.fields };
  // The year above opens the day in the address; this map only opens the days it lists.
  const { open, dialog } = useDay(ctx, config, { address: false });
  const marks = markOptions(config, ctx.locale);
  const byId = useMemo(() => new Map(block.entries.map((e) => [e.id, e])), [block.entries]);
  const years = useMemo(() => [...new Set(block.entries.map((e) => e.date.slice(0, 4)))].sort().reverse(), [block.entries]);
  const [year, setYear] = useState("");
  const [person, setPerson] = useState("");
  const [looking, setLooking] = useState<{ done: number; total: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);

  const { hidden } = useRemovals();
  const keep = (e: JournalEntry | undefined) => Boolean(e) && !hidden.has(e!.id) && (!year || e!.date.startsWith(year)) && (!person || block.people.find((p) => p.name === person)?.entries.includes(e!.id));
  const pins = block.pins.map((p) => ({ ...p, entries: p.entries.filter((id) => keep(byId.get(id))) })).filter((p) => p.entries.length);

  const lookUp = async () => {
    setFailed(false);
    const total = block.waiting;
    let done = 0;
    setLooking({ done, total });
    try {
      for (;;) {
        const result = await post(ctx.manifest.id, { lookup: true, locale: ctx.locale }) as { looked: number; waiting: number };
        done += result.looked;
        setLooking({ done, total });
        if (!result.waiting || !result.looked) break;
      }
    } catch {
      setFailed(true);
    }
    setLooking(null);
    ctx.reload();
  };
  // Once you have said yes, new places are looked up when you open the map.
  const auto = useRef(false);
  useEffect(() => {
    if (block.lookups && block.waiting > 0 && !auto.current) { auto.current = true; void lookUp(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per opening
  }, [block.lookups, block.waiting]);

  const hide = async (pin: PlacePin) => {
    setChosen(null);
    await post(ctx.manifest.id, { hide: pin.label }).catch(() => undefined);
    ctx.reload();
  };

  const nothing = !block.pins.length && !block.waiting;
  // Only an assistant finds places, so without one there is nothing to wait for.
  if (nothing && !hasAssistant(ctx.manifest)) return null;
  return (
    <section className={styles.section}>
      <div className={styles.sectionHead}>
        <h2 className={styles.dayTitle}>{block.label}</h2>
        <span className={styles.muted}>{c(pins.length === 1 ? "1 place" : `${pins.length} places`, `${pins.length} 个地点`, `${pins.length}か所`)}</span>
        <span className={styles.toolGap} />
        {years.length > 1 ? (
          <select className={styles.mapFilter} value={year} onChange={(e) => setYear(e.target.value)} aria-label={c("Year", "年份", "年")}>
            <option value="">{c("All years", "所有年份", "すべての年")}</option>
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        ) : null}
        {block.people.length ? (
          <select className={styles.mapFilter} value={person} onChange={(e) => setPerson(e.target.value)} aria-label={c("With", "和谁", "一緒にいた人")}>
            <option value="">{c("With anyone", "和任何人", "だれとでも")}</option>
            {block.people.map((p) => <option key={p.name} value={p.name}>{p.name}</option>)}
          </select>
        ) : null}
      </div>

      {block.waiting > 0 && !block.lookups && !looking ? (
        <div className={styles.mapAsk}>
          <MapPin size={18} aria-hidden="true" />
          <p>{c(`Alba found ${block.waiting === 1 ? "a place" : `${block.waiting} places`} in your entries. To put places on the map, Albarque looks up each name on OpenStreetMap. Only the name is sent, once.`,
            `Alba 在你的日记里找到了 ${block.waiting} 个地点。要在地图上标出，Albarque 会在 OpenStreetMap 上查找每个地名，只发送地名，且只发一次。`,
            `Alba が日記から${block.waiting}か所の場所を見つけました。地図に置くため、Albarque が OpenStreetMap で各地名を検索します。送るのは名前だけで、1回だけです。`)}</p>
          <button type="button" className="om-button om-button-primary" onClick={() => void lookUp()}>{c("Look them up", "查找", "検索する")}</button>
        </div>
      ) : null}
      {looking ? <p className={styles.muted} role="status">{c(`Looking up places… ${looking.done} of ${looking.total}`, `正在查找地点… ${looking.done}/${looking.total}`, `場所を検索中… ${looking.done}/${looking.total}`)}</p> : null}
      {failed ? <p className={styles.error}>{c("OpenStreetMap couldn't be reached. Try again later.", "暂时无法连接 OpenStreetMap，请稍后再试。", "OpenStreetMap に接続できませんでした。後でもう一度お試しください。")}</p> : null}

      {nothing ? (
        <p className={styles.empty}>{c("Places you write about show here once Alba has linked them (Alba and privacy).", "Alba 关联了你写到的地点后，它们会显示在这里（见“Alba 与隐私”）。", "Alba が日記の場所をリンクすると、ここに表示されます（「Alba とプライバシー」）。")}</p>
      ) : (
        <SlippyMap pins={pins} chosen={chosen} onChoose={setChosen} copy={c}
          popup={(pin) => (
            <div className={styles.mapPopup}>
              <div className={styles.mapPopupHead}>
                <strong>{pin.label}</strong>
                <button type="button" className="om-button om-button-quiet" aria-label={c("Close", "关闭", "閉じる")} onClick={() => setChosen(null)}><X size={14} aria-hidden="true" /></button>
              </div>
              <ul>
                {pin.entries.map((id) => byId.get(id)).filter((e): e is JournalEntry => Boolean(e)).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 8).map((e) => (
                  <li key={e.id}><button type="button" onClick={() => open(e.date)}>
                    <span>{formatDay(e.date, ctx.locale, { year: "numeric", month: "short", day: "numeric" })} {marks.find((m) => m.key === e.mark)?.icon ?? ""}</span>
                    <span className={styles.muted}>{e.excerpt}</span>
                  </button></li>
                ))}
              </ul>
              <button type="button" className="om-button om-button-quiet" onClick={() => void hide(pin)}>{c("Wrong place? Take the pin off", "位置不对？移除这个标记", "場所が違う？ピンを外す")}</button>
            </div>
          )} />
      )}

      {pins.length ? (
        <details className={styles.trendTable}>
          <summary>{c("Show as a list", "以列表显示", "リストで表示")}</summary>
          <ul className={styles.placeList}>
            {pins.map((p) => <li key={p.key}><button type="button" onClick={() => setChosen(p.key)}>{p.label}</button> <span className={styles.muted}>{c(p.entries.length === 1 ? "1 entry" : `${p.entries.length} entries`, `${p.entries.length} 篇`, `${p.entries.length}件`)}</span></li>)}
          </ul>
        </details>
      ) : null}
      {block.unfound.length ? <p className={styles.muted}>{c(`Not found on the map: ${block.unfound.join(", ")}`, `地图上找不到：${block.unfound.join("、")}`, `地図で見つからなかった場所：${block.unfound.join("、")}`)}</p> : null}
      {dialog}
    </section>
  );
}
function SlippyMap({ pins, chosen, onChoose, popup, copy: c }: { pins: PlacePin[]; chosen: string | null; onChoose: (key: string | null) => void; popup: (pin: PlacePin) => React.ReactNode; copy: JournalCtx["copy"] }) {
  const frame = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 800, height: 460 });
  const [view, setView] = useState<{ zoom: number; x: number; y: number } | null>(() => fit(pins, size.width, size.height));
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const pinKeys = pins.map((p) => p.key).join("|");

  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const measure = () => setSize({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  // A new set of pins (a filter, a lookup) fits the map to them again.
  if (useInputsChanged(pinKeys, size.width, size.height)) { setView(fit(pins, size.width, size.height)); }

  const current = view ?? fit(pins, size.width, size.height);
  const zoomTo = (zoom: number, at?: { x: number; y: number }) => {
    const z = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
    if (z === current.zoom) return;
    const k = 2 ** (z - current.zoom);
    // Keep the point under the pointer (or the centre) where it is.
    const ax = at ? current.x - size.width / 2 + at.x : current.x, ay = at ? current.y - size.height / 2 + at.y : current.y;
    setView({ zoom: z, x: ax * k - (ax - current.x), y: ay * k - (ay - current.y) });
  };

  const left = current.x - size.width / 2, top = current.y - size.height / 2;
  const count = 2 ** current.zoom;
  const tiles: { key: string; x: number; y: number; src: string }[] = [];
  for (let ty = Math.floor(top / TILE); ty <= Math.floor((top + size.height) / TILE); ty++) {
    if (ty < 0 || ty >= count) continue;
    for (let tx = Math.floor(left / TILE); tx <= Math.floor((left + size.width) / TILE); tx++) {
      const wx = ((tx % count) + count) % count;
      tiles.push({ key: `${current.zoom}/${tx}/${ty}`, x: tx * TILE - left, y: ty * TILE - top, src: `https://tile.openstreetmap.org/${current.zoom}/${wx}/${ty}.png` });
    }
  }

  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button, a, ul")) return;
    drag.current = { x: e.clientX, y: e.clientY, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (Math.abs(dx) + Math.abs(dy) > 2) d.moved = true;
    d.x = e.clientX; d.y = e.clientY;
    setView({ ...current, x: current.x - dx, y: Math.max(0, Math.min(TILE * count, current.y - dy)) });
  };
  const up = () => { if (drag.current && !drag.current.moved) onChoose(null); drag.current = null; };
  const chosenPin = pins.find((p) => p.key === chosen);

  return (
    <div className={styles.map} ref={frame} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
      onWheel={(e) => { const r = frame.current!.getBoundingClientRect(); zoomTo(current.zoom + (e.deltaY < 0 ? 1 : -1), { x: e.clientX - r.left, y: e.clientY - r.top }); }}
      role="region" aria-label={c("Map of places", "地点地图", "場所の地図")}>
      {tiles.map((t) => <Image unoptimized width={256} height={256} key={t.key} className={styles.mapTile} src={t.src} alt="" draggable={false} style={{ left: t.x, top: t.y }} />)}
      {pins.map((p) => {
        const at = project(p.lat, p.lon, current.zoom);
        return (
          <button key={p.key} type="button" className={styles.mapPin} data-chosen={p.key === chosen || undefined} style={{ left: at.x - left, top: at.y - top }}
            aria-label={c(`${p.label}, ${p.entries.length} entries`, `${p.label}，${p.entries.length} 篇`, `${p.label}、${p.entries.length}件`)}
            onClick={() => onChoose(p.key === chosen ? null : p.key)}>
            <MapPin size={26} aria-hidden="true" />
            {p.entries.length > 1 ? <span className={styles.mapCount}>{p.entries.length}</span> : null}
          </button>
        );
      })}
      {chosenPin ? (() => {
        const at = project(chosenPin.lat, chosenPin.lon, current.zoom);
        // Below the pin in the top half of the map, above it in the bottom half, so it stays in view.
        const y = at.y - top, below = y < size.height / 2;
        return <div className={styles.mapPopupAt} data-above={below ? undefined : true} style={{ left: Math.max(150, Math.min(size.width - 150, at.x - left)), top: below ? y + 8 : y - 34 }}>{popup(chosenPin)}</div>;
      })() : null}
      <div className={styles.mapZoom}>
        <button type="button" aria-label={c("Zoom in", "放大", "拡大")} onClick={() => zoomTo(current.zoom + 1)}><Plus size={16} aria-hidden="true" /></button>
        <button type="button" aria-label={c("Zoom out", "缩小", "縮小")} onClick={() => zoomTo(current.zoom - 1)}><Minus size={16} aria-hidden="true" /></button>
      </div>
      <p className={styles.mapCredit}>© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> {c("contributors", "贡献者", "寄稿者")}</p>
    </div>
  );
}
