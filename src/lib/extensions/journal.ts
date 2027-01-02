/**
 * Rich text and media values for extension records, shared by the server
 * (checking what is saved) and the client (editing and drawing it).
 *
 * Rich text is a small block document kept as JSON text, never HTML, so it can
 * be shown without sanitising markup and read by the model as plain text.
 * Media fields hold ids of files kept in Albarque's data folder.
 */

import type { JournalFields } from "./manifest";
export const RICH_BLOCK_TYPES = ["p", "h", "li", "todo", "quote"] as const;
export type RichBlockType = (typeof RICH_BLOCK_TYPES)[number];
export type RichBlock = { t: RichBlockType; text: string; done?: boolean };
export type RichDoc = { v: 1; blocks: RichBlock[] };
export const RICH_LIMITS = { blocks: 400, blockText: 4000, total: 40_000 };
/** Photos and drawings one media field may hold. */
export const MEDIA_LIMIT = 12;
/** A media id: random hex and the file type, as the host names the file. */
export const MEDIA_ID = /^m_[a-f0-9]{24}\.(jpg|png|webp)$/;
export function emptyDoc(): RichDoc {
  return { v: 1, blocks: [{ t: "p", text: "" }] };
}
/**
 * A rich text value as a document. Plain text (from a model or an old value)
 * becomes paragraphs, one per line. Returns null for anything else.
 */
export function parseRichText(value: unknown): RichDoc | null {
  if (value === null || value === undefined || value === "") return emptyDoc();
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.startsWith("{")) {
    let parsed: unknown;
    try { parsed = JSON.parse(trimmed); } catch { return null; }
    const doc = parsed as Partial<RichDoc>;
    if (!doc || doc.v !== 1 || !Array.isArray(doc.blocks) || doc.blocks.length > RICH_LIMITS.blocks) return null;
    const blocks: RichBlock[] = [];
    for (const raw of doc.blocks as unknown[]) {
      const block = raw as Partial<RichBlock>;
      if (!block || typeof block !== "object" || !RICH_BLOCK_TYPES.includes(block.t as RichBlockType) || typeof block.text !== "string") return null;
      if (block.text.length > RICH_LIMITS.blockText) return null;
      // Control characters other than tab never belong in a line of text.
      const text = block.text.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "");
      blocks.push(block.t === "todo" ? { t: "todo", text, done: block.done === true } : { t: block.t as RichBlockType, text });
    }
    return { v: 1, blocks: blocks.length ? blocks : emptyDoc().blocks };
  }
  const lines = value.replace(/\r\n?/g, "\n").split("\n").map((line) => line.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ""));
  if (lines.length > RICH_LIMITS.blocks || lines.some((line) => line.length > RICH_LIMITS.blockText)) return null;
  return { v: 1, blocks: lines.map((text) => ({ t: "p" as const, text })) };
}
/** The stored form of a document: compact JSON, or null when it holds no text. */
export function serializeRichText(doc: RichDoc): string | null {
  const blocks = trimEmptyEnds(doc.blocks);
  if (!blocks.some((b) => b.text.trim())) return null;
  return JSON.stringify({ v: 1, blocks: blocks.map((b) => (b.t === "todo" ? { t: b.t, text: b.text, done: Boolean(b.done) } : { t: b.t, text: b.text })) });
}
function trimEmptyEnds(blocks: RichBlock[]) {
  let start = 0, end = blocks.length;
  while (start < end && !blocks[start].text.trim()) start++;
  while (end > start && !blocks[end - 1].text.trim()) end--;
  return blocks.slice(start, end);
}
/** The words of a rich text value, one block per line, for lists, search and the model. */
export function richTextPlain(value: unknown, maxLength = Infinity): string {
  const doc = parseRichText(value);
  if (!doc) return "";
  const text = doc.blocks.map((b) => (b.t === "li" ? `• ${b.text}` : b.t === "todo" ? `${b.done ? "☑" : "☐"} ${b.text}` : b.text)).filter((line) => line.trim()).join("\n");
  return text.length > maxLength ? `${text.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…` : text;
}
/**
 * Whether an entry holds nothing: no words, mood, energy or photos. A page style, a layout or the
 * private mark is not something written. Text that can't be read, such as one that grew too long, is.
 */
export function isBlankEntry(fields: JournalFields, data: Record<string, unknown>) {
  const doc = parseRichText(data[fields.text]);
  return doc !== null && !doc.blocks.some((b) => b.text.trim())
    && !(fields.mark && data[fields.mark]) && !(fields.energy && typeof data[fields.energy] === "number")
    && !(fields.media && mediaIds(data[fields.media]).length);
}
/** Media ids in a media field's stored value, in order. */
export function mediaIds(value: unknown): string[] {
  if (typeof value !== "string" || !value) return [];
  return value.split(",").map((id) => id.trim()).filter((id) => MEDIA_ID.test(id));
}
/** A media field's stored value, or null when it is empty. */
export function joinMediaIds(ids: string[]): string | null {
  const clean = [...new Set(ids.filter((id) => MEDIA_ID.test(id)))].slice(0, MEDIA_LIMIT);
  return clean.length ? clean.join(",") : null;
}
/**
 * A media field after a change made to `was`, when it holds `now` by then. What the change added and
 * took off is applied to `now`, so photos that another window added or removed meanwhile stay that way.
 */
