import { createSupabaseAdmin } from "./supabase-admin";
import { calendarSchemeFromLegacy, calendarSchemePreset, validateCalendarScheme, type SavedCalendarScheme } from "@/lib/calendar-scheme";
import type { CalendarColorRule } from "@/lib/calendar-color-scheme";
export async function loadCalendarScheme(userId: string): Promise<SavedCalendarScheme> {
  const db = createSupabaseAdmin();
  const { data, error } = await db.from("workspace_calendar_schemes_v2").select("scheme_json,version").eq("user_id", userId).maybeSingle();
  if (error) throw new Error(error.message);
  if (data) return { scheme: validateCalendarScheme(data.scheme_json), version: String(data.version), legacyVersion: null, source: "saved" };
  const legacy = await db.from("workspace_calendar_color_schemes").select("rules_json,version").eq("user_id", userId).maybeSingle();
  if (legacy.error) throw new Error(legacy.error.message);
  if (legacy.data) return { scheme: validateCalendarScheme(calendarSchemeFromLegacy(legacy.data.rules_json as unknown as CalendarColorRule[])), version: null, legacyVersion: String(legacy.data.version), source: "legacy" };
  return { scheme: calendarSchemePreset("simple"), version: null, legacyVersion: null, source: "default" };
}
