import { createHash } from "node:crypto";
import type { EmailTriageRuleCondition, EmailTriageRuleConditionGroup, EmailTriageRuleTarget } from "@/lib/types";
import { EmailTriageConflictError, type EmailMessageTriageRow, type SupabaseLike } from "./email-triage-types";
import { getEmailMatchingEntitlement } from "./email-matching-entitlements";
import { evaluateSmartEmailMatching } from "./smart-email-matching-orchestration";
import type { CompiledMailPolicyV2 } from "./email-policy-engine";
type Rule = { id: string; groups: EmailTriageRuleConditionGroup[]; target: EmailTriageRuleTarget };
export function hasSemanticRuleGroups(groups: EmailTriageRuleConditionGroup[]) {
  return groups.some(group => group.conditions.some(condition => condition.matchType === "semantic_matches"));
}
export function assertSemanticRuleTarget(groups: EmailTriageRuleConditionGroup[], target: EmailTriageRuleTarget) {
  // "Never put in" rules only keep mail out, so meaning can decide them for any status or category.
  if (target.kind === "exclude_workflow" || target.kind === "exclude_category") return;
  if (!hasSemanticRuleGroups(groups)) return;
  if (target.kind === "category" && !target.workflowView) return;
  const view = target.kind === "category" ? target.workflowView : target.kind === "workflow" ? target.view : undefined;
  if (!view || !["suggestions", "important", "waiting", "fyi"].includes(view)) {
    throw new EmailTriageConflictError("Meaning rules can add a category and set only Suggestions, Important, Waiting, or FYI as the mail status.");
  }
}
/** What the meaning evaluator is told the rule does. Exclusions only ask whether the mail matches. */
function semanticPolicyTarget(target: EmailTriageRuleTarget): CompiledMailPolicyV2["target"] | undefined {
  if (target.kind === "category") return { kind: "category", id: target.labelId };
  if (target.kind === "workflow") return target;
  if (target.kind === "exclude_workflow" || target.kind === "exclude_category") return { kind: "base_triage", id: target.kind };
  return undefined;
}
/** Hard gates run before inference. All eligible meanings are evaluated in one cached, metered bundle. */
export async function matchingSemanticRuleGroups(
  userId: string, message: EmailMessageTriageRow, rules: Rule[], db: SupabaseLike,
  hardMatch: (condition: EmailTriageRuleCondition) => boolean,
  mode: "membership" | "ranking" = "membership",
) {
  const matched = new Set<string>();
  const policies: Array<{ id: string; version: number; policy: CompiledMailPolicyV2 }> = [];
  for (const rule of rules) {
    // A literal match settles membership, but live ranking needs every matching
    // branch for specificity and condition count, including against legacy rules.
    const before = policies.length;
    let literalMatch = false;
    for (const [index, group] of rule.groups.entries()) {
      const hard = group.conditions.filter(condition => condition.matchType !== "semantic_matches");
      if (!hard.every(hardMatch)) continue;
      const meaning = group.conditions.filter(condition => condition.matchType === "semantic_matches");
      const id = `${rule.id}:${index}`;
      if (!meaning.length) { matched.add(id); literalMatch = true; continue; }
      assertSemanticRuleTarget([group], rule.target);
      const target = semanticPolicyTarget(rule.target);
      if (!target) continue;
      const definitionHash = createHash("sha256").update(JSON.stringify({ group, target })).digest("hex");
      policies.push({ id, version: 1, policy: {
        version: 2, definitionHash, target,
        clauses: [{ conditions: [], semanticCondition: meaning.map(condition => condition.matchValue).join("\nAND\n") }],
        vetoes: [], executionClass: hard.length ? "smart" : "ai_first", explanation: []
      } });
    }
    if (literalMatch && mode === "membership") policies.length = before;
  }
  if (!policies.length) return matched;
  try {
    const entitlement = await getEmailMatchingEntitlement(userId, db);
    const result = await evaluateSmartEmailMatching({ userId, message: {
      id: message.id, sender: message.sender, subject: message.subject,
      text: message.text_body || message.html_body,
      recipients: message.recipients,
      cc: message.cc,
      bcc: message.bcc,
      normalizedFromEmail: message.normalized_from_email, returnPath: message.return_path,
      dkimDomain: message.dkim_domain, spfResult: message.spf_result,
      dmarcResult: message.dmarc_result, listId: message.list_id
    }, policies, entitlement }, db);
    if (result.status === "paused" || result.rejectedDecisions.some(decision => decision.reason === "ai_first_allowance_exhausted" || decision.reason === "smart_matching_unavailable")) throw new Error("Meaning matching is unavailable or its allowance is exhausted. Retry when Smart Email Matching is available.");
    for (const match of result.matches) matched.add(match.policyId);
    return matched;
  } catch (error) {
    if (mode === "membership") throw error;
    return matched; // Runtime failure must not suppress deterministic rules.
  }
}
