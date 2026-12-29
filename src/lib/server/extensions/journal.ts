import { matchesTerms } from "@/lib/extensions/journal-search";
import { richTextPlain } from "@/lib/extensions/journal";
import type { JournalFields } from "@/lib/extensions/manifest";
import { mentionsOf } from "./companion-records";
import { companionFlags, journalDays, journalEntry, mentionOf, monthEnd, shown, type CompanionFlags, type ExtensionContext, type JournalDay, type JournalEntry } from "./runtime";
import { ExtensionError, type StoredRecord } from "./store";
/**
 * Reading a diary a page at a time: every entry in full, newest first, with
 * search over all of its words. Used by the pages only, behind the lock.
 */

/** Where the next page starts: a day, and how many of that day's records came before. */
export type JournalCursor = { to: string; skip: number };
export type JournalQuery = { from?: string; to?: string; skip?: number; limit?: number; terms?: string[]; mark?: string; photos?: boolean };
export type JournalPage = { entries: JournalEntry[]; next: JournalCursor | null; companion?: CompanionFlags };
export const JOURNAL_PAGE = 500;

/** The collection the extension's composer writes to. */
function journalOf(context: ExtensionContext): { collection: string; fields: JournalFields } {
  for (const view of context.manifest.views) for (const block of view.blocks) if (block.type === "composer") return block;
  throw new ExtensionError("not_found");
}
function wanted(fields: JournalFields, query: JournalQuery) {
  const visible = shown(fields);
  return (record: StoredRecord) => visible(record)
    && (!query.mark || (fields.mark !== undefined && record.data[fields.mark] === query.mark))
    && (!query.photos || Boolean(fields.media && record.data[fields.media]))
    && (!query.terms?.length || matchesTerms(richTextPlain(record.data[fields.text]), query.terms));
}
export async function journalPage(context: ExtensionContext, query: JournalQuery = {}): Promise<JournalPage> {
  const { collection, fields } = journalOf(context);
  const keep = wanted(fields, query);
  const limit = Math.max(1, Math.min(query.limit ?? 20, JOURNAL_PAGE));
  const to = query.to ?? context.today;
  // Filters can skip many records, so those reads are larger.
  const size = query.terms?.length || query.mark || query.photos ? JOURNAL_PAGE : limit + 1;
  const found: StoredRecord[] = [];
  const companion = companionFlags(context, collection);
  let next: JournalCursor | null = null;
  let day = to, onDay = query.skip ?? 0;
  read: for (let offset = query.skip ?? 0; ; offset += size) {
    const records = await context.records.list(collection, { from: query.from, to, limit: size, offset });
    for (const record of records) {
      const date = journalEntry(context, collection, fields, record).date;
      if (date !== day) { day = date; onDay = 0; }
      if (keep(record)) {
        if (found.length === limit) { next = { to: day, skip: onDay }; break read; }
        found.push(record);
      }
      onDay++;
    }
    if (records.length < size) break;
  }
  const entries = found.map((record) => journalEntry(context, collection, fields, record, true));
  if (companion && entries.length) {
    const mentions = await mentionsOf(context, entries.map((e) => e.id), entries[entries.length - 1].date, entries[0].date);
    for (const entry of entries) entry.mentions = mentions.filter((m) => m.data.entry === entry.id).map(mentionOf);
  }
  return { entries, next, ...(companion ? { companion } : {}) };
}
/** One month's days, for the calendar beside the entries. */
export async function journalMonth(context: ExtensionContext, month: string): Promise<{ month: string; days: JournalDay[] }> {
  const { collection, fields } = journalOf(context);
  return { month, days: journalDays(context, collection, fields, await context.records.list(collection, { from: `${month}-01`, to: monthEnd(month) })) };
}
