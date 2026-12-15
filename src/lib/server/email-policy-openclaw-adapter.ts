import { recipientContextLiterals, parseBidirectionalIdentityDefinition } from "./email-recipient-matching";
import type { AgentRequestPayload, AgentResponsePayload, InboundEmailEvent } from "@/lib/types";
import { createSupabaseAdmin } from "./supabase-admin";
import type { EmailPolicyMessage, MailPolicyRuntimeAdapter } from "./email-policy-engine";
import { validateEmailLabelIntentProposal } from "./email-label-intent";
import { MailPolicyCompilationError } from "./email-policy-engine";
type SupabaseLike = ReturnType<typeof createSupabaseAdmin>;
const OPENCLAW_COMPILE_TIMEOUT_MS = 170_000;
const OPENCLAW_EVALUATE_TIMEOUT_MS = 60_000;
export function createOpenClawMailPolicyAdapter(
  userId: string,
  db: SupabaseLike = createSupabaseAdmin()
): MailPolicyRuntimeAdapter {
  return {
    async compile({ definition, target }) {
      const identity = target.kind === "category" ? parseBidirectionalIdentityDefinition(definition) : undefined;
      if (identity) return {
        clauses: [identity.senderType, identity.recipientType].map(type => ({
          conditions: [{ type, value: identity.value }], semanticCondition: null
        })),
        vetoes: [],
        explanation: ["Matches mail from " + identity.value + " OR addressed to " + identity.value + "."]
      };
      const result = await runPolicyRuntime(userId, {
        mode: "compile_email_label_intent",
        userMessage: "Compile this email policy into confirmed deterministic checks and semantic clauses.",
        emailLabelIntentInput: { definition, counterexamples: "" }
      }, db, { disableTools: true, timeoutMs: OPENCLAW_COMPILE_TIMEOUT_MS });
      const proposal = result.emailLabelIntentProposal;
      if (!proposal || result.error) {
        throw new MailPolicyCompilationError(result.error ?? "OpenClaw returned no email policy proposal.", "runtime_contract_failure");
      }
      if (proposal.clarification?.trim()) return {
        clauses: [], vetoes: [], explanation: [],
        ...(
          /sender|\bfrom\b|mention|Boolean/i.test([proposal.clarification, ...(proposal.clarificationOptions ?? [])].join(" "))
            ? recipientClarification(definition) ?? { clarification: proposal.clarification.trim(), clarificationOptions: proposal.clarificationOptions }
            : { clarification: proposal.clarification.trim(), clarificationOptions: proposal.clarificationOptions }
        )
      };
      if (!proposal.clauses?.length) {
        throw new MailPolicyCompilationError("OpenClaw returned an invalid category-policy contract.", "runtime_contract_failure");
      }
      const validation = validateEmailLabelIntentProposal({
        definition,
        counterexamples: "",
        // v2 clauses may be semantic-only (no deterministic conditions) and allow
        // more clauses than v1 groups, so only ground the clauses that carry
        // conditions and use the v2 limits instead of the v1 Boolean limits.
        limits: { groups: 12, conditionsPerGroup: 8 },
        proposal: {
          hardGroups: proposal.clauses.filter((clause) => clause.conditions.length > 0).map((clause) => ({ conditions: clause.conditions })),
          vetoes: proposal.vetoes,
          semanticRemainder: proposal.clauses.map((clause) => clause.semanticCondition).filter(Boolean).join("\n") || null,
          explanation: proposal.explanation
        }
      });
      if (!validation.ok) {
        // A malformed condition (for example a sender "address" with no @) is
        // not something the user can answer; asking them again only loops.
        // Fail as an invalid policy so the app offers a direct rule instead.
        if (validation.structural) {
          throw new MailPolicyCompilationError(validation.clarification, "invalid_policy");
        }
        return {
          clauses: [],
          vetoes: [],
          explanation: [],
          clarification: clarificationForInvalidProposal(validation.clarification),
          clarificationOptions: groundingTrustOptions(validation.clarification),
          ...recipientClarification(definition)
        };
      }
      return {
        clauses: proposal.clauses,
        vetoes: proposal.vetoes,
        explanation: proposal.explanation
      };
    },
    async evaluate({ message, candidates }) {
      const result = await runPolicyRuntime(userId, {
        mode: "evaluate_email_policies",
        userMessage: "Evaluate all eligible semantic email-policy clauses in one bundled request.",
        inboundEmailEvent: messageToInboundEvent(userId, message),
        bundledMailPolicyInput: {
          candidates,
          senderOrganizations: candidates.some(candidate => candidate.target.kind === "category")
            ? message.senderOrganizations : undefined
        } as AgentRequestPayload["bundledMailPolicyInput"]
      }, db, { disableTools: true, timeoutMs: OPENCLAW_EVALUATE_TIMEOUT_MS });
      if (!result.bundledMailPolicyResult || result.error) {
        throw new Error(result.error ?? "OpenClaw returned no bundled email policy result.");
      }
      return {
        runtimeRequestId: result.runtimeMetadata?.requestId,
        decisions: result.bundledMailPolicyResult.decisions
      };
    }
  };
}
function recipientClarification(definition: string) {
  const { addresses, domains } = recipientContextLiterals(definition);
  const values = [...addresses, ...domains];
  if (!values.length) return undefined;
  return {
    clarification: "Which recipient addresses or domains should match? Confirm or edit the recipients below.",
    clarificationOptions: ["Match emails addressed to " + values.join(" or ")]
  };
}
function clarificationForInvalidProposal(message: string) {
  if (/proposed (?:authenticated|visible) sender domain .+ does not appear in the category definition\./i.test(message)) {
    return "Which sender email address or domain should match? Copy it from one of the emails, then continue.";
  }
  return message;
}
const GROUNDING_TRUST_OPTION_PATTERNS: Array<{ pattern: RegExp; option: (value: string) => string }> = [
  { pattern: /proposed (?:authenticated|visible sender) domain (.+?) does not appear/i, option: (value) => `Yes — the sender domain is ${value}` },
  { pattern: /proposed (?:exact|authenticated) sender (.+?) does not appear/i, option: (value) => `Yes — the sender is ${value}` },
  { pattern: /proposed list id (.+?) does not appear/i, option: (value) => `Yes — the mailing list is ${value}` },
  { pattern: /domain (.+?) is mentioned as content, not as an? (?:authenticated|visible) sender constraint/i, option: (value) => `Yes — the sender domain is ${value}` },
  { pattern: /address (.+?) is mentioned as content, not as a sender constraint/i, option: (value) => `Yes — the sender is ${value}` },
  { pattern: /list id (.+?) is not described as a mailing-list constraint/i, option: (value) => `Yes — the mailing list is ${value}` }
];
function groundingTrustOptions(clarification: string): string[] {
  for (const { pattern, option } of GROUNDING_TRUST_OPTION_PATTERNS) {
    const value = pattern.exec(clarification)?.[1]?.trim();
    if (value) return [option(value)];
  }
  return [];
}
async function runPolicyRuntime(
  userId: string,
  input: Omit<AgentRequestPayload, "workspaceSnapshot">,
  db: SupabaseLike,
  options: { disableTools?: boolean; timeoutMs?: number } = {}
): Promise<AgentResponsePayload> { throw new Error("ASSISTANT_UNAVAILABLE"); }
function messageToInboundEvent(userId: string, message: EmailPolicyMessage): InboundEmailEvent {
  return {
    userId,
    resendEmailId: message.id,
    routeKey: "policy-evaluation",
    from: message.sender,
    to: message.recipients ?? [],
    cc: message.cc ?? [],
    bcc: message.bcc ?? [],
    subject: message.subject,
    text: (message.text ?? "").slice(0, 4000),
    messageId: message.id,
    references: [],
    receivedAt: new Date().toISOString(),
    attachments: [],
    verificationMatched: false,
    normalizedFromEmail: message.normalizedFromEmail ?? undefined,
    returnPath: message.returnPath ?? undefined,
    dkimDomain: message.dkimDomain ?? undefined,
    spfResult: message.spfResult ?? undefined,
    dmarcResult: message.dmarcResult ?? undefined,
    listId: message.listId ?? undefined
  };
}
