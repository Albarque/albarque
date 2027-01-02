import type { ExtensionCompanion } from "@/lib/extensions/manifest";
import type { RecordData } from "@/lib/extensions/records";
import type { ExtensionContext } from "./runtime";
export const isAlbaEntry = (companion: ExtensionCompanion, data: RecordData) => data[companion.fields.author] === "alba";
export const isPendingAlba = (companion: ExtensionCompanion, data: RecordData) => isAlbaEntry(companion, data) && data[companion.fields.status] === "proposed";
/**
 * How far back to look for pending proposals, by the day they are dated. One can be written long after that day
 * and still waits its full days, so this reaches well past them.
 */
export const PROPOSAL_LOOKBACK = 60;
/**
 * The day a proposal's waiting time counts from: the later of the day it is about and the day it was written.
 * A late recap (dated Sunday, written on Wednesday) still gets its full days on Today.
 */
export function proposalDay(record: { data: RecordData; createdAt: string }, dateField: string) {
  const date = typeof record.data[dateField] === "string" ? String(record.data[dateField]) : "";
  const written = record.createdAt.slice(0, 10);
  return written > date ? written : date;
}
/** Mentions of some entries. Each keeps the day its entry was read on, so one that was moved since is found by the entry alone. */
export async function mentionsOf(context: ExtensionContext, entryIds: string[]) {
  const companion = context.manifest.companion;
  if (!companion) return [];
  if (!entryIds.length) return [];
  const wanted = new Set(entryIds);
  return (await context.records.list(companion.mentions, { match: { field: "entry", values: entryIds } })).filter((m) => wanted.has(String(m.data.entry)));
}
