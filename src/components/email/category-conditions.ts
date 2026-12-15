import type { EmailTriageRuleConditionGroup } from "@/lib/email-types";
/** The starting condition for a category that is sorted by rules instead of AI. */
export function emptyCategoryConditionGroups(): EmailTriageRuleConditionGroup[] {
  return [{ conditions: [{ matchType: "exact_sender", matchValue: "" }] }];
}
/** Keeps the conditions that have a value, and the groups that still hold one. */
export function filledConditionGroups(groups: EmailTriageRuleConditionGroup[]): EmailTriageRuleConditionGroup[] {
  return groups
    .map((group) => ({ conditions: group.conditions.map((condition) => ({ ...condition, matchValue: condition.matchValue.trim() })).filter((condition) => condition.matchValue && condition.matchType !== "semantic_matches") }))
    .filter((group) => group.conditions.length > 0);
}
