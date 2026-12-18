import { createSupabaseAdmin } from "./supabase-admin";
import type { EmailMatchingEntitlement } from "./email-policy-engine";
type EntitlementSource = "free" | "temporary_trial" | "grandfathered_alpha" | "billing";
export type ServerEmailMatchingEntitlement = EmailMatchingEntitlement & {
  source: EntitlementSource;
  accessStartedAt?: string;
};
type SupabaseLike = ReturnType<typeof createSupabaseAdmin>;
export async function getEmailMatchingEntitlement(
  userId: string,
  // Every account currently resolves to the free entitlement, so the lookup
  // needs no database; callers may still pass one for when billing returns.
  db?: Pick<SupabaseLike, "from">,
  now = new Date()
): Promise<ServerEmailMatchingEntitlement> { return { status: "expired", smartMatchingEnabled: false, aiFirstAllowance: 0, aiFirstUsed: 0, allowanceResetAt: null, trialEndsAt: null, source: "free" }; }
export async function reserveAiFirstAllowance(
  userId: string,
  messageId: string,
  cacheKey: string,
  db: Pick<SupabaseLike, "rpc"> = createSupabaseAdmin()
): Promise<{ reserved: boolean; remaining: number | null; reservationId?: string }> {
  const { data, error } = await db.rpc("reserve_email_ai_first_allowance", {
    p_user_id: userId,
    p_message_id: messageId,
    p_cache_key: cacheKey,
    p_units: 1
  });
  if (error) throw new Error(error.message);
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== "object") throw new Error("AI-first allowance reservation returned no result.");
  const record = row as Record<string, unknown>;
  const reservationId = typeof record.reservation_id === "string" ? record.reservation_id : undefined;
  return {
    reserved: record.reserved === true,
    remaining: typeof record.remaining === "number" ? record.remaining : null,
    ...(reservationId ? { reservationId } : {})
  };
}
export async function settleAiFirstAllowance(
  reservationId: string,
  outcome: "settled" | "refunded",
  runtimeRequestId?: string,
  db: Pick<SupabaseLike, "rpc"> = createSupabaseAdmin()
) {
  const { error } = await db.rpc("settle_email_ai_first_allowance", {
    p_reservation_id: reservationId,
    p_outcome: outcome,
    p_runtime_request_id: runtimeRequestId ?? null
  });
  if (error) throw new Error(error.message);
}
