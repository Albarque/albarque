import { createHash } from "node:crypto";
import { recipientConditionMatches, type EmailRecipientFields, normalizeRecipientAddress, hasRecipientContext, hasSenderContext, recipientContextLiterals, parseBidirectionalIdentityDefinition } from "./email-recipient-matching";
import type { CompiledEmailLabelIntentV1, EmailLabelIntentCondition, EmailLabelIntentConditionGroup, EmailLabelIntentModelProposal } from "@/lib/types";
import { normalizeEmailDomain as normalizeDomain } from "./email-domain";
export type EmailLabelIntentValidationResult =
  | { ok: true; policy: CompiledEmailLabelIntentV1 }
  | { ok: false; clarification: string; structural?: true };
export const EMAIL_LABEL_INTENT_V1_LIMITS = { groups: 3, conditionsPerGroup: 4 } as const;
export type EmailLabelIntentMessage = EmailRecipientFields & {
  sender: string;
  subject: string;
  text?: string | null;
  normalizedFromEmail?: string | null;
  returnPath?: string | null;
  dkimDomain?: string | null;
  spfResult?: string | null;
  dmarcResult?: string | null;
  listId?: string | null;
};
export function emailLabelDefinitionHash(definition: string, counterexamples: string) {
  return createHash("sha256")
    .update(JSON.stringify({ definition: definition.trim(), counterexamples: counterexamples.trim() }))
    .digest("hex");
}
export function validateEmailLabelIntentProposal(input: {
  definition: string;
  counterexamples: string;
  proposal: EmailLabelIntentModelProposal;
  limits?: { groups: number; conditionsPerGroup: number };
}): EmailLabelIntentValidationResult {
  if (input.proposal.clarification?.trim()) {
    return { ok: false, clarification: input.proposal.clarification.trim().slice(0, 500) };
  }

  const hardGroups = normalizeConditionGroups(input.proposal.hardGroups, input.limits ?? EMAIL_LABEL_INTENT_V1_LIMITS);
  const vetoes = normalizeConditions(input.proposal.vetoes, 8);
  if (!hardGroups || !vetoes) {
    return { ok: false, structural: true, clarification: "The category definition produced unsupported or ambiguous Boolean logic. Please simplify it." };
  }

  for (const condition of hardGroups.flatMap((group) => group.conditions)) {
    const groundingError = conditionGroundingError(condition, input.definition, false);
    if (groundingError) return { ok: false, clarification: groundingError };
  }
  const vetoGrounding = `${input.definition}\n${input.counterexamples}`;
  for (const condition of vetoes) {
    const groundingError = conditionGroundingError(condition, vetoGrounding, true);
    if (groundingError) return { ok: false, clarification: groundingError };
  }

  const bidirectional = parseBidirectionalIdentityDefinition(input.definition);
  if (bidirectional) {
    const hasIndependentDirection = (type: EmailLabelIntentCondition["type"]) => hardGroups.some(group =>
      group.conditions.length === 1 && group.conditions[0].type === type && group.conditions[0].value === bidirectional.value
    );
    if (hardGroups.length !== 2 || !hasIndependentDirection(bidirectional.senderType) || !hasIndependentDirection(bidirectional.recipientType)
      || input.proposal.semanticRemainder?.trim() || vetoes.length > 0) {
      return { ok: false, clarification: "This category must match mail from OR addressed to " + bidirectional.value + " independently, without additional requirements." };
    }
  }
  const hardConditions = hardGroups.flatMap((group) => group.conditions);
  const recipients = recipientContextLiterals(input.definition);
  for (const [type, values] of [["exact_recipient", recipients.addresses], ["recipient_domain", recipients.domains]] as const) {
    for (const value of values) {
      if (!hardConditions.some(condition => condition.type === type && condition.value === value)) {
        return { ok: false, clarification: "The recipient " + value + " was omitted from the proposed policy." };
      }
    }
  }
  for (const domain of senderContextDomainLiterals(input.definition)) {
    if (!hardConditions.some((condition) => (condition.type === "authenticated_domain_family" || condition.type === "visible_domain_family") && condition.value === domain)) {
      return { ok: false, clarification: `The authenticated sender domain ${domain} was omitted from the proposed policy.` };
    }
  }
  for (const sender of senderContextEmailLiterals(input.definition)) {
    if (!hardConditions.some((condition) =>
      (condition.type === "exact_sender" || condition.type === "authenticated_sender") && condition.value === sender
    )) {
      return { ok: false, clarification: `The sender ${sender} was omitted from the proposed policy.` };
    }
  }

  if (hardGroups.length === 0 && !input.proposal.semanticRemainder?.trim()) {
    return { ok: false, clarification: "Please describe at least one concrete sender, list, subject, or semantic category condition." };
  }

  return {
    ok: true,
    policy: {
      version: 1,
      definitionHash: emailLabelDefinitionHash(input.definition, input.counterexamples),
      hardGroups,
      vetoes,
      semanticRemainder: input.proposal.semanticRemainder?.trim().slice(0, 1000) || null,
      explanation: input.proposal.explanation.map((item) => item.trim()).filter(Boolean).slice(0, 8)
    }
  };
}
export function evaluateEmailLabelIntentHardGate(
  policy: CompiledEmailLabelIntentV1,
  message: EmailLabelIntentMessage
) {
  const vetoed = policy.vetoes.some((condition) => emailLabelIntentConditionMatches(condition, message));
  if (vetoed) {
    return { eligible: false, vetoed: true, deterministicMatch: false, reason: "Excluded by the confirmed category policy." };
  }

  const eligible = policy.hardGroups.length === 0 || policy.hardGroups.some((group) =>
    group.conditions.every((condition) => emailLabelIntentConditionMatches(condition, message))
  );
  return {
    eligible,
    vetoed: false,
    deterministicMatch: eligible && !policy.semanticRemainder,
    reason: eligible ? "Passed the confirmed category constraints." : "Did not pass the confirmed category constraints."
  };
}
export function parseCompiledEmailLabelIntent(value: unknown): CompiledEmailLabelIntentV1 | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const input = value as Record<string, unknown>;
  if (input.version !== 1 || typeof input.definitionHash !== "string") return undefined;
  const hardGroups = parseConditionGroups(input.hardGroups);
  const vetoes = parseConditions(input.vetoes, 8);
  if (!hardGroups || !vetoes) return undefined;
  const semanticRemainder = input.semanticRemainder === null
    ? null
    : typeof input.semanticRemainder === "string"
      ? input.semanticRemainder.trim().slice(0, 1000) || null
      : undefined;
  if (semanticRemainder === undefined) return undefined;
  return {
    version: 1,
    definitionHash: input.definitionHash,
    hardGroups,
    vetoes,
    semanticRemainder,
    explanation: Array.isArray(input.explanation)
      ? input.explanation.filter((item): item is string => typeof item === "string").map((item) => item.trim()).filter(Boolean).slice(0, 8)
      : []
  };
}
function parseConditionGroups(value: unknown) {
  if (!Array.isArray(value) || value.length > 3) return undefined;
  const groups = value.map((group) => {
    if (!group || typeof group !== "object" || Array.isArray(group)) return undefined;
    const conditions = parseConditions((group as Record<string, unknown>).conditions, 4);
    return conditions && conditions.length > 0 ? { conditions } : undefined;
  });
  return groups.some((group) => !group) ? undefined : groups as EmailLabelIntentConditionGroup[];
}
function normalizeConditionGroups(value: EmailLabelIntentConditionGroup[], limits: { groups: number; conditionsPerGroup: number }) {
  if (!Array.isArray(value) || value.length > limits.groups) return undefined;
  const groups = value.map((group) => {
    const conditions = normalizeConditions(group?.conditions, limits.conditionsPerGroup);
    return conditions && conditions.length > 0 ? { conditions } : undefined;
  });
  return groups.some((group) => !group) ? undefined : groups as EmailLabelIntentConditionGroup[];
}
function normalizeConditions(value: EmailLabelIntentCondition[] | undefined, limit: number) {
  if (!Array.isArray(value) || value.length > limit) return undefined;
  const conditions = value.map((condition) => normalizeCondition(condition));
  return conditions.some((condition) => !condition) ? undefined : conditions as EmailLabelIntentCondition[];
}
function normalizeCondition(condition: EmailLabelIntentCondition | undefined) {
  if (!condition || !isConditionType(condition.type) || typeof condition.value !== "string") return undefined;
  const raw = condition.value.trim().slice(0, 300);
  if (!raw) return undefined;
  const value = condition.type === "recipient_domain" || condition.type === "authenticated_domain_family" || condition.type === "visible_domain_family"
    ? normalizeDomain(raw)
    : condition.type === "exact_recipient"
      ? normalizeRecipientAddress(raw)
      : condition.type === "exact_sender" || condition.type === "authenticated_sender"
      ? normalizeEmailAddress(raw)
      : condition.type === "list_id"
        ? normalizeListId(raw)
        : raw;
  return value ? { type: condition.type, value } : undefined;
}
function conditionGroundingError(condition: EmailLabelIntentCondition, grounding: string, isVeto: boolean) {
  const value = condition.value.toLowerCase();
  if (!textContainsLiteral(grounding, value)) {
    const label = condition.type === "authenticated_domain_family" ? "authenticated domain" : condition.type === "visible_domain_family" ? "visible sender domain" : condition.type.replaceAll("_", " ");
    return `The proposed ${label} ${value} does not appear in the category definition${isVeto ? " or exclusions" : ""}.`;
  }
  if ((condition.type === "exact_recipient" || condition.type === "recipient_domain") && !isVeto && !hasRecipientContext(grounding, value)) {
    return "The recipient " + value + " is mentioned without a recipient constraint.";
  }
  if (condition.type === "authenticated_domain_family" && !isVeto && !domainHasSenderContext(grounding, value)) {
    return `The domain ${value} is mentioned as content, not as an authenticated sender constraint.`;
  }
  if (condition.type === "visible_domain_family" && !isVeto && !domainHasSenderContext(grounding, value)) {
    return `The domain ${value} is mentioned as content, not as a visible sender constraint.`;
  }
  if ((condition.type === "exact_sender" || condition.type === "authenticated_sender") && !isVeto && !senderValueHasContext(grounding, value)) {
    return `The address ${value} is mentioned as content, not as a sender constraint.`;
  }
  if (condition.type === "list_id" && !isVeto && !literalHasContext(grounding, value, "(?:list|mailing\\s+list|list-id)")) {
    return `The list ID ${value} is not described as a mailing-list constraint.`;
  }
  if (condition.type === "subject_contains" && !isVeto && !literalHasContext(grounding, value, "(?:subject|subject\\s+line|title|titled)")) {
    return `The phrase ${value} is not described as a literal subject constraint.`;
  }
  return undefined;
}
function parseConditions(value: unknown, limit: number) {
  if (!Array.isArray(value) || value.length > limit) return undefined;
  const conditions = value.map((condition) => {
    if (!condition || typeof condition !== "object" || Array.isArray(condition)) return undefined;
    const item = condition as Record<string, unknown>;
    return isConditionType(item.type) && typeof item.value === "string" && item.value.trim()
      ? { type: item.type, value: item.value.trim().slice(0, 300) }
      : undefined;
  });
  return conditions.some((condition) => !condition) ? undefined : conditions as EmailLabelIntentCondition[];
}
function isConditionType(value: unknown): value is EmailLabelIntentCondition["type"] {
  return value === "exact_recipient" || value === "recipient_domain" || value === "exact_sender" || value === "authenticated_sender" || value === "authenticated_domain_family" || value === "visible_domain_family" || value === "list_id" || value === "subject_contains" || value === "body_contains" || value === "text_contains";
}
function emailLabelIntentConditionMatches(condition: EmailLabelIntentCondition, message: EmailLabelIntentMessage) {
  const expected = condition.value.trim().toLowerCase();
  if (condition.type === "exact_recipient" || condition.type === "recipient_domain") return recipientConditionMatches(condition.type, expected, message);
  if (!expected) return false;
  if (condition.type === "subject_contains") return message.subject.toLowerCase().includes(expected);
  if (condition.type === "list_id") return normalizeListId(message.listId) === normalizeListId(expected);
  if (condition.type === "body_contains") return (message.text ?? "").toLowerCase().includes(expected);
  if (condition.type === "text_contains") return `${message.subject}\n${message.text ?? ""}`.toLowerCase().includes(expected);
  if (condition.type === "exact_sender") return normalizeEmailAddress(message.normalizedFromEmail ?? message.sender) === normalizeEmailAddress(expected);
  if (condition.type === "authenticated_sender") {
    return hasAuthenticatedIdentity(message) && normalizeEmailAddress(message.normalizedFromEmail ?? message.sender) === normalizeEmailAddress(expected);
  }
  if (condition.type === "visible_domain_family") {
    const domain = domainFromAddress(message.normalizedFromEmail ?? message.sender);
    return Boolean(domain && (domain === expected || domain.endsWith(`.${expected}`)));
  }
  const domain = authenticatedDomain(message);
  return Boolean(domain && (domain === expected || domain.endsWith(`.${expected}`)));
}
function hasAuthenticatedIdentity(message: EmailLabelIntentMessage) {
  return Boolean(normalizeDomain(message.dkimDomain) || message.spfResult === "pass" || message.dmarcResult === "pass");
}
function authenticatedDomain(message: EmailLabelIntentMessage) {
  if (!hasAuthenticatedIdentity(message)) return undefined;
  return normalizeDomain(message.dkimDomain) || domainFromAddress(message.returnPath) || domainFromAddress(message.normalizedFromEmail);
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
  return value?.trim().toLowerCase().replace(/^<|>$/g, "") || undefined;
}
function textContainsLiteral(text: string, value: string) {
  return text.toLowerCase().includes(value.trim().toLowerCase());
}
function domainHasSenderContext(definition: string, domain: string) {
  if (hasRecipientContext(definition, domain) && !hasSenderContext(definition, domain)) return false;
  const escaped = domain.trim().toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (!escaped) return false;
  const senderCue = "(?:from|sender|senders|sent\\s+by|comes?\\s+from|email\\s+address|mail\\s+address|sender\\s+domain|authenticated\\s+domain|domain)";
  return new RegExp(`${senderCue}[^.;,\\n]{0,80}\\b${escaped}\\b`, "i").test(definition);
}
function senderValueHasContext(definition: string, value: string) {
  if (hasRecipientContext(definition, value) && !hasSenderContext(definition, value)) return false;
  return literalHasContext(definition, value, "(?:from|sender|senders|sent\\s+by|comes?\\s+from|email\\s+address|mail\\s+address)");
}
function literalHasContext(definition: string, value: string, cue: string) {
  const escaped = value.trim().toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (!escaped) return false;
  return new RegExp(`${cue}[^.;,\\n]{0,100}${escaped}`, "i").test(definition);
}
function senderContextDomainLiterals(definition: string) {
  const domains = new Set<string>();
  const matcher = /(?:^|[^@a-z0-9.-])([a-z0-9](?:[a-z0-9-]{0,62}\.)+[a-z]{2,63})\b/gi;
  for (const match of definition.matchAll(matcher)) {
    const domain = normalizeDomain(match[1]);
    if (
      domain &&
      domainHasSenderContext(definition, domain) &&
      !literalHasContext(definition, domain, "(?:list|mailing\\s+list|list-id)")
    ) domains.add(domain);
  }
  return [...domains];
}
function senderContextEmailLiterals(definition: string) {
  const senders = new Set<string>();
  for (const match of definition.matchAll(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,63}\b/gi)) {
    const sender = normalizeEmailAddress(match[0]);
    if (sender && senderValueHasContext(definition, sender)) senders.add(sender);
  }
  return [...senders];
}
