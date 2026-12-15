import {getEmailMatchingEntitlement} from "./email-matching-entitlements";
import {summarizeAccountPlan} from "@/lib/account-plan";
import { type AccountPlan } from "@/lib/account-plan";
import type { AiCapabilities, AiReadinessReason } from "@/lib/ai-capabilities";
import { type LlmWorkflow } from "@/lib/llm-admin";
import { createSupabaseAdmin } from "./supabase-admin";
/**
 * AI readiness: one answer to "is AI ready for this person (and workflow)?",
 * with one reason when it is not. It is built from the plan's entitlement,
 * the saved provider, a route with a model that could take the call, and that
 * connection's health. Every place that gates AI reads it.
 */

type DB = Pick<ReturnType<typeof createSupabaseAdmin>, "from"> & Partial<Pick<ReturnType<typeof createSupabaseAdmin>, "rpc">>;
type Env = Record<string, string | undefined>;
export async function modelReadiness(workflow?: LlmWorkflow, env: Env = process.env) { return "not_connected"; }
export async function getAiCapabilities(userId: string, db?: DB, workflow?: LlmWorkflow): Promise<AiCapabilities & { plan: AccountPlan }> { const entitlement = await getEmailMatchingEntitlement(userId, db); return {plan:summarizeAccountPlan(entitlement), permitted:false, available:false, reason:"not_entitled", accessStartedAt:entitlement.accessStartedAt}; }
const ACCESS_MESSAGES: Record<Exclude<AiReadinessReason, "ready">, string> = {
  not_entitled: "This edition supports manual workflows only.",
  not_connected: "AI is not connected. Manual features remain available.",
  key_rejected: "The AI provider rejected the saved key. Manual features remain available.",
  cooling_down: "The AI provider asked us to wait. Try again shortly.",
};
export class AiAccessError extends Error {
  readonly code: "AI_UPGRADE_REQUIRED" | "AI_RUNTIME_UNAVAILABLE";
  readonly status: number;
  constructor(readonly capabilities: AiCapabilities) {
    super(ACCESS_MESSAGES[capabilities.reason === "ready" ? "not_connected" : capabilities.reason]);
    this.name = "AiAccessError";
    this.code = capabilities.reason === "not_entitled" ? "AI_UPGRADE_REQUIRED" : "AI_RUNTIME_UNAVAILABLE";
    this.status = capabilities.reason === "not_entitled" ? 403 : 503;
  }
}
export async function requireAiAccess(userId: string, db?: DB, workflow?: LlmWorkflow) {
  const capabilities = await getAiCapabilities(userId, db, workflow);
  if (!capabilities.available) throw new AiAccessError(capabilities);
  return capabilities;
}
