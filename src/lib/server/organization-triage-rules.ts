import type { EmailTriagePriority, EmailTriageRuleConditionGroup } from "@/lib/types";
const ORGANIZATION_RULE_WORKFLOWS = ["suggestions", "important", "waiting", "fyi"] as const;
export type OrganizationRuleWorkflow = (typeof ORGANIZATION_RULE_WORKFLOWS)[number];
export type OrganizationRuleSource = "manual" | "reported_feedback" | "observed_signal" | "migration";
export type OrganizationRuleStatus = "proposed" | "active" | "needs_review" | "disabled" | "rejected" | "superseded";
type OrganizationRuleEffect = {
  workflow?: OrganizationRuleWorkflow;
  priority?: EmailTriagePriority;
};
export type OrganizationRuleDefinition = {
  intent: string;
  groups: EmailTriageRuleConditionGroup[];
  effect: OrganizationRuleEffect;
};
export type OrganizationRuleMessageEvidence = {
  normalizedFromEmail?: string | null;
  authenticatedSender?: string | null;
  authenticatedDomain?: string | null;
  listId?: string | null;
  subject: string;
  text: string;
};
export type OrganizationRuleProtectedMessageState = {
  matchedRuleId?: string | null;
  classifierSource?: string | null;
  disposition?: string | null;
  lockedFields?: string[] | null;
};
export function organizationRuleProtectionReason(message: OrganizationRuleProtectedMessageState) {
  if (message.matchedRuleId || message.classifierSource === "user" || message.classifierSource === "user_rule") {
    return "Personal rule or explicit user state takes precedence.";
  }
  if (message.disposition && message.disposition !== "inbox") {
    return "Only Inbox mail is eligible for organization routing.";
  }
  const locked = new Set(message.lockedFields ?? []);
  return locked.has("queue") || locked.has("priority") || locked.has("disposition")
    ? "User-locked triage fields take precedence." : null;
}
export function organizationRuleMatchesMessage(
  definition: OrganizationRuleDefinition,
  message: OrganizationRuleMessageEvidence
) {
  return definition.groups.some((group) => group.conditions.every((condition) => {
    const expected = condition.matchValue;
    if (condition.matchType === "authenticated_sender") {
      return normalizeAddress(message.authenticatedSender) === expected;
    }
    if (condition.matchType === "authenticated_domain") {
      return normalizeDomain(message.authenticatedDomain) === expected;
    }
    if (condition.matchType === "list_id") {
      return normalizeListId(message.listId) === expected;
    }
    if (condition.matchType === "subject_contains") {
      return message.subject.toLowerCase().includes(expected);
    }
    if (condition.matchType === "text_contains") {
      return message.text.toLowerCase().includes(expected);
    }
    return false;
  }));
}
function normalizeAddress(value?: string | null) {
  if (!value) return undefined;
  const address = value.match(/<([^>]+)>/)?.[1] ?? value;
  const normalized = address.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized) ? normalized : undefined;
}
function normalizeDomain(value?: string | null) {
  if (!value) return undefined;
  const normalized = value.trim().toLowerCase().replace(/^@/, "");
  return /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$/i.test(normalized) ? normalized : undefined;
}
function normalizeListId(value?: string | null) {
  const normalized = value?.trim().toLowerCase().replace(/^<|>$/g, "");
  return normalized || undefined;
}
