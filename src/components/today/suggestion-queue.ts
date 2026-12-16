import type { DiscoveryIdea, DiscoveryReminder, DiscoveryWatch } from "@/lib/discovery";
/**
 * Which discovery suggestions to show, in what order, and why one returns.
 * Plain module: no React, no storage. The Trial dialog and the watch notice
 * both read it through `DiscoveryFeedback.queue`, so one rule decides what is
 * hidden, postponed, ranked and repeated.
 */

/** What the queue reads from a suggestion. A `DiscoveryIdea` is one. */
export type QueuedSuggestion = Pick<DiscoveryIdea, "evidenceKey" | "repeatKey"> & {
  reminder?: Pick<DiscoveryReminder, "token">;
};
/** The seam: the stored feedback the queue reads. `discoveryFeedback` provides it. */
export type SuggestionQueueReads = {
  /** Whether the owner was offered this suggestion before. */
  repeated(repeatKey?: string): boolean;
  reminders: {
    /** The owner's reminder for this offer, while it is active. */
    get(token?: string): unknown;
    /** The reminder that still postpones this offer at `asOf`. */
    waiting(token?: string, asOf?: number): { at: number } | undefined;
  };
};
export type SuggestionQueueOptions<T> = {
  /** Evidence keys the owner dismissed. */
  hidden: readonly string[];
  /**
   * When postponements are judged. The notice passes its last status check,
   * so an old response never reveals a postponed offer as local time
   * advances. The Trial dialog leaves it out and judges at the feedback clock.
   */
  asOf?: number;
  /**
   * Ranks the suggestions before the others are filtered out. The Trial
   * dialog ranks offers from the watch only; the notice counts and keeps the
   * offered order.
   */
  rank?: (items: T[]) => T[];
};
/** Why a suggestion is shown again: its reminder came due, or it was offered before. */
export type SuggestionReturn = "reminder" | "repeat";

export function suggestionQueue<T extends QueuedSuggestion>(items: readonly T[], reads: SuggestionQueueReads,
  { hidden, asOf, rank }: SuggestionQueueOptions<T>) {
  const ordered = rank ? rank([...items]) : items;
  const shown = ordered.filter(item => !hidden.includes(item.evidenceKey));
  const postponed = (item: T) => reads.reminders.waiting(item.reminder?.token, asOf);
  const available = shown.filter(item => !postponed(item));
  return {
    /** Suggestions to show now, in order. */
    available,
    /** When the earliest postponed suggestion that is not hidden comes back; `Infinity` when none waits. */
    returnsAt: Math.min(...shown.map(item => postponed(item)?.at ?? Infinity)),
    /**
     * The available suggestion with `key`, or the first one when `key` is not
     * available. `item` is undefined when nothing is available.
     */
    at(key?: string) {
      const index = Math.max(0, available.findIndex(item => item.evidenceKey === key));
      return { index, item: available[index] };
    },
    returning(item: T): SuggestionReturn | undefined {
      return reads.reminders.get(item.reminder?.token) ? "reminder" : reads.repeated(item.repeatKey) ? "repeat" : undefined;
    },
  };
}

/** The watch status as queue entries. The notice knows only the opaque keys. */
export function watchSuggestions({ keys, repeatKeys, reminderKeys }: Pick<DiscoveryWatch, "keys" | "repeatKeys" | "reminderKeys">): QueuedSuggestion[] {
  return keys.map(key => {
    const token = reminderKeys?.[key];
    return { evidenceKey: key, repeatKey: repeatKeys?.[key], ...(token !== undefined && { reminder: { token } }) };
  });
}
