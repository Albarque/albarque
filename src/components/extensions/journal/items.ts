import type { JournalEntry } from "@/lib/server/extensions/runtime";
import { draftFor, draftsMissingFrom, EntryDraft, type DraftTarget } from "./drafts";
import type { EntryExtras, Privacy } from "./Editor";
import type { JournalConfig } from "./journal-client";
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
