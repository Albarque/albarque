import { emptyDoc, serializeRichText } from "@/lib/extensions/journal";
import type { JournalEntry } from "@/lib/server/extensions/runtime";
import { useSyncExternalStore } from "react";
import { draftFor, draftShape, draftsMissingFrom, EntryDraft, type DraftTarget } from "./drafts";
import type { EntryExtras, Privacy } from "./Editor";
import type { JournalConfig } from "./journal-client";
import { appendText, fits } from "./rich-text-edits";
/** An entry in a list on screen, with the draft that saves it. */
export type Item = { key: string; draft: EntryDraft; extras: EntryExtras; writtenAt?: string };

const targetOf = ({ manifest, collection, fields }: JournalConfig, date: string): DraftTarget =>
  ({ extensionId: manifest.id, collection, fields, date, dateField: manifest.collections.find((c) => c.id === collection)?.dateField ?? "date" });
const itemOf = (draft: EntryDraft, entry?: JournalEntry): Item =>
  ({ key: entry?.id ?? draft.entryId ?? crypto.randomUUID(), draft, writtenAt: entry?.createdAt, extras: { mentions: entry?.mentions, earlier: entry?.earlier } });
export const listedItem = (config: JournalConfig, entry: JournalEntry) =>
  itemOf(draftFor(targetOf(config, entry.date), { id: entry.id, data: entry.data ?? {}, updatedAt: entry.updatedAt }), entry);
/** A day's entries, with any this page wrote that the server's list doesn't have yet. */
export function dayItems(config: JournalConfig, date: string, entries: JournalEntry[]): Item[] {
  const missing = draftsMissingFrom(targetOf(config, date), new Set(entries.map((e) => e.id)));
  return [...missing.map((draft) => itemOf(draft)), ...entries.map((entry) => listedItem(config, entry))];
}
/** A page nothing is written on yet. It becomes an entry with its first word, mood or photo. */
export function newItem(config: JournalConfig, date: string, companion?: Privacy): Item {
  const { author, private: mark } = config.fields;
  return itemOf(new EntryDraft(targetOf(config, date), null, { ...(author ? { [author]: "you" } : {}), ...(mark && companion ? { [mark]: companion.defaultPrivate } : {}) }));
}
/**
 * Spoken words that no longer fit in `full`, as another entry for its day, as private as that one. One that Alba
 * doesn't read because it is an `earlier` one is private too, and without a mark the setting for new entries counts.
 */
export function goOn(config: JournalConfig, full: EntryDraft, spoken: string, earlier = false): Item | null {
  const { author, private: mark, text } = config.fields;
  const words = appendText(emptyDoc(), spoken);
  // Another account may have signed in while the recording was written down.
  if (!full.usable || !fits(words)) return null;
  const secret = mark && (earlier || full.data[mark]);
  const draft = new EntryDraft(targetOf(config, full.target.date), null, { ...(author ? { [author]: "you" } : {}), ...(mark && typeof secret === "boolean" ? { [mark]: secret } : {}) });
  draft.write({ [text]: serializeRichText(words) });
  return itemOf(draft);
}
/**
 * What a list shows of its entries, as they are now: not the deleted ones, nor one emptied of
 * everything, unless it is being written in, a photo is on its way to it, or there is something to say about one.
 */
export function useShown(items: Item[], hidden: ReadonlySet<string>, editing: string | null): Item[] {
  useSyncExternalStore(draftShape.subscribe, draftShape.get, draftShape.get);
  return items.filter(({ key, draft }) => !draft.removed && !(draft.entryId && hidden.has(draft.entryId)) && (key === editing || !draft.blank || draft.pending));
}
