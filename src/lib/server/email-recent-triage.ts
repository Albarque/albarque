import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseAdmin } from "./supabase-admin";
import { recordProductEvent } from "./product-activity";
import { RECENT_TRIAGE_DAYS, type RecentTriageDays } from "@/lib/manual-email-recent-triage";
type Db = Pick<SupabaseClient, "rpc">;
export type RecentTriageRequestOutcome = "accepted" | "request_limit" | "not_allowed" | "nothing_to_sort" | "invalid_window";
/** 0 means "don't sort older mail". Anything else is rejected rather than guessed. */
export function parseRecentTriageDays(value: unknown): RecentTriageDays | undefined {
  return RECENT_TRIAGE_DAYS.includes(value as RecentTriageDays) ? value as RecentTriageDays : undefined;
}
export async function requestRecentMailTriage(userId: string, accountId: string, days: RecentTriageDays, db: Db = createSupabaseAdmin()): Promise<RecentTriageRequestOutcome | "skipped"> {
  if (days === 0) return "skipped";
  const { data, error } = await db.rpc("om_request_email_recent_triage", { p_user: userId, p_account: accountId, p_days: days });
  if (error) throw new Error(error.message);
  if (data === "accepted") await recordProductEvent(userId, "recent_sort_requested", db);
  return data as RecentTriageRequestOutcome;
}
/** Connect-time requests run after the account is saved; a failure never fails the connection. */
export async function requestRecentMailTriageAfterConnect(userId: string, accountId: string, days: RecentTriageDays | undefined, db?: Db) {
  if (!days) return;
  try {
    const outcome = await requestRecentMailTriage(userId, accountId, days, db);
    if (outcome !== "accepted") console.info("[recent-triage] connect request not accepted", { outcome });
  } catch (error) {
    console.error("[recent-triage] connect request failed", { message: error instanceof Error ? error.message : String(error) });
  }
}
