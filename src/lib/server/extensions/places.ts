import type { RecordData } from "@/lib/extensions/records";
import type { ExtensionContext } from "./runtime";
import type { StoredRecord } from "./store";
export type PlacePin = { key: string; label: string; lat: number; lon: number; entries: string[] };
/** One spelling per place: case, spaces and punctuation at the ends do not count. */
export const placeKey = (label: string) => label.normalize("NFKC").trim().replace(/^[\s"'“”「」()（）]+|[\s"'“”「」()（）.,。、]+$/g, "").replace(/\s+/g, " ").toLowerCase();
const isPlace = (data: RecordData) => data.kind === "place" && typeof data.label === "string";
/** Pins for the place mentions that have been found, grouped by place, with the entries that mention each. */
export function pinsOf(mentions: StoredRecord[], shownEntries: Set<string>): PlacePin[] {
  const pins = new Map<string, PlacePin>();
  for (const m of mentions) {
    const d = m.data;
    if (!isPlace(d) || d.geo !== "found" || typeof d.lat !== "number" || typeof d.lon !== "number") continue;
    const entry = String(d.entry);
    if (!shownEntries.has(entry)) continue;
    const key = placeKey(String(d.label));
    const pin = pins.get(key) ?? { key, label: String(d.label), lat: d.lat, lon: d.lon, entries: [] };
    if (!pin.entries.includes(entry)) pin.entries.push(entry);
    pins.set(key, pin);
  }
  return [...pins.values()].sort((a, b) => b.entries.length - a.entries.length || a.label.localeCompare(b.label));
}
/** Place names not looked up yet (one per spelling). */
export function waitingPlaces(mentions: StoredRecord[]) {
  const names = new Map<string, string>();
  for (const m of mentions) {
    const key = placeKey(String(m.data.label));
    if (isPlace(m.data) && m.data.geo === undefined && !names.has(key)) names.set(key, String(m.data.label).trim());
  }
  return names;
}
export type PlaceDeps = { fetch: typeof fetch; wait: (ms: number) => Promise<void>; version: string };
const defaultDeps: PlaceDeps = { fetch, wait: (ms) => new Promise((r) => setTimeout(r, ms)), version: process.env.NEXT_PUBLIC_APP_VERSION || "dev" };
/** Where Nominatim puts a place name, or null when it finds nothing. Throws when it can't be reached. */
export async function geocode(name: string, locale: string, deps: PlaceDeps = defaultDeps) {
  const url = new URL("https://nominatim.openstreetmap.org/search");
  url.searchParams.set("q", name.slice(0, 160));
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("limit", "1");
  url.searchParams.set("accept-language", locale === "zh-CN" ? "zh" : locale === "ja" ? "ja" : "en");
  const response = await deps.fetch(url, {
    headers: { "user-agent": `Albarque/${deps.version} (+https://albarque.com)`, accept: "application/json" },
    signal: AbortSignal.timeout(10_000), redirect: "error", cache: "no-store",
  });
  if (!response.ok) throw new Error(`nominatim ${response.status}`);
  const [hit] = await response.json() as { lat?: string; lon?: string }[];
  const lat = Number(hit?.lat), lon = Number(hit?.lon);
  return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat: Math.round(lat * 1e5) / 1e5, lon: Math.round(lon * 1e5) / 1e5 } : null;
}
/** How many names one call looks up (about a second each), so a request stays short; the page asks again for more. */
export const LOOKUPS_PER_CALL = 8;
/** Looks up the next few waiting place names and keeps the answers on every mention of each. */
export async function lookUpPlaces(context: ExtensionContext, locale: string, deps: PlaceDeps = defaultDeps) {
  const companion = context.manifest.companion;
  if (!companion) return { looked: 0, waiting: 0 };
  const mentions = await context.records.list(companion.mentions, {});
  const waiting = waitingPlaces(mentions);
  let looked = 0;
  for (const [key, name] of [...waiting].slice(0, LOOKUPS_PER_CALL)) {
    if (looked) await deps.wait(1100);
    const spot = await geocode(name, locale, deps);
    for (const m of mentions.filter((x) => isPlace(x.data) && x.data.geo === undefined && placeKey(String(x.data.label)) === key)) {
      await context.records.update(companion.mentions, m.id, spot ? { geo: "found", lat: spot.lat, lon: spot.lon } : { geo: "none" });
    }
    looked++;
  }
  return { looked, waiting: waiting.size - looked };
}
/** Takes a pin off the map (every mention with that name); it is not looked up again. */
export async function hidePlace(context: ExtensionContext, key: string) {
  const companion = context.manifest.companion;
  if (!companion) return 0;
  const mentions = (await context.records.list(companion.mentions, {})).filter((m) => isPlace(m.data) && placeKey(String(m.data.label)) === key);
  for (const m of mentions) await context.records.update(companion.mentions, m.id, { geo: "hidden" });
  return mentions.length;
}
