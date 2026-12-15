import { evaluateMessage, messageContentHash, policyEvaluationCacheKey, type CompiledMailPolicyV2, type EmailMatchingEntitlement, type EmailPolicyMessage, type MailPolicyMatch, type RejectedMailPolicyDecision } from "./email-policy-engine";
import { createSupabaseAdmin } from "./supabase-admin";
import { createOpenClawMailPolicyAdapter } from "./email-policy-openclaw-adapter";
import { reserveAiFirstAllowance, settleAiFirstAllowance } from "./email-matching-entitlements";
import { senderOrganizations } from "./email-sender-organizations";
import { modelReadiness } from "./ai-capabilities";
type SupabaseLike = ReturnType<typeof createSupabaseAdmin>;
export type SmartEmailMatchingRequest = {
  userId: string;
  message: EmailPolicyMessage;
  policies: Array<{ id: string; version: number; policy: CompiledMailPolicyV2 }>;
  entitlement: EmailMatchingEntitlement;
};
export async function evaluateSmartEmailMatching(input: SmartEmailMatchingRequest, db: SupabaseLike = createSupabaseAdmin()) {
  // The same readiness every other AI check reads, for the workflow this evaluation routes to.
  const entitled = input.entitlement.smartMatchingEnabled && (input.entitlement.status === "trial" || input.entitlement.status === "active");
  if (!entitled || await modelReadiness("evaluate_email_policies") !== "ready") {
    return evaluateMessage({ message: input.message, policies: input.policies, entitlement: { ...input.entitlement, smartMatchingEnabled: false } }, createOpenClawMailPolicyAdapter(input.userId, db));
  }
  const categoryMeaning = input.policies.some(({ policy }) =>
    policy.target.kind === "category" && policy.clauses.some(clause => clause.semanticCondition));
  const message = {
    ...input.message,
    senderOrganizations: categoryMeaning ? await senderOrganizations(input.userId, input.message, db) : undefined
  };
  const cacheKey = policyEvaluationCacheKey({ message, policies: input.policies });
  const cached = await readCachedEvaluation(input.userId, input.message.id, messageContentHash(message), cacheKey, db);
  if (cached) return cached;

  const needsAiFirst = input.policies.some((entry) => entry.policy.executionClass === "ai_first");
  let reservationId: string | undefined;
  let entitlement = input.entitlement;
  if (needsAiFirst && entitlement.aiFirstAllowance !== null) {
    const reservation = await reserveAiFirstAllowance(input.userId, input.message.id, cacheKey, db);
    reservationId = reservation.reservationId;
    if (!reservation.reserved) entitlement = { ...entitlement, aiFirstUsed: entitlement.aiFirstAllowance };
  }
  try {
    const result = await evaluateMessage({ message, policies: input.policies, entitlement }, createOpenClawMailPolicyAdapter(input.userId, db));
    if (reservationId) await settleAiFirstAllowance(reservationId, "settled", result.runtimeRequestId, db);
    await writeEvaluation(input.userId, message, cacheKey, result, reservationId, reservationId ? "settled" : undefined, db);
    return result;
  } catch (error) {
    if (reservationId) await settleAiFirstAllowance(reservationId, "refunded", undefined, db);
    throw error;
  }
}
async function readCachedEvaluation(userId: string, messageId: string, contentHash: string, policySetHash: string, db: SupabaseLike) {
  const { data, error } = await db.from("email_policy_evaluations").select("matched_policies,rejected_decisions,openclaw_called,runtime_request_id")
    .eq("user_id", userId).eq("message_id", messageId).eq("message_content_hash", contentHash).eq("policy_set_hash", policySetHash).eq("evaluator_version", "mail-policy-v2.0.0").maybeSingle();
  if (error) { if (error.message.includes("relation") || error.message.includes("schema cache")) return undefined; throw new Error(error.message); }
  if (!data) return undefined;
  return { status: "evaluated" as const, matches: Array.isArray(data.matched_policies) ? data.matched_policies as MailPolicyMatch[] : [], rejectedDecisions: Array.isArray(data.rejected_decisions) ? data.rejected_decisions as RejectedMailPolicyDecision[] : [], openClawCalled: Boolean(data.openclaw_called), runtimeRequestId: typeof data.runtime_request_id === "string" ? data.runtime_request_id : undefined, cached: true };
}
async function writeEvaluation(userId: string, message: EmailPolicyMessage, cacheKey: string, result: Awaited<ReturnType<typeof evaluateMessage>>, reservationId: string | undefined, allowanceState: "settled" | undefined, db: SupabaseLike) {
  const bestMatch = result.matches[0];
  const source = result.matches.some((match) => match.source === "ai_first") ? "ai_first" : result.openClawCalled ? "smart" : "deterministic";
  const { error } = await db.from("email_policy_evaluations").upsert({
    user_id: userId, message_id: message.id, message_content_hash: messageContentHash(message), policy_set_hash: cacheKey, evaluator_version: "mail-policy-v2.0.0",
    decision_source: source, matched_policies: result.matches, rejected_decisions: result.rejectedDecisions, confidence: bestMatch?.confidence ?? null,
    reason: bestMatch?.reason ?? (result.status === "paused" ? result.pauseReason : null), openclaw_called: result.openClawCalled,
    runtime_request_id: result.runtimeRequestId ?? null, allowance_reservation_id: reservationId ?? null, allowance_state: allowanceState ?? null, updated_at: new Date().toISOString()
  }, { onConflict: "user_id,message_id,message_content_hash,policy_set_hash,evaluator_version" });
  if (error && !error.message.includes("relation") && !error.message.includes("schema cache")) throw new Error(error.message);
}
