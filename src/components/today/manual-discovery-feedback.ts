import type { DiscoveryIdea } from "@/lib/discovery";
import type { SuggestionChoice } from "./discovery-feedback";
export const groups = ["question", "update", "suggestion", "noteAddition", "creation", "edition"] as const;
export type Group = typeof groups[number];
export const weights = { saved: 0, edited: 0, dismissed: 0, handled: 0, irrelevant: 0 };
export type Outcome = keyof typeof weights;
export function category(idea: DiscoveryIdea): Group | undefined {
  if (idea.kind === "conflict") return;
  return idea.target ? "noteAddition" : idea.work ? "edition" : idea.kind;
}
export function scoreFeedback(choices: SuggestionChoice[] | undefined, now: number, limit: number,
  hasReminder: (token: string) => boolean) { return { stats: new Map<Group, Record<Outcome, number> & { score: number }>(), repeated: (_key?: string) => false, priority: (_idea: DiscoveryIdea) => 0 }; }
