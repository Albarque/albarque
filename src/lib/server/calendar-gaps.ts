import { createSupabaseAdmin } from "./supabase-admin";
import { updateData } from "./connected-update-source";
type DB = ReturnType<typeof createSupabaseAdmin>;
export async function calendarGapSettings(userId: string, db: Pick<DB, "from">) {
  return updateData<{ locale?: string; time_zone: string; paused: boolean; connected_preferences?: { sources?: string[] } }>(
    db.from("manager_proactive_settings").select("locale,time_zone,paused,connected_preferences")
      .eq("user_id", userId).maybeSingle());
}
