import type { EmailTriageRuleCondition, EmailTriageRuleConditionGroup, EmailTriageRuleMatchType, EmailTriageRuleTarget } from "./email-types";

/**
 * A notification rule quiets one repeating notification. It is a rule set whose
 * groups each name a mailbox, a sender and a subject pattern, and it always
 * routes matching mail to FYI. The suggestion UI, the proposal and the server's
 * check all take that shape from here.
 */
export const notificationRuleTarget: Readonly<{ kind: "workflow"; view: "fyi" }> = Object.freeze({ kind: "workflow", view: "fyi" });

const requiredMatchTypes: readonly EmailTriageRuleMatchType[] = ["notification_pattern", "account", "exact_sender"];

/** The one condition group a notification rule for this mailbox, sender and pattern holds. */
export function notificationRuleGroups(input: { accountId: string; sender: string; pattern: string }): EmailTriageRuleConditionGroup[] {
  return [{ conditions: [
    { matchType: "account", matchValue: input.accountId },
    { matchType: "exact_sender", matchValue: input.sender },
    { matchType: "notification_pattern", matchValue: input.pattern.toLowerCase() },
  ] }];
}

/** A rule set that uses a notification pattern anywhere, even as an exception, is a notification rule. */
export function isNotificationRule(groups: EmailTriageRuleConditionGroup[]) {
  return groups.some(group => group.conditions.some(condition => condition.matchType === "notification_pattern"));
}

export function isNotificationRuleTarget(target: EmailTriageRuleTarget) {
  return target.kind === "workflow" && target.view === notificationRuleTarget.view;
}

/**
 * Whether a notification rule has the shape it must have: it routes to FYI, and
 * every group names a mailbox, a sender and a pattern, none of them as an
 * exception, and uses no meaning condition.
 */
export function isWellFormedNotificationRule(groups: EmailTriageRuleConditionGroup[], target: EmailTriageRuleTarget) {
  return isNotificationRuleTarget(target) && groups.every(group =>
    requiredMatchTypes.every(matchType => group.conditions.some(condition => condition.matchType === matchType && !condition.negated)) &&
    !group.conditions.some(condition => condition.matchType === "semantic_matches"));
}

/** Whether some saved group already holds every condition of the proposed group, none of them as an exception. */
export function isNotificationRuleSaved(savedRules: Array<{ groups: EmailTriageRuleConditionGroup[] }>, proposed: EmailTriageRuleConditionGroup) {
  return savedRules.some(rule => rule.groups.some(group =>
    proposed.conditions.every(condition => group.conditions.some(saved => !saved.negated && sameCondition(saved, condition)))));
}

function sameCondition(left: EmailTriageRuleCondition, right: EmailTriageRuleCondition) {
  return left.matchType === right.matchType && left.matchValue === right.matchValue;
}
