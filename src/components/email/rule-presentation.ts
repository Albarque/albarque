import type { EmailTriageRuleConditionGroup, EmailTriageRuleMatchType, EmailTriageRuleTarget } from "@/lib/types";
type PresentationDraft = { groups: EmailTriageRuleConditionGroup[]; target: EmailTriageRuleTarget; scopeLabelId?: string };
type Names = { category: string; workflow: string; scope?: string; /** How a stored value reads, such as an account's address for its id. */ displayValue?: (condition: EmailTriageRuleConditionGroup["conditions"][number]) => string };
type Copy = (key: `rulePlainConditions.${EmailTriageRuleMatchType}` | "rulePlainAll" | "rulePlainAny" | "rulePlainSeparator" | "rulePlainExcept" | "rulePlainAdd" | "rulePlainMove" | "rulePlainIf" | "rulePlainSenderCategory" | "rulePlainScope" | "rulePlainAlsoMove" | "rulePlainKeepWorkflow" | "rulePlainKeepOut", values?: Record<string, string>) => string;
export function plainRuleDescription(draft: PresentationDraft, names: Names, copy: Copy) {
  const conditionText = (condition: EmailTriageRuleConditionGroup["conditions"][number]) => {
    const text = copy(`rulePlainConditions.${condition.matchType}`, { value: (names.displayValue?.(condition) ?? condition.matchValue).trim() || "…" });
    return condition.negated ? copy("rulePlainExcept", { condition: text }) : text;
  };
  const groups = draft.groups.map(group => group.conditions.length === 1
    ? conditionText(group.conditions[0])
    : copy("rulePlainAll", { conditions: group.conditions.map(conditionText).join(copy("rulePlainSeparator")) }));
  const expression = groups.length === 1 ? groups[0] : copy("rulePlainAny", { groups: groups.map(group => `(${group})`).join(copy("rulePlainSeparator")) });
  const action = draft.target.kind === "category" ? copy("rulePlainAdd", { category: names.category })
    : draft.target.kind === "exclude_workflow" ? copy("rulePlainKeepOut", { destination: names.workflow })
    : draft.target.kind === "exclude_category" ? copy("rulePlainKeepOut", { destination: names.category })
    : copy("rulePlainMove", { destination: names.workflow });
  const onlySender = draft.groups.length === 1 && draft.groups[0].conditions.length === 1 && draft.groups[0].conditions[0].matchType === "exact_sender" && !draft.groups[0].conditions[0].negated;
  const sentence = draft.target.kind === "category" && onlySender
    ? copy("rulePlainSenderCategory", { sender: draft.groups[0].conditions[0].matchValue.trim() || "…", category: names.category })
    : copy("rulePlainIf", { expression, action });
  const scope = names.scope ? copy("rulePlainScope", { category: names.scope }) : "";
  const workflow = draft.target.kind === "category" ? draft.target.workflowView
    ? copy("rulePlainAlsoMove", { destination: names.workflow })
    : copy("rulePlainKeepWorkflow") : "";
  return [scope, sentence, workflow].filter(Boolean).join(" ");
}
export function mathematicalRuleDescription(draft: PresentationDraft, names: Names) {
  const literal = (value: string) => JSON.stringify(value.trim() || "…");
  const conditionText = (condition: EmailTriageRuleConditionGroup["conditions"][number]) => {
    const text = literalConditionText(condition);
    return condition.negated ? `¬(${text})` : text;
  };
  const literalConditionText = (condition: EmailTriageRuleConditionGroup["conditions"][number]) => {
    const value = literal(names.displayValue?.(condition) ?? condition.matchValue);
    switch (condition.matchType) {
      case "exact_sender": return `sender(email) = ${value}`;
      case "authenticated_sender": return `fromWithAuthData(email) = ${value}`;
      case "authenticated_domain": return `sendingDomainWithAuthData(email) = ${value}`;
      case "list_id": return `mailingList(email) = ${value}`;
      case "subject_contains": return `containsIgnoreCase(subject(email), ${value})`;
      case "text_contains": return `containsIgnoreCase(emailText(email), ${value})`;
      case "sender_domain": return `senderDomain(email) ∈ domainFamily(${value})`;
      case "recipient": return `${value} ∈ toOrCc(email)`;
      case "account": return `account(email) = ${value}`;
      case "sender_name_contains": return `containsIgnoreCase(senderName(email), ${value})`;
      case "has_attachment": return "hasAttachment(email)";
      case "notification_pattern": return `matchesNotificationPattern(email, ${value})`;
      case "semantic_matches": return `means(email, ${value})`;
    }
  };
  const groups = draft.groups.map(group => group.conditions.map(conditionText).join(" ∧ "));
  let expression = groups.length === 1 ? groups[0] : groups.map(group => `(${group})`).join(" ∨ ");
  if (names.scope) expression = `inCategory(email, ${literal(names.scope)}) ∧ (${expression})`;
  const actions = draft.target.kind === "category"
    ? [`addCategory(email, ${literal(names.category)})`, ...(draft.target.workflowView ? [`setWorkflow(email, ${literal(names.workflow)})`] : [])]
    : draft.target.kind === "exclude_workflow" ? [`workflow(email) ≠ ${literal(names.workflow)}`]
    : draft.target.kind === "exclude_category" ? [`${literal(names.category)} ∉ categories(email)`]
    : [`setWorkflow(email, ${literal(names.workflow)})`];
  return `${expression} ⇒ ${actions.join(" ∧ ")}`;
}
