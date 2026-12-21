import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseAdmin } from "./supabase-admin";
import { MailAccountError } from "./mail-account-error";
export async function assertLegacyMailEnabled(userId: string, provider: string, db: Pick<SupabaseClient, "from"> = createSupabaseAdmin(), email?: string) {
  if (process.env.ALBARQUE_MULTI_ACCOUNT_EMAIL !== "true") return;
  let query = db.from("email_accounts").select("enabled").eq("user_id", userId).eq("provider", provider).not("legacy_connector_id", "is", null);
  if (email) query = query.eq("email", email.toLowerCase());
  const { data, error } = await query.maybeSingle();
  if (error) throw new Error("Could not verify email account availability.");
  if (data?.enabled === false) throw new Error("Enable this email account before continuing.");
}
export async function requireUnambiguousLegacyAccount(
  userId: string,
  provider?: string,
) {
  if (process.env.ALBARQUE_MULTI_ACCOUNT_EMAIL !== "true") return;
  let query = createSupabaseAdmin()
    .from("email_accounts")
    .select("id")
    .eq("user_id", userId)
    .eq("status", "connected").eq("enabled", true);
  if (provider) query = query.eq("provider", provider);
  const { data, error } = await query.limit(2);
  if (error)
    throw new MailAccountError("Unable to resolve sending account.", 503);
  if ((data?.length ?? 0) > 1)
    throw new MailAccountError(
      "Select an email account before continuing.",
      409,
    );
}
