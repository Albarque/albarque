import { localTimeZone } from "@/lib/local-time-zone";
import { createSupabaseAdmin } from "./supabase-admin";
type DB = Pick<ReturnType<typeof createSupabaseAdmin>, "from">;
/**
 * Updates, quiet hours and briefings read the time zone stored with the
 * person's Updates settings. Its default came from the hosted service (Tokyo)
 * and was corrected only when the Updates page was opened, so background work
 * could run on Tokyo time for days. The desktop app sets it from this computer
 * when it starts. A person who has no Updates settings yet gets them later,
 * from the page that creates them, with the browser's zone.
 */
export async function syncDesktopTimeZone(userId: string, db: DB = createSupabaseAdmin(), timeZone = localTimeZone()) {
  const { error } = await db.from("manager_proactive_settings").update({ time_zone: timeZone })
    .eq("user_id", userId).neq("time_zone", timeZone);
  if (error) throw new Error("TIME_ZONE_SYNC_FAILED");
  return timeZone;
}
