import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseAdmin } from "./supabase-admin";
/**
 * New accounts get one 14-day AI trial (owner decision 2026-12-04, plan: day-one payoff).
 * The cap is stored with the grant, so the web app and the Background drain read the same value.
 *
 * NEW_ACCOUNT_TRIAL_TOKEN_CAP is a first estimate, not yet sized from real usage: about 750 sorted
 * messages at ~4k tokens plus Manager chat and Updates. Check it against the admin Users token
 * figures before inviting users, and change it here; existing grants keep their stored cap.
 */
export const NEW_ACCOUNT_TRIAL_DAYS = 14;
export const NEW_ACCOUNT_TRIAL_TOKEN_CAP = 5_000_000;
/** Matches temporaryTrialEntitlement's AI-first matching allowance. */
export const NEW_ACCOUNT_TRIAL_MATCHING_ALLOWANCE = 100;
type Db = Pick<SupabaseClient, "rpc">;
/** Grants at most once per account; a Free account becomes a trial, other plans are untouched. */
export async function grantNewAccountTrial(userId: string, db: Db = createSupabaseAdmin()) {
  try {
    const { data, error } = await db.rpc("om_grant_new_account_trial", {
      p_user: userId, p_days: NEW_ACCOUNT_TRIAL_DAYS,
      p_token_cap: NEW_ACCOUNT_TRIAL_TOKEN_CAP, p_allowance: NEW_ACCOUNT_TRIAL_MATCHING_ALLOWANCE,
    });
    if (error) throw new Error(error.message);
    return data === true;
  } catch (error) {
    // The account still works on Free; the owner can grant access from the database.
    console.error("[new-account-trial] grant failed", { message: error instanceof Error ? error.message : String(error) });
    return false;
  }
}
