// @vitest-environment node
import { describe, expect, it } from "vitest";
import { isNotificationRule, isNotificationRuleSaved, isWellFormedNotificationRule, notificationRuleGroups, notificationRuleTarget } from "./email-notification-rule";
import type { EmailTriageRuleCondition, EmailTriageRuleConditionGroup, EmailTriageRuleTarget } from "./email-types";

const account: EmailTriageRuleCondition = { matchType: "account", matchValue: "account" };
const sender: EmailTriageRuleCondition = { matchType: "exact_sender", matchValue: "alerts@example.test" };
const pattern: EmailTriageRuleCondition = { matchType: "notification_pattern", matchValue: "weekly build report" };
const group = (...conditions: EmailTriageRuleCondition[]): EmailTriageRuleConditionGroup => ({ conditions });

describe("notification rules", () => {
  it("route to FYI", () => {
    expect(notificationRuleTarget).toEqual({ kind: "workflow", view: "fyi" });
    expect(Object.isFrozen(notificationRuleTarget)).toBe(true);
  });

  it("match one mailbox, sender and lower-cased pattern", () => {
    expect(notificationRuleGroups({ accountId: "account", sender: "alerts@example.test", pattern: "Weekly Build Report" }))
      .toEqual([group(account, sender, pattern)]);
  });

  it.each([
    { name: "a pattern", groups: [group(account, sender, pattern)], expected: true },
    { name: "a pattern used only as an exception", groups: [group(account, sender, { ...pattern, negated: true })], expected: true },
    { name: "no pattern", groups: [group(account, sender)], expected: false },
  ])("count a rule with $name as a notification rule: $expected", ({ groups, expected }) => {
    expect(isNotificationRule(groups)).toBe(expected);
  });

  const fyi: EmailTriageRuleTarget = { kind: "workflow", view: "fyi" };
  it.each([
    { name: "the suggested rule", groups: notificationRuleGroups({ accountId: "account", sender: "alerts@example.test", pattern: "Weekly build report" }), target: notificationRuleTarget, expected: true },
    { name: "two complete groups", groups: [group(account, sender, pattern), group(pattern, sender, account, { matchType: "subject_contains", matchValue: "nightly" })], target: fyi, expected: true },
    { name: "a target other than FYI", groups: [group(account, sender, pattern)], target: { kind: "workflow", view: "important" } as EmailTriageRuleTarget, expected: false },
    { name: "a category target", groups: [group(account, sender, pattern)], target: { kind: "category", labelId: "cat", workflowView: "fyi" } as EmailTriageRuleTarget, expected: false },
    { name: "a \"never put in\" FYI target", groups: [group(account, sender, pattern)], target: { kind: "exclude_workflow", view: "fyi" } as EmailTriageRuleTarget, expected: false },
    { name: "no mailbox", groups: [group(sender, pattern)], target: fyi, expected: false },
    { name: "the sender only as an exception", groups: [group(account, { ...sender, negated: true }, pattern)], target: fyi, expected: false },
    { name: "a group without the pattern", groups: [group(account, sender, pattern), group(account, sender)], target: fyi, expected: false },
    { name: "a meaning condition", groups: [group(account, sender, pattern, { matchType: "semantic_matches", matchValue: "build news" })], target: fyi, expected: false },
  ])("accept $name: $expected", ({ groups, target, expected }) => {
    expect(isWellFormedNotificationRule(groups, target)).toBe(expected);
  });

  it.each([
    { name: "a saved group with the same conditions", saved: [{ groups: [group(pattern, sender, account)] }], expected: true },
    { name: "a saved group with more conditions", saved: [{ groups: [group(account), group(account, sender, pattern, { matchType: "list_id", matchValue: "builds" })] }], expected: true },
    { name: "a saved group that excepts the sender", saved: [{ groups: [group(account, { ...sender, negated: true }, pattern)] }], expected: false },
    { name: "a saved group for another sender", saved: [{ groups: [group(account, { ...sender, matchValue: "other@example.test" }, pattern)] }], expected: false },
    { name: "conditions split across groups", saved: [{ groups: [group(account, sender), group(pattern)] }], expected: false },
    { name: "no saved rules", saved: [], expected: false },
  ])("treat the proposal as saved given $name: $expected", ({ saved, expected }) => {
    expect(isNotificationRuleSaved(saved, group(account, sender, pattern))).toBe(expected);
  });
});
