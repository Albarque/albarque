import { createSupabaseAdmin } from "./supabase-admin";
const USER_RECONCILE_INTERVAL_MS = 15 * 60 * 1000;
export function shouldReconcileTasks({
  now,
  lastReconciledAt,
  intervalMs = USER_RECONCILE_INTERVAL_MS
}: { now: number; lastReconciledAt?: number | null; intervalMs?: number }) {
  return !lastReconciledAt || now - lastReconciledAt >= intervalMs;
}
/**
 * Claims the per-user activity reconcile slot. The timestamp is written before
 * the reconcile runs so concurrent Work page loads cannot stampede Google; a
 * failed pass simply becomes eligible again after the interval.
 */
export async function claimUserTaskReconcile(userId: string, now = Date.now()): Promise<boolean> {
  const db = createSupabaseAdmin({ typed: true });
  const { data, error } = await db
    .from("workspace_settings")
    .select("tasks_reconciled_at")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return false;
  const observed = data.tasks_reconciled_at;
  if (!shouldReconcileTasks({ now, lastReconciledAt: observed ? Date.parse(observed) : null })) return false;
  let claim = db.from("workspace_settings").update({ tasks_reconciled_at: new Date(now).toISOString() }).eq("user_id", userId);
  claim = observed ? claim.eq("tasks_reconciled_at", observed) : claim.is("tasks_reconciled_at", null);
  const { data: owned, error: updateError } = await claim.select("user_id").maybeSingle();
  if (updateError) throw new Error(updateError.message);
  return Boolean(owned);
}
