import { createHash } from "node:crypto";
import { recipientConditionMatches, type EmailRecipientFields, normalizeRecipientAddress } from "./email-recipient-matching";
import { normalizeEmailDomain } from "./email-domain";
const MAIL_POLICY_EVALUATOR_VERSION = "mail-policy-v2.0.0";
type EmailMatchingEntitlementStatus = "trial" | "active" | "past_due" | "expired";
export type EmailMatchingEntitlement = {
  status: EmailMatchingEntitlementStatus;
  smartMatchingEnabled: boolean;
  aiFirstAllowance: number | null;
  aiFirstUsed: number;
  allowanceResetAt: string | null;
  trialEndsAt: string | null;
  upgradeUrl?: string;
};
type MailPolicyConditionType =
  | "exact_recipient"
  | "recipient_domain"
  | "exact_sender"
  | "authenticated_sender"
  | "authenticated_domain_family"
  | "visible_domain_family"
  | "list_id"
  | "subject_contains"
  | "body_contains"
  | "text_contains";
export type MailPolicyCondition = {
  type: MailPolicyConditionType;
  value: string;
};
type MailPolicyClause = {
  conditions: MailPolicyCondition[];
  semanticCondition: string | null;
};
export type MailPolicyTarget =
  | { kind: "category"; id: string }
  | { kind: "workflow"; view: string }
  | { kind: "base_triage"; id?: string };
