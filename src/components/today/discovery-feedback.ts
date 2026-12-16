import { category, groups, scoreFeedback, weights, type Group, type Outcome } from "./manual-discovery-feedback";
import type { DiscoveryIdea } from "@/lib/discovery";
import type { TodayState } from "./today-state";
import { discoveryReminders } from "./discovery-reminders";
import { suggestionQueue, type QueuedSuggestion, type SuggestionQueueOptions } from "./suggestion-queue";
const day = 86400000;
const limit = 60;
const digest = (key: unknown): key is string => typeof key === "string" && /^[a-f0-9]{64}$/.test(key);
const dismissal = (outcome: Outcome) => outcome === "dismissed" || outcome === "handled" || outcome === "irrelevant";
export type SuggestionChoice = { key: string; repeat?: string; group: Group; outcome: Outcome; at: number };
type Change = (update: (current: TodayState) => TodayState) => void;
// Only keep opaque identifiers and coarse decisions. Stored data is untrusted.
// An absent list means the owner has never opted in or has switched it off.
function recent(state: TodayState | undefined, now: number) {
  const entries = state?.suggestionChoices;
  if (!Array.isArray(entries)) return;
  const choices: SuggestionChoice[] = [];
  for (const entry of entries.slice(0, limit)) {
    if (!entry || !digest(entry.key) || !groups.includes(entry.group) ||
        typeof entry.outcome !== "string" || !Object.hasOwn(weights, entry.outcome) ||
        !Number.isSafeInteger(entry.at) || entry.at > now || entry.at <= now - 30 * day) continue;
    const { key, group, outcome, at, repeat } = entry;
    choices.push({ key, group, outcome, at, ...(digest(repeat) && { repeat }) });
  }
  return choices;
}
export function discoveryFeedback(state: TodayState | undefined, change: Change, clock = Date.now) {
  const now = clock();
  const choices = recent(state, now);
  function update(edit: (entries: SuggestionChoice[], at: number) => SuggestionChoice[]) {
    if (!choices) return;
    change(current => {
      // An approval can finish after another tab has recorded a newer choice.
      const at = clock();
      const entries = recent(current, at);
      return entries ? { ...current, suggestionChoices: edit(entries, at) } : current;
    });
  }
  const reminders = discoveryReminders(state, change, clock);
  const { stats, repeated, priority } = scoreFeedback(choices, now, limit, token => !!reminders.get(token));
  return {
    enabled: !!choices,
    stats, repeated, reminders,
    reason: (key: string) => choices?.find(item => item.key === key && dismissal(item.outcome))?.outcome,
    order: (ideas: DiscoveryIdea[]) => choices?.length || ideas.some(idea => reminders.get(idea.reminder?.token)) ? [...ideas].sort((a, b) => priority(b) - priority(a)) : ideas,
    /** The suggestions to show now, read from these choices and reminders. */
    queue: <T extends QueuedSuggestion>(items: readonly T[], options: SuggestionQueueOptions<T>) =>
      suggestionQueue(items, { repeated, reminders }, options),
    enable(on: boolean) {
      change(current => ({ ...current, suggestionChoices: on ? recent(current, clock()) ?? [] : undefined }));
    },
    forget(group?: Group) {
      update(entries => group ? entries.filter(item => item.group !== group) : []);
    },
    restore(key?: string) {
      update(entries => entries.filter(item => !dismissal(item.outcome) || (key && item.key !== key)));
    },
    record(idea: DiscoveryIdea, outcome: Outcome) {
      const group = category(idea);
      const { evidenceKey: key, repeatKey: repeat } = idea;
      if (!group || !digest(key)) return;
      // Keep any previous save behind a dismissal so Undo can restore it.
      update((entries, at) => {
        const entry = { key, group, outcome, at, ...(digest(repeat) && { repeat }) };
        return [entry, ...entries.filter(item => item.key !== key ||
          (dismissal(outcome) && !dismissal(item.outcome)))].slice(0, limit);
      });
    },
  };
}
export type DiscoveryFeedback = ReturnType<typeof discoveryFeedback>;