export function mergeMediaIds(was: unknown, wanted: unknown, now: unknown): string | null {
  const before = mediaIds(was), mine = mediaIds(wanted);
  const kept = mediaIds(now).filter((id) => !before.includes(id) || mine.includes(id));
  return joinMediaIds([...kept, ...mine.filter((id) => !before.includes(id))]);
}
/** For each paragraph of `from`, which one of `to` it is, or -1. As many as possible, in order. */
export function matchBlocks(from: RichBlock[], to: RichBlock[]): number[] {
  // How many can still be paired from each two places on.
  const left = Array.from({ length: from.length + 1 }, () => new Uint16Array(to.length + 1));
  for (let i = from.length - 1; i >= 0; i--) for (let j = to.length - 1; j >= 0; j--) left[i][j] = from[i].text === to[j].text ? left[i + 1][j + 1] + 1 : Math.max(left[i + 1][j], left[i][j + 1]);
  const at = from.map(() => -1);
  for (let i = 0, j = 0; i < from.length && j < to.length;) {
    if (from[i].text === to[j].text) at[i++] = j++;
    else if (left[i][j + 1] >= left[i + 1][j]) j++; else i++;
  }
  return at;
}
/** What `side` added between two paragraphs both sides kept, each with how many of the earlier ones it comes after. */
function addedBetween(side: RichBlock[], at: number[], from: number, to: number) {
  let after = from;
  return side.slice(from ? at[from - 1] + 1 : 0, at[to]).flatMap((block, i) => {
    const kept = at.indexOf(i + (from ? at[from - 1] + 1 : 0));
    if (kept >= 0) after = kept + 1;
    return kept >= 0 ? [] : [{ block, after }];
  });
}
/**
 * The paragraphs after `was` was changed to `wanted`, when they are `now` by then. What either side wrote
 * is kept, with both versions of a paragraph that both changed. One that either side took off goes.
 */
export function mergeBlocks(was: RichBlock[], wanted: RichBlock[], now: RichBlock[]): RichBlock[] {
  const mine = matchBlocks(was, wanted), theirs = matchBlocks(was, now), merged: RichBlock[] = [];
  for (let i = 0, from = 0; i <= was.length; i++) {
    if (mine[i] < 0 || theirs[i] < 0) continue;
    const here = addedBetween(wanted, mine, from, i), there = addedBetween(now, theirs, from, i);
    const both = matchBlocks(here.map((h) => h.block), there.map((t) => t.block));
    let next = 0;
    const take = (until: number, after = Infinity) => {
      for (; next < until && there[next].after <= after; next++) {
        const { block } = there[next];
        // The start of a paragraph written here was saved on the way, and isn't another one.
        if (!block.text || !here.some((h) => h.block.text.startsWith(block.text))) merged.push(block);
      }
    };
    here.forEach(({ block, after }, j) => {
      take(both.slice(j).find((n) => n >= 0) ?? there.length, both[j] < 0 ? after : Infinity);
      merged.push(block);
      if (both[j] >= 0) next++;
    });
    take(there.length);
    from = i + 1;
    if (i === was.length) break;
    const kept = wanted[mine[i]];
    merged.push(kept.t === was[i].t && !kept.done === !was[i].done ? now[theirs[i]] : kept);
  }
  return merged;
}
/** A rich text field after a change made to `was`, when it holds `now` by then, as `mergeMediaIds` does for photos. */
export function mergeRichText(was: unknown, wanted: unknown, now: unknown): string | null {
  if (typeof wanted === "string" && (was ?? null) === (now ?? null)) return wanted;
  const [before, mine, theirs] = [was, wanted, now].map((value) => (value ? parseRichText(value)?.blocks ?? [] : []));
  return serializeRichText({ v: 1, blocks: mergeBlocks(before, mine, theirs) });
}
/** The type of an image from its first bytes; only the types the media store keeps. */
export function imageTypeOf(bytes: Uint8Array): "image/png" | "image/jpeg" | "image/webp" | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") return "image/webp";
  return null;
}
export const MEDIA_EXTENSION = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" } as const;
/** Month and day of a YYYY-MM-DD date, for "on this day". */
export function monthDay(date: string) {
  return date.slice(5, 10);
}
/** The same day `months` months earlier, or undefined when that month is too short (no 31 February). */
export function monthsBefore(date: string, months: number) {
  const [y, m, d] = date.split("-").map(Number);
  const total = y * 12 + (m - 1) - months;
  const year = Math.floor(total / 12), month = total % 12 + 1;
  if (d > new Date(Date.UTC(year, month, 0)).getUTCDate()) return undefined;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
/**
 * What "On this day" looks back on: the same day a month and six months ago, and in every earlier
 * year. Returns how far back a day is ("1m", "6m" or "<n>y"), or undefined when it isn't one of them.
 */
export function lookBack(today: string, date: string): string | undefined {
  if (date >= today) return undefined;
  if (monthDay(date) === monthDay(today)) return `${Number(today.slice(0, 4)) - Number(date.slice(0, 4))}y`;
  if (date === monthsBefore(today, 1)) return "1m";
  if (date === monthsBefore(today, 6)) return "6m";
  return undefined;
}