type MailPolicyExecutionClass = "fast" | "smart" | "ai_first";
export type CompiledMailPolicyV2 = {
  version: 2;
  definitionHash: string;
  target: MailPolicyTarget;
  clauses: MailPolicyClause[];
  vetoes: MailPolicyCondition[];
  executionClass: MailPolicyExecutionClass;
  explanation: string[];
  clarification?: string;
};
export type MailPolicyProposal = {
  clauses: Array<{
    conditions?: MailPolicyCondition[];
    semanticCondition?: string | null;
  }>;
  vetoes?: MailPolicyCondition[];
  explanation?: string[];
  clarification?: string;
  clarificationOptions?: string[];
};
export type EmailPolicyMessage = EmailRecipientFields & {
  id: string;
  sender: string;
  senderOrganizations?: string[];
  subject: string;
  text?: string | null;
  normalizedFromEmail?: string | null;
  returnPath?: string | null;
  dkimDomain?: string | null;
  spfResult?: string | null;
  dmarcResult?: string | null;
  listId?: string | null;
};
type MailPolicyRuntimeDecision = {
  policyId: string;
  clauseIndex: number;
  matched: boolean;
  confidence?: number;
  reason: string;
};
export type MailPolicyRuntimeAdapter = {
  compile(input: {
    definition: string;
    target: MailPolicyTarget;
  }): Promise<MailPolicyProposal>;
  evaluate(input: {
    message: EmailPolicyMessage;
    candidates: Array<{
      policyId: string;
      policyVersion: number;
      target: MailPolicyTarget;
      clauseIndex: number;
      semanticCondition: string;
    }>;
  }): Promise<{
    runtimeRequestId?: string;
    decisions: MailPolicyRuntimeDecision[];
  }>;
};
export class MailPolicyCompilationError extends Error {
  constructor(message: string, readonly code: "entitlement_required" | "invalid_policy" | "clarification_required" | "runtime_contract_failure", readonly clarificationOptions: string[] = []) {
    super(message);
    this.name = "MailPolicyCompilationError";
  }
}
export async function evaluateMessage(input: {
  message: EmailPolicyMessage;
  policies: Array<{ id: string; version: number; policy: CompiledMailPolicyV2 }>;
  entitlement: EmailMatchingEntitlement;
}, adapter: Pick<MailPolicyRuntimeAdapter, "evaluate">) {

  const matches: MailPolicyMatch[] = [];
  const rejectedDecisions: RejectedMailPolicyDecision[] = [];
  const candidates: Parameters<MailPolicyRuntimeAdapter["evaluate"]>[0]["candidates"] = [];
  const policyById = new Map(input.policies.map((entry) => [entry.id, entry]));

  for (const entry of input.policies) {
    if (entry.policy.vetoes.some((condition) => conditionMatches(condition, input.message))) continue;
    for (const [clauseIndex, clause] of entry.policy.clauses.entries()) {
      if (!clause.conditions.every((condition) => conditionMatches(condition, input.message))) continue;
      if (!clause.semanticCondition) {
        matches.push({
          policyId: entry.id,
          target: entry.policy.target,
          clauseIndex,
          source: "deterministic",
          confidence: 1,
          reason: "Matched the policy's confirmed deterministic conditions."
        });
        break;
      }
      if (!matchingEnabled(input.entitlement)) {
        rejectedDecisions.push({ policyId: entry.id, clauseIndex, reason: "smart_matching_unavailable" });
        continue;
      }
      if (entry.policy.executionClass === "ai_first" && !hasAiFirstAllowance(input.entitlement)) {
        rejectedDecisions.push({ policyId: entry.id, clauseIndex, reason: "ai_first_allowance_exhausted" });
        continue;
      }
      candidates.push({
        policyId: entry.id,
        policyVersion: entry.version,
        target: entry.policy.target,
        clauseIndex,
        semanticCondition: clause.semanticCondition
      });
    }
  }

  if (candidates.length === 0) {
    return {
      status: matchingEnabled(input.entitlement) ? "evaluated" as const : "paused" as const,
      pauseReason: matchingEnabled(input.entitlement) ? undefined : "smart_matching_unavailable",
      matches: uniqueMatches(matches),
      rejectedDecisions,
      openClawCalled: false
    };
  }

  const runtimeResult = await adapter.evaluate({ message: input.message, candidates });
  const candidateKeys = new Set(candidates.map((candidate) => `${candidate.policyId}:${candidate.clauseIndex}`));
  for (const decision of runtimeResult.decisions) {
    if (!decision.matched || !candidateKeys.has(`${decision.policyId}:${decision.clauseIndex}`)) continue;
    const entry = policyById.get(decision.policyId);
    if (!entry) continue;
    if (semanticTargetNeedsDeterministicEvidence(entry.policy.target)) {
      rejectedDecisions.push({
        policyId: decision.policyId,
        clauseIndex: decision.clauseIndex,
        reason: "semantic_target_requires_deterministic_evidence"
      });
      continue;
    }
    matches.push({
      policyId: decision.policyId,
      target: entry.policy.target,
      clauseIndex: decision.clauseIndex,
      source: entry.policy.executionClass === "ai_first" ? "ai_first" : "smart",
      confidence: normalizeConfidence(decision.confidence),
      reason: decision.reason.trim().slice(0, 500) || "Confirmed by semantic evaluation."
    });
  }

  return {
    status: "evaluated" as const,
    matches: uniqueMatches(matches),
    rejectedDecisions,
    openClawCalled: true,
    runtimeRequestId: runtimeResult.runtimeRequestId
  };
}
export type MailPolicyMatch = {
  policyId: string;
  target: MailPolicyTarget;
  clauseIndex: number;
  source: "deterministic" | "smart" | "ai_first";
  confidence: number;
  reason: string;
};
export type RejectedMailPolicyDecision = {
  policyId: string;
  clauseIndex: number;
  reason: "ai_first_allowance_exhausted" | "semantic_target_requires_deterministic_evidence" | "smart_matching_unavailable";
};
export function parseCompiledMailPolicyV2(value: unknown): CompiledMailPolicyV2 | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const input = value as Record<string, unknown>;
  if (input.version !== 2 || typeof input.definitionHash !== "string" || !input.definitionHash) return undefined;
  const targetValue = input.target;
  if (!targetValue || typeof targetValue !== "object" || Array.isArray(targetValue)) return undefined;
  const targetInput = targetValue as Record<string, unknown>;
  let target: MailPolicyTarget | undefined;
  if (targetInput.kind === "category" && typeof targetInput.id === "string" && targetInput.id) {
    target = { kind: "category", id: targetInput.id };
  } else if (targetInput.kind === "workflow" && typeof targetInput.view === "string" && targetInput.view) {
    target = { kind: "workflow", view: targetInput.view };
  } else if (targetInput.kind === "base_triage") {
    target = { kind: "base_triage", ...(typeof targetInput.id === "string" ? { id: targetInput.id } : {}) };
  }
  if (!target) return undefined;
  const clauses = normalizeClauses(input.clauses as MailPolicyProposal["clauses"]);
  const vetoes = normalizeConditions(input.vetoes as MailPolicyCondition[], 12);
  if (!clauses || !vetoes) return undefined;
  return {
    version: 2,
    definitionHash: input.definitionHash,
    target,
    clauses,
    vetoes,
    executionClass: deriveExecutionClass(clauses),
    explanation: Array.isArray(input.explanation)
      ? input.explanation.filter((item): item is string => typeof item === "string").map((item) => item.trim()).filter(Boolean).slice(0, 12)
      : []
  };
}
function deriveExecutionClass(clauses: MailPolicyClause[]): MailPolicyExecutionClass {
  if (clauses.every((clause) => !clause.semanticCondition)) return "fast";
  return clauses.some((clause) => Boolean(clause.semanticCondition) && clause.conditions.length === 0) ? "ai_first" : "smart";
}
export function messageContentHash(message: EmailPolicyMessage) {
  return hashValue({
    sender: message.sender,
    senderOrganizations: message.senderOrganizations,
    recipients: message.recipients ?? [],
    cc: message.cc ?? [],
    bcc: message.bcc ?? [],
    subject: message.subject,
    text: message.text ?? "",
    normalizedFromEmail: message.normalizedFromEmail ?? null,
    returnPath: message.returnPath ?? null,
    dkimDomain: message.dkimDomain ?? null,
    spfResult: message.spfResult ?? null,
    dmarcResult: message.dmarcResult ?? null,
    listId: message.listId ?? null
  });
}
export function policyEvaluationCacheKey(input: {
  message: EmailPolicyMessage;
  policies: Array<{ id: string; version: number; policy: CompiledMailPolicyV2 }>;
  evaluatorVersion?: string;
}) {
  return hashValue({
    messageContentHash: messageContentHash(input.message),
    policies: input.policies.map((entry) => ({ id: entry.id, version: entry.version, definitionHash: entry.policy.definitionHash })),
    evaluatorVersion: input.evaluatorVersion ?? MAIL_POLICY_EVALUATOR_VERSION
  });
}
function matchingEnabled(entitlement: EmailMatchingEntitlement) {
  return entitlement.smartMatchingEnabled && (entitlement.status === "trial" || entitlement.status === "active");
}
function normalizeClauses(value: MailPolicyProposal["clauses"]) {
  if (!Array.isArray(value) || value.length === 0 || value.length > 12) return undefined;
  const clauses = value.map((clause) => {
    const conditions = normalizeConditions(clause?.conditions ?? [], 8);
    if (!conditions) return undefined;
    const semanticCondition = typeof clause?.semanticCondition === "string"
      ? clause.semanticCondition.trim().slice(0, 1000) || null
      : clause?.semanticCondition == null
        ? null
        : undefined;
    if (semanticCondition === undefined || (conditions.length === 0 && !semanticCondition)) return undefined;
    return { conditions, semanticCondition };
  });
  return clauses.some((clause) => !clause) ? undefined : clauses as MailPolicyClause[];
}
function normalizeConditions(value: MailPolicyCondition[], limit: number) {
  if (!Array.isArray(value) || value.length > limit) return undefined;
  const conditions = value.map((condition) => normalizeCondition(condition));
  return conditions.some((condition) => !condition) ? undefined : conditions as MailPolicyCondition[];
}
function normalizeCondition(condition: MailPolicyCondition | undefined) {
  if (!condition || !isConditionType(condition.type) || typeof condition.value !== "string") return undefined;
  const raw = condition.value.trim().slice(0, 300);
  if (!raw) return undefined;
  const value = condition.type === "recipient_domain" || condition.type.endsWith("domain_family")
    ? normalizeEmailDomain(raw)
    : condition.type === "exact_recipient"
      ? normalizeRecipientAddress(raw)
      : condition.type === "exact_sender" || condition.type === "authenticated_sender"
      ? normalizeEmailAddress(raw)
      : condition.type === "list_id"
        ? normalizeListId(raw)
        : raw.toLowerCase();
  return value ? { type: condition.type, value } : undefined;
}
function isConditionType(value: unknown): value is MailPolicyConditionType {
  return value === "exact_recipient" || value === "recipient_domain" || value === "exact_sender"
    || value === "authenticated_sender"
    || value === "authenticated_domain_family"
    || value === "visible_domain_family"
    || value === "list_id"
    || value === "subject_contains"
    || value === "body_contains"
    || value === "text_contains";
}
function conditionMatches(condition: MailPolicyCondition, message: EmailPolicyMessage) {
  const expected = condition.value.toLowerCase();
  if (condition.type === "exact_recipient" || condition.type === "recipient_domain") return recipientConditionMatches(condition.type, expected, message);
  if (condition.type === "subject_contains") return message.subject.toLowerCase().includes(expected);
  if (condition.type === "body_contains") return (message.text ?? "").toLowerCase().includes(expected);
  if (condition.type === "text_contains") {
    return `${message.subject}\n${message.text ?? ""}`.toLowerCase().includes(expected);
  }
  if (condition.type === "list_id") return normalizeListId(message.listId) === normalizeListId(expected);
  if (condition.type === "exact_sender") return normalizeEmailAddress(message.normalizedFromEmail ?? message.sender) === normalizeEmailAddress(expected);
  if (condition.type === "authenticated_sender") {
    return hasAuthenticatedIdentity(message)
      && normalizeEmailAddress(message.normalizedFromEmail ?? message.sender) === normalizeEmailAddress(expected);
  }
  if (condition.type === "visible_domain_family") {
    const domain = domainFromAddress(message.normalizedFromEmail ?? message.sender);
    return domainMatches(domain, expected);
  }
  return domainMatches(authenticatedDomain(message), expected);
}
function semanticTargetNeedsDeterministicEvidence(target: MailPolicyTarget) {
  if (target.kind !== "workflow") return false;
  return ["spam", "trash", "done", "protected", "protection"].includes(target.view.toLowerCase());
}
function hasAiFirstAllowance(entitlement: EmailMatchingEntitlement) {
  return entitlement.aiFirstAllowance === null || entitlement.aiFirstUsed < entitlement.aiFirstAllowance;
}
function hasAuthenticatedIdentity(message: EmailPolicyMessage) {
  return Boolean(normalizeEmailDomain(message.dkimDomain) || message.spfResult === "pass" || message.dmarcResult === "pass");
}
function authenticatedDomain(message: EmailPolicyMessage) {
  if (!hasAuthenticatedIdentity(message)) return undefined;
  return normalizeEmailDomain(message.dkimDomain)
    || domainFromAddress(message.returnPath)
    || domainFromAddress(message.normalizedFromEmail);
}
function normalizeEmailAddress(value?: string | null) {
  if (!value) return undefined;
  const address = /<([^>]+)>/.exec(value)?.[1] ?? value;
  const normalized = address.trim().replace(/^mailto:/i, "").toLowerCase();
  return normalized.includes("@") ? normalized : undefined;
}
function domainFromAddress(value?: string | null) {
  return normalizeEmailAddress(value)?.split("@")[1];
}
function normalizeListId(value?: string | null) {
  if (!value) return undefined;
  return value.trim().replace(/^<|>$/g, "").toLowerCase() || undefined;
}
function domainMatches(actual: string | undefined, expected: string) {
  return Boolean(actual && (actual === expected || actual.endsWith(`.${expected}`)));
}
function normalizeConfidence(value: number | undefined) {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0.5;
}
function uniqueMatches(matches: MailPolicyMatch[]) {
  const seen = new Set<string>();
  return matches.filter((match) => {
    if (seen.has(match.policyId)) return false;
    seen.add(match.policyId);
    return true;
  });
}
function hashValue(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
