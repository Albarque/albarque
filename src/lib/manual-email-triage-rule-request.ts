import type { EmailTriageRuleConditionGroup, EmailTriageRuleMatchType, EmailTriageRuleTarget, MailStatus } from "@/lib/types";
import { isExcludableMailStatus } from "@/lib/mail-status-exclusions";
const matchTypes = new Set<EmailTriageRuleMatchType>([
  "exact_sender",
  "authenticated_sender",
  "authenticated_domain",
  "list_id",
  "subject_contains",
  "notification_pattern",
  "text_contains",
  "semantic_matches",
  "sender_domain",
  "recipient",
  "account",
  "sender_name_contains",
  "has_attachment"
]);
const mailStatuses = new Set<MailStatus>([
  "suggestions",
  "important",
  "waiting",
  "fyi",
  "done",
  "spam",
  "trash"
]);
export function parseEmailTriageRuleTarget(value: unknown): EmailTriageRuleTarget | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const candidate = value as Record<string, unknown>;
  if (candidate.workflowView !== undefined && (candidate.kind !== "category" || typeof candidate.workflowView !== "string" || !mailStatuses.has(candidate.workflowView as MailStatus))) return undefined;
  if (candidate.kind === "workflow" && typeof candidate.view === "string" && mailStatuses.has(candidate.view as MailStatus)) {
    return { kind: "workflow", view: candidate.view as MailStatus };
  }
  if (candidate.kind === "category" && typeof candidate.labelId === "string" && candidate.labelId.trim()) {
    return { kind: "category", labelId: candidate.labelId.trim(), ...(candidate.workflowView !== undefined ? { workflowView: candidate.workflowView as MailStatus } : {}) };
  }
  if (candidate.kind === "priority" && (candidate.priority === "high" || candidate.priority === "medium" || candidate.priority === "low")) {
    return { kind: "priority", priority: candidate.priority };
  }
  if (candidate.kind === "protection" && candidate.protection === "never_spam") {
    return { kind: "protection", protection: "never_spam" };
  }
  if (candidate.kind === "exclude_workflow" && isExcludableMailStatus(candidate.view)) {
    return { kind: "exclude_workflow", view: candidate.view };
  }
  if (candidate.kind === "exclude_category" && typeof candidate.labelId === "string" && candidate.labelId.trim()) {
    return { kind: "exclude_category", labelId: candidate.labelId.trim() };
  }
  return undefined;
}
export function parseEmailTriageRuleGroups(value: unknown): EmailTriageRuleConditionGroup[] | undefined {
  if (!Array.isArray(value) || value.length < 1 || value.length > 3) return undefined;
  const parsed = value.map((group) => {
    if (!group || typeof group !== "object" || !Array.isArray((group as { conditions?: unknown }).conditions)) return undefined;
    const rawConditions = (group as { conditions: unknown[] }).conditions;
    if (rawConditions.length < 1 || rawConditions.length > 4) return undefined;
    const conditions = rawConditions.map((condition) => {
      if (!condition || typeof condition !== "object" || Array.isArray(condition)) return undefined;
      const item = condition as Record<string, unknown>;
      if (typeof item.matchType !== "string" || !matchTypes.has(item.matchType as EmailTriageRuleMatchType)) return undefined;
      if (typeof item.matchValue !== "string" || !item.matchValue.trim() || item.matchValue.trim().length > 300) return undefined;
      if (item.negated !== undefined && typeof item.negated !== "boolean") return undefined;
      return { matchType: item.matchType as EmailTriageRuleMatchType, matchValue: item.matchValue.trim(), ...(item.negated ? { negated: true } : {}) };
    });
    return conditions.some((condition) => !condition)
      ? undefined
      : { conditions: conditions as EmailTriageRuleConditionGroup["conditions"] };
  });
  return parsed.some((group) => !group) ? undefined : parsed as EmailTriageRuleConditionGroup[];
}
export function parseScopeLabelId(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (value === undefined) return undefined;
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}
