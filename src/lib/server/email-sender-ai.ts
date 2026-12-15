import { createSupabaseAdmin } from "./supabase-admin";
import { EmailServiceNotFoundError } from "./email-service-types";
type DB = ReturnType<typeof createSupabaseAdmin>;
/** Senders whose mail is read with AI, for Settings. */
export async function listReadWithAiSenders(userId: string, db: DB = createSupabaseAdmin()) {
  const { data, error } = await db.from("email_sender_profiles")
    .select("identity_value,updated_at")
    .eq("user_id", userId)
    .eq("identity_type", "sender")
    .eq("read_with_ai", true)
    .order("identity_value");
  if (error) throw new Error(error.message);
  return ((data ?? []) as Array<{ identity_value: string }>).map(row => row.identity_value);
}
/** Stop reading a sender's mail with AI; their next bulk mail is triaged by rules again. */
export async function stopReadingSenderWithAi(userId: string, address: string, db: DB = createSupabaseAdmin()) {
  const sender = address.trim().toLowerCase();
  if (!sender) throw new EmailServiceNotFoundError("No sender address.");
  const { error } = await db.from("email_sender_profiles")
    .update({ read_with_ai: false, updated_at: new Date().toISOString() })
    .eq("user_id", userId)
    .eq("identity_type", "sender")
    .eq("identity_value", sender);
  if (error) throw new Error(error.message);
  return { sender };
}
