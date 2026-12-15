import { createSupabaseAdmin } from "./supabase-admin";
import { loadMailAccount, MailAccountError } from "./mail-accounts";
export async function getPrimaryMailAccountId(userId: string, db = createSupabaseAdmin()): Promise<string | null> {
  const { data, error } = await db.from("workspace_settings")
    .select("primary_email_account_id").eq("user_id", userId).maybeSingle();
  if (error) throw new Error("Unable to load the primary email account.");
  return data?.primary_email_account_id ?? null;
}
export async function setPrimaryMailAccountId(userId: string, accountId: string, db = createSupabaseAdmin()) {
  const account = await loadMailAccount(userId, accountId);
  if (account.status !== "connected" || account.enabled === false) {
    throw new MailAccountError("Connect and enable this account before making it primary.", 409);
  }
  const { error } = await db.from("workspace_settings").upsert({
    user_id: userId,
    primary_email_account_id: account.id,
    updated_at: new Date().toISOString(),
  }, { onConflict: "user_id" });
  if (error) throw new Error("Unable to save the primary email account.");
  return account.id;
}
