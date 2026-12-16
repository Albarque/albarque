import { matchesExistingCalendarItem } from "./manual-calendar-proposal-admission";
export { matchesExistingCalendarItem } from "./manual-calendar-proposal-admission";
import type { ProposedWorkspaceMutation } from "@/lib/types";
import { parseUpdatesPreferences } from "@/lib/updates-policy";
import type { SupabaseLike } from "./email-work-job-queue";
import { listPrimaryCalendarOccurrences } from "./updates-calendar-context";
import { matchableCalendarEvents } from "@/lib/calendar-occurrence-match";
const day = 86400000;
export async function existingCalendarProposalIds(userId: string, mutations: ProposedWorkspaceMutation[], db: SupabaseLike, background = false) {
  const timestamps = mutations.flatMap(mutation =>
    mutation.kind === "create_calendar_item" ? [Date.parse(mutation.calendarItem.startsAt)] : []).filter(Number.isFinite);
  if (!timestamps.length) return new Set<string>();
  const from = Math.min(...timestamps) - day, to = Math.max(...timestamps) + day;
  const settings = await db.from("manager_proactive_settings").select("time_zone,paused,connected_preferences")
    .eq("user_id", userId).maybeSingle();
  if (settings.error) throw new Error("Could not check calendar access.");
  const preferences = settings.data?.connected_preferences;
  if (background && (settings.data?.paused ||
      (preferences != null && !parseUpdatesPreferences(preferences)?.sources.includes("calendar")))) return new Set<string>();
  const [local, connector] = await Promise.all([
    db.from("workspace_calendar_items").select("title,starts_at,ends_at,all_day,location,ical_uid")
      .eq("user_id", userId).gte("starts_at", new Date(from).toISOString()).lt("starts_at", new Date(to).toISOString()),
    db.from("calendar_connectors").select("status").eq("user_id", userId).eq("provider", "google").maybeSingle(),
  ]);
  if (local.error || connector.error) throw new Error("Could not check existing calendar bookings.");
  const connected = connector.data?.status === "configured"
    ? await listPrimaryCalendarOccurrences(userId, from, to, AbortSignal.timeout(8000)) : [];
  if (!connected) throw new Error("Could not verify existing bookings in Google Calendar.");
  const events = [
    ...(local.data ?? []).map(row => ({ title: row.title, startsAt: row.starts_at, endsAt: row.ends_at ?? undefined,
      allDay: row.all_day, icalUid: row.ical_uid ?? undefined, location: row.location ?? undefined })),
    ...matchableCalendarEvents(connected),
  ];
  return new Set(mutations.filter(mutation => matchesExistingCalendarItem(mutation, events, settings.data?.time_zone ?? undefined))
    .map(mutation => mutation.id));
}
