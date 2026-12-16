// @vitest-environment node
import { describe, expect, it } from "vitest";
import { notificationRuleGroups, notificationRuleTarget } from "@/lib/email-notification-rule";
import { createEmailTriageRuleSet, decidePersonalTriageRulePlacement, mergePersonalTriageRuleCandidates, type PersonalTriageRuleInputs } from "./email-triage-rules";
import type { EmailMessageTriageRow, EmailTriageRuleRow, SupabaseLike } from "./email-triage-types";

const message: EmailMessageTriageRow = {
  id: "message",
  user_id: "user",
  account_id: "account",
  direction: "incoming",
  sender: "Alerts <alerts@example.test>",
  normalized_from_email: "alerts@example.test",
  recipients: ["me@example.test"],
  subject: "Weekly build report",
  text_body: "All jobs finished.",
  message_id: "<message@example.test>",
  references_header: [],
  attachment_summaries: [],
  list_id: "builds.example.test",
  triage_disposition: "inbox",
  received_at: "2026-12-01T09:00:00Z",
};

function rule(id: string, fields: Partial<EmailTriageRuleRow> = {}): EmailTriageRuleRow {
  return {
    id,
    user_id: "user",
    match_type: "exact_sender",
    match_value: "alerts@example.test",
    action: "always_fyi",
    target_kind: "workflow",
    target_workflow_view: "fyi",
    source: "user_explicit",
    enabled: true,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    ...fields,
  };
}
const important = (id: string, fields: Partial<EmailTriageRuleRow> = {}) =>
  rule(id, { action: "mark_important", target_workflow_view: "important", ...fields });

function inputs(candidates: EmailTriageRuleRow[], fields: Partial<PersonalTriageRuleInputs> = {}): PersonalTriageRuleInputs {
  return { candidates, currentLabels: [], matchingScopeIds: new Set(), ...fields };
}

describe("decidePersonalTriageRulePlacement", () => {
  it.each([
    { name: "no candidates", inputs: inputs([]) },
    { name: "a scoped rule whose category the message is outside", inputs: inputs([rule("r1", { scope_label_id: "scope" })]) },
    {
      name: "a category the user dismissed from the message",
      inputs: inputs([rule("r1", { target_kind: "category", target_workflow_view: null, target_label_id: "cat", action: "assign_category" })], {
        currentLabels: [{ id: "cat", assignmentState: "dismissed" }],
      }),
    },
  ])("does not match with $name", ({ inputs: loaded }) => {
    expect(decidePersonalTriageRulePlacement(message, loaded)).toEqual({ matched: false });
  });

  it.each([
    {
      name: "a single FYI rule routes to FYI and claims the route",
      inputs: inputs([rule("r1")]),
      expected: {
        rule: { id: "r1" },
        routesMail: true,
        onlyExclusions: false,
        placement: { queue: "fyi", disposition: "inbox", claimedFields: ["disposition", "queue"], matchedRuleId: "r1", classifierSource: "user_rule", ruleIds: ["r1"], ruleSetIds: [] },
      },
    },
    {
      name: "the first workflow rule in competition order wins and the other is a recorded conflict",
      inputs: inputs([important("r1"), rule("r2")]),
      expected: {
        rule: { id: "r1" },
        placement: {
          queue: "review",
          disposition: "inbox",
          evidence: { matchedRuleIds: ["r1", "r2"], appliedRuleIds: ["r1"], conflicts: [{ losingRuleId: "r2", winningRuleId: "r1", dimension: "workflow" }] },
        },
      },
    },
    {
      name: "a priority rule combines with the workflow rule",
      inputs: inputs([rule("r1"), rule("r2", { target_kind: "priority", target_workflow_view: null, target_priority: "high", action: "priority_sender" })]),
      expected: { placement: { queue: "fyi", priority: "high", claimedFields: ["disposition", "queue", "priority"] } },
    },
    {
      name: "never spam outranks a spam rule and returns spam to the inbox",
      inputs: inputs([
        rule("r1", { action: "always_spam", target_workflow_view: "spam" }),
        rule("r2", { target_kind: "protection", target_workflow_view: null, target_protection: "never_spam", action: "never_spam" }),
      ]),
      message: { ...message, triage_disposition: "spam" as const },
      expected: { rule: { id: "r2" }, neverSpam: true, routesMail: false, placement: { disposition: "inbox", claimedFields: [], neverSpam: true, matchedRuleId: "r2" } },
    },
    {
      name: "a \"never put in\" rule ahead of a rule for that status keeps the mail out of it",
      inputs: inputs([rule("r1", { target_kind: "exclude_workflow", action: "always_fyi" }), rule("r2")]),
      expected: { rule: { id: "r1" }, onlyExclusions: true, routesMail: false, exclusions: { views: ["fyi"], labelIds: [] }, placement: { claimedFields: [], matchedRuleId: "r1" } },
    },
    {
      name: "a \"never put in\" rule behind a rule for that status loses",
      inputs: inputs([rule("r1"), rule("r2", { target_kind: "exclude_workflow", action: "always_fyi" })]),
      expected: { rule: { id: "r1" }, onlyExclusions: false, exclusions: { views: [], labelIds: [] }, placement: { queue: "fyi" } },
    },
    {
      name: "a category rule adds its category",
      inputs: inputs([rule("r1", { target_kind: "category", target_workflow_view: null, target_label_id: "cat", action: "assign_category" })]),
      expected: { routesMail: false, placement: { addLabelIds: ["cat"], claimedFields: [] } },
    },
    {
      name: "a scoped rule applies inside its category",
      inputs: inputs([rule("r1", { scope_label_id: "scope" })], { matchingScopeIds: new Set(["scope"]) }),
      expected: { rule: { id: "r1" }, placement: { queue: "fyi" } },
    },
    {
      name: "a rule set records its linked single rule and its own provenance",
      inputs: inputs([rule("set1", { rule_set_id: "set1", legacy_rule_id: "legacy1", source: "system" })]),
      expected: { placement: { matchedRuleId: "legacy1", classifierSource: "system_rule", ruleIds: [], ruleSetIds: ["set1"] } },
    },
    {
      name: "a rule set without a linked single rule stores no rule id",
      inputs: inputs([rule("set1", { rule_set_id: "set1", legacy_rule_id: null, matched_notification_patterns: ["weekly build report"] })]),
      expected: { matchedNotificationPatterns: ["weekly build report"], placement: { matchedRuleId: null, ruleSetIds: ["set1"] } },
    },
  ])("$name", ({ inputs: loaded, message: placed = message, expected }) => {
    expect(decidePersonalTriageRulePlacement(placed, loaded)).toMatchObject({ matched: true, ...expected });
  });
});

