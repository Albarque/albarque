"use client";
import type { RecordData } from "@/lib/extensions/records";
import type { ExtensionManifest, ExtensionTemplate, JournalFields } from "@/lib/extensions/manifest";
import type { StoredRecord } from "@/lib/server/extensions/store";
import type { CompanionSettings } from "@/lib/extensions/companion";
import { deviceTimeZone } from "../extensions-client";
export type JournalConfig = { manifest: ExtensionManifest; collection: string; fields: JournalFields };
async function json<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error((body as { error?: string }).error ?? "unavailable"), { status: response.status, body });
  return body as T;
}
const base = (id: string) => `/api/extensions/${encodeURIComponent(id)}`;
export const journalApi = {
  mediaSrc: (extensionId: string, mediaId: string) => `${base(extensionId)}/media/${encodeURIComponent(mediaId)}`,
  uploadMedia: (extensionId: string, blob: Blob) => fetch(`${base(extensionId)}/media`, { method: "POST", headers: { "Content-Type": blob.type || "application/octet-stream" }, body: blob })
    .then((r) => json<{ media: { id: string } }>(r)).then((r) => r.media.id),
  day: (extensionId: string, collection: string, date: string) => fetch(`${base(extensionId)}/records?collection=${encodeURIComponent(collection)}&from=${date}&to=${date}`, { cache: "no-store" })
    .then((r) => json<{ records: StoredRecord[] }>(r)).then((r) => r.records),
  /** Every record from one date to another, a month at a time (the records route returns up to 200 per call). */
  range: async (extensionId: string, collection: string, from: string, to: string) => {
    const months: [string, string][] = [];
    for (let start = `${from.slice(0, 7)}-01`; start <= to; start = shiftMonth(start, 1)) {
      const end = shiftDate(shiftMonth(start, 1), -1);
      months.push([start < from ? from : start, end > to ? to : end]);
    }
    const parts = await Promise.all(months.map(([a, b]) => fetch(`${base(extensionId)}/records?collection=${encodeURIComponent(collection)}&from=${a}&to=${b}`, { cache: "no-store" })
      .then((r) => json<{ records: StoredRecord[] }>(r)).then((r) => r.records)));
    return parts.flat();
  },
  add: (extensionId: string, collection: string, data: RecordData) => fetch(`${base(extensionId)}/records`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ collection, data, timeZone: deviceTimeZone() }),
  }).then((r) => json<{ record: StoredRecord }>(r)).then((r) => r.record),
  update: (extensionId: string, collection: string, recordId: string, data: RecordData) => fetch(`${base(extensionId)}/records/${encodeURIComponent(recordId)}`, {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ collection, data }),
  }).then((r) => json<{ record: StoredRecord }>(r)).then((r) => r.record),
  remove: (extensionId: string, collection: string, recordId: string, forget = false) => fetch(`${base(extensionId)}/records/${encodeURIComponent(recordId)}?collection=${encodeURIComponent(collection)}${forget ? "&forget=1" : ""}`, { method: "DELETE" })
    .then((r) => json<{ ok: true }>(r)),
};
const post = (url: string, body: unknown, method = "POST") => fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
/** Alba's part in a journal (the manifest's companion). */
export const companionApi = {
  settings: (extensionId: string, patch: Partial<CompanionSettings>) => post(`${base(extensionId)}/companion`, patch, "PATCH")
    .then((r) => json<{ settings: CompanionSettings }>(r)).then((r) => r.settings),
  decide: (extensionId: string, recordId: string, decision: "keep" | "discard" | "always") => post(`${base(extensionId)}/companion/entries/${encodeURIComponent(recordId)}`, { decision }).then((r) => json<{ ok: true }>(r)),
  answer: (extensionId: string, recordId: string, answer: string | null) => post(`${base(extensionId)}/companion/prompts/${encodeURIComponent(recordId)}`, { answer }).then((r) => json<{ ok: true }>(r)),
  removeMention: (extensionId: string, mentionId: string) => fetch(`${base(extensionId)}/companion/mentions/${encodeURIComponent(mentionId)}`, { method: "DELETE" }).then((r) => json<{ ok: true }>(r)),
};
/** The options of the mark field (a mood), best first, with their icons and labels. */
export function markOptions(config: JournalConfig, locale: string) {
  const field = config.fields.mark ? config.manifest.collections.find((c) => c.id === config.collection)?.fields.find((f) => f.name === config.fields.mark) : undefined;
  return (field?.options ?? []).map((key) => ({
    key,
    icon: field?.optionIcons?.[key] ?? "",
    label: field?.optionLabels?.[key]?.[locale as "en"] ?? field?.optionLabels?.[key]?.en ?? key,
  }));
}
export function templateOf(manifest: ExtensionManifest, id: string | null | undefined): ExtensionTemplate | undefined {
  return manifest.templates?.find((t) => t.id === id) ?? manifest.templates?.[0];
}
/** YYYY-MM-DD in the device's own time zone. */
export function localToday(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}
export function shiftDate(date: string, days: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
export function shiftMonth(date: string, months: number) {
  const [y, m] = date.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + months, 1));
  return d.toISOString().slice(0, 10);
}
export function formatDay(date: string, locale: string, options: Intl.DateTimeFormatOptions = { weekday: "long", month: "long", day: "numeric" }) {
  return new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
}
const MAX_SIDE = 2000;
/**
 * A photo made ready to keep: turned upright, at most 2000 px on its long side,
 * as JPEG. Large phone photos shrink from several MB to a few hundred KB.
 */
export async function preparePhoto(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && file.size < 1_500_000 && (file.type === "image/jpeg" || file.type === "image/webp")) return file;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("no canvas");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("encode"))), "image/jpeg", 0.86));
  } finally {
    bitmap.close();
  }
}
