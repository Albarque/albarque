import { createSupabaseAdmin } from "./supabase-admin";
import { wakeBackgroundDrainQueue } from "./background-drain/runner";
type Db = ReturnType<typeof createSupabaseAdmin>;
/**
 * Asks for new mail now: the user's connected accounts become due at once (a wait after an
 * earlier failure is lifted, since the user asked), and the mail-sync drain is woken instead of
 * waiting for its next turn. The sync itself runs in the background; the Inbox updates as it lands.
 */
export async function requestMailRefresh(userId: string, db: Db = createSupabaseAdmin()) {
  const { data, error } = await db.from("email_accounts")
    .update({ last_sync_at: null, retry_at: null })
    .eq("user_id", userId).eq("status", "connected").eq("enabled", true).neq("transport", "legacy_smtp")
    .select("id");
  if (error) throw new Error("Unable to refresh mail.");
  const accounts = (data ?? []).length;
  if (accounts) wakeBackgroundDrainQueue("mail-sync");
  return { accounts };
}