describe("mergePersonalTriageRuleCandidates", () => {
  const now = new Date("2026-12-02T00:00:00Z");
  const ids = (rules: EmailTriageRuleRow[]) => rules.map(candidate => candidate.id);

  it.each([
    { name: "keeps a single rule whose sender matches", single: [rule("r1")], sets: [], expected: ["r1"] },
    { name: "drops a single rule for another sender", single: [rule("r1", { match_value: "other@example.test" })], sets: [], expected: [] },
    { name: "matches subject text anywhere in the subject", single: [rule("r1", { match_type: "subject_contains", match_value: "build report" })], sets: [], expected: ["r1"] },
    { name: "drops an expired single rule", single: [rule("r1", { expires_at: "2026-12-01T00:00:00Z" })], sets: [], expected: [] },
    { name: "keeps a single rule that has not expired", single: [rule("r1", { expires_at: "2026-12-03T00:00:00Z" })], sets: [], expected: ["r1"] },
    {
      name: "lists a single rule that a matching rule set represents once, as the set",
      single: [rule("legacy1")],
      sets: [rule("set1", { rule_set_id: "set1", legacy_rule_id: "legacy1" })],
      expected: ["set1"],
    },
    {
      name: "keeps a single rule that no matching rule set represents",
      single: [rule("legacy1", { updated_at: "2026-02-01T00:00:00Z" })],
      sets: [rule("set1", { rule_set_id: "set1", legacy_rule_id: "legacy2" })],
      expected: ["legacy1", "set1"],
    },
    {
      name: "orders the more specific condition first, however old",
      single: [rule("subject", { match_type: "subject_contains", match_value: "weekly", updated_at: "2026-06-01T00:00:00Z" }), rule("sender"), rule("list", { match_type: "list_id", match_value: "builds.example.test" })],
      sets: [],
      expected: ["list", "sender", "subject"],
    },
    {
      name: "orders a scoped rule before a more specific one",
      single: [rule("list", { match_type: "list_id", match_value: "builds.example.test" }), rule("scoped", { match_type: "subject_contains", match_value: "weekly", scope_label_id: "scope" })],
      sets: [],
      expected: ["scoped", "list"],
    },
    {
      name: "orders a rule set with more matched conditions first, then the newer rule",
      single: [rule("newer", { updated_at: "2026-03-01T00:00:00Z" })],
      sets: [rule("set1", { rule_set_id: "set1", rule_set_condition_count: 2 })],
      expected: ["set1", "newer"],
    },
    {
      name: "orders the newer of two equal rules first",
      single: [rule("older"), rule("newer", { updated_at: "2026-03-01T00:00:00Z" })],
      sets: [],
      expected: ["newer", "older"],
    },
  ])("$name", ({ single, sets, expected }) => {
    expect(ids(mergePersonalTriageRuleCandidates(message, single, sets, now))).toEqual(expected);
  });

  it("feeds the decision: the represented single rule does not compete with its set", () => {
    const candidates = mergePersonalTriageRuleCandidates(message, [important("legacy1")], [rule("set1", { rule_set_id: "set1", legacy_rule_id: "legacy1" })], now);
    expect(decidePersonalTriageRulePlacement(message, inputs(candidates))).toMatchObject({
      matched: true,
      placement: { queue: "fyi", matchedRuleId: "legacy1", ruleIds: [], ruleSetIds: ["set1"], evidence: { conflicts: [] } },
    });
  });
});

describe("saving a notification rule", () => {
  const groups = notificationRuleGroups({ accountId: "account", sender: "alerts@example.test", pattern: "Weekly build report" });
  const unreachable = new Proxy({}, { get() { throw new Error("The database was reached."); } }) as SupabaseLike;

  it.each([
    { name: "Important", target: { kind: "workflow", view: "important" } as const },
    { name: "a category", target: { kind: "category", labelId: "cat" } as const },
  ])("refuses to route it to $name before writing anything", async ({ target }) => {
    await expect(createEmailTriageRuleSet("user", { groups, target }, unreachable))
      .rejects.toThrow("Notification rules require a specific mailbox, sender and pattern, and route to FYI.");
  });

  it("lets the FYI target through the notification check", async () => {
    await expect(createEmailTriageRuleSet("user", { groups, target: notificationRuleTarget }, unreachable))
      .rejects.toThrow("The database was reached.");
  });
});
