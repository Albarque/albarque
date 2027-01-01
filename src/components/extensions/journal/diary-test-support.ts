import { cleanup } from "@testing-library/react";
import { vi } from "vitest";
import { isBlankEntry, mediaIds, mergeMediaIds, mergeRichText } from "@/lib/extensions/journal";
import { diaryExtension } from "@/lib/extensions/bundled/diary";
import type { JournalPage } from "@/lib/server/extensions/journal";
import type { JournalEntry } from "@/lib/server/extensions/runtime";
import type { StoredRecord } from "@/lib/server/extensions/store";
import { journalApi, type PageQuery } from "./journal-client";
/** A diary kept in memory behind the pages' requests, so a test can check what is really stored. */

export const fields = diaryExtension.calendarLayer!.fields;
export const words = (...text: string[]) => JSON.stringify({ v: 1, blocks: text.map((t) => ({ t: "p", text: t })) });
export const photo = (n: number) => `m_${String(n).padStart(24, "0")}.png`;
export const failure = (status: number, error = "") => Object.assign(new Error(error), { status, body: { error } });
export const png = (name = "a.png") => new File(["x"], name, { type: "image/png" });

export function fakeDiary() {
  const records = new Map<string, StoredRecord>();
  let clock = Date.parse("2026-12-30T08:00:00Z"), made = 0;
  const now = () => new Date(clock += 1000).toISOString();
  const put = (id: string, data: Record<string, unknown>) => {
    const at = now();
    const record = { id, collection: "entries", data: data as never, source: null, createdAt: records.get(id)?.createdAt ?? at, updatedAt: at } as unknown as StoredRecord;
    records.set(id, record);
    return record;
  };
  const text = (id: string) => (JSON.parse(String(records.get(id)?.data.body ?? '{"blocks":[]}')) as { blocks: { text: string }[] }).blocks.map((b) => b.text).join("|");
  const entryOf = ({ id, data, createdAt, updatedAt }: StoredRecord): JournalEntry =>
    ({ id, date: String(data.date), excerpt: text(id), mark: data.mood ?? null, media: mediaIds(data.photos), data, createdAt, updatedAt }) as unknown as JournalEntry;
  const list = ({ from, to, mark, photos, query }: PageQuery = {}) => [...records.values()]
    .filter(({ data }) => !isBlankEntry(fields, data) && String(data.date) >= (from ?? "") && String(data.date) <= (to ?? "9999") && (!mark || data.mood === mark) && (!photos || data.photos))
    .filter((r) => !query || text(r.id).toLowerCase().includes(query.toLowerCase()))
    .sort((a, b) => String(b.data.date).localeCompare(String(a.data.date))).map(entryOf);
  const keyed = new Map<string, string>();
  /** A change to an entry as the server makes it: what another window did to the words and photos stays. */
  const change = (id: string, data: Record<string, unknown>, was?: Record<string, unknown>) => {
    const now = records.get(id)!.data;
    return put(id, { ...now, ...data, ...(was && "photos" in data ? { photos: mergeMediaIds(was.photos, data.photos, now.photos) } : {}), ...(was && "body" in data ? { body: mergeRichText(was.body, data.body, now.body) } : {}) });
  };
  const api = {
    add: vi.spyOn(journalApi, "add").mockImplementation(async (_e, _c, data, { key = "", was } = {}) => {
      const known = keyed.get(key);
      if (known && records.has(known)) return change(known, data, was);
      const record = put(`rec_new_${++made}`, data);
      if (key) keyed.set(key, record.id);
      return record;
    }),
    update: vi.spyOn(journalApi, "update").mockImplementation(async (_e, _c, id, data, { was } = {}) => {
      if (!records.has(id)) throw failure(404, "not_found");
      return change(id, data, was);
    }),
    day: vi.spyOn(journalApi, "day").mockImplementation(async (_e, _c, date) => [...records.values()].filter((r) => r.data.date === date)),
    remove: vi.spyOn(journalApi, "remove").mockImplementation(async (_e, _c, id) => { if (!records.delete(id)) throw failure(404, "not_found"); return { ok: true }; }),
    page: vi.spyOn(journalApi, "page").mockImplementation(async (_e, query): Promise<JournalPage> => ({ entries: list(query), next: null })),
    month: vi.spyOn(journalApi, "month").mockImplementation(async (_e, month) => ({ month, days: list().filter((e) => e.date.startsWith(month)).map((e) => ({ date: e.date, mark: e.mark, media: null, excerpt: e.excerpt, count: 1 })) })),
    upload: vi.spyOn(journalApi, "uploadMedia").mockImplementation(async () => photo(900 + ++made)),
  };
  return { records, put, list, text, api, photos: (id: string) => mediaIds(records.get(id)?.data.photos) };
}
export type FakeDiary = ReturnType<typeof fakeDiary>;

/** Leaves the page and lets it save, so nothing it still holds is written into the next test's diary. */
export async function putAway() {
  cleanup();
  await vi.advanceTimersByTimeAsync(60_000);
  vi.useRealTimers();
  vi.restoreAllMocks();
}

/** jsdom has no dialogs. */
export function fakeDialogs() {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.removeAttribute("open"); };
}
