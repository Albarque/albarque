import { inviteResponse, knownTimeZone, safeConferenceUrl, type EmailCalendarInviteView, type InviteClash } from "@/lib/email-calendar-invite";
import type { Database } from "@/lib/supabase/database.types";
import { createSupabaseAdmin } from "./supabase-admin";
import { EmailServiceNotFoundError } from "./email-service-types";
import { calendarInviteRevision, inviteResponseUnavailableReason } from "./calendar-invite-reply";
import { loadMailAccount, type StoredMailAccount } from "./mail-accounts";
import { listPrimaryCalendarOccurrences } from "./updates-calendar-context";
/**
 * Reads the calendar invites stored for one message (step 7b, the invite card).
 *
 * The service-role client bypasses row-level security, so every query is scoped to the signed-in
 * user here: the message must be theirs, and only their invite rows for it are returned.
 */

type Db = ReturnType<typeof createSupabaseAdmin>;
type InviteRow = Database["public"]["Tables"]["email_calendar_invites"]["Row"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INVITE_COLUMNS =
  "id,user_id,account_id,message_id,ical_uid,recurrence_id,sequence,dtstamp,method,status,summary,starts_at,ends_at,all_day,tzid,rrule,location,conference_url,organizer_email,organizer_name,attendee_email,attendee_name,partstat";
/** A message carries at most 100 invites (the storage function's limit); the card shows the first few. */
const MAX_CARDS = 20;
export function calendarInviteView(row: Pick<InviteRow, "id" | "message_id" | "ical_uid" | "recurrence_id" | "sequence" | "dtstamp" | "method" | "status" | "summary" | "starts_at" | "ends_at" | "all_day" | "tzid" | "rrule" | "location" | "conference_url" | "organizer_email" | "organizer_name" | "attendee_email" | "attendee_name" | "partstat">): EmailCalendarInviteView {
  const cancelled = row.method === "CANCEL" || row.status?.toUpperCase() === "CANCELLED";
  return {
    id: row.id,
    messageId: row.message_id,
    icalUid: row.ical_uid,
    recurrenceId: row.recurrence_id,
    sequence: row.sequence,
    revision: calendarInviteRevision(row),
    cancelled,
    title: row.summary?.trim() || null,
    startsAt: new Date(row.starts_at).toISOString(),
    endsAt: row.ends_at ? new Date(row.ends_at).toISOString() : null,
    allDay: row.all_day,
    organizerTimeZone: row.all_day ? null : knownTimeZone(row.tzid),
    rrule: row.rrule,
    location: row.location?.trim() || null,
    conferenceUrl: safeConferenceUrl(row.conference_url),
    organizer: row.organizer_email || row.organizer_name
      ? { email: row.organizer_email, name: row.organizer_name?.trim() || null }
      : null,
    attendee: row.attendee_email ? { email: row.attendee_email, name: row.attendee_name } : null,
    response: row.attendee_email ? inviteResponse(row.partstat) : null,
  };
}
export async function listMessageCalendarInvites(
  userId: string,
  messageId: string,
  db: Db = createSupabaseAdmin(),
  deps: InviteViewDeps = {},
): Promise<EmailCalendarInviteView[]> {
  if (!UUID.test(messageId)) throw new EmailServiceNotFoundError("Email not found.");
  const message = await db
    .from("email_messages")
    .select("id")
    .eq("user_id", userId)
    .eq("id", messageId)
    .maybeSingle();
  if (message.error) throw new Error("Unable to load the email.");
  if (!message.data) throw new EmailServiceNotFoundError("Email not found.");

  const invites = await db
    .from("email_calendar_invites")
    .select(INVITE_COLUMNS)
    .eq("user_id", userId)
    .eq("message_id", messageId)
    .in("method", ["REQUEST", "CANCEL"])
    .order("starts_at", { ascending: true })
    .limit(MAX_CARDS);
  if (invites.error) throw new Error("Unable to load the calendar invite.");
  // Defence in depth: never return a row that is not this user's message, whatever the query layer did.
  const rows = (invites.data ?? []).filter(row => row.user_id === userId && row.message_id === messageId);
  if (!rows.length) return [];
  return enrichInviteViews(userId, rows as Array<InviteRow & { account_id: string | null }>, db, deps);
}
export type InviteViewDeps = {
  loadAccount?: (userId: string, accountId: string) => Promise<StoredMailAccount>;
  /** Google Calendar occurrences in a window; undefined when Google Calendar is not connected. */
  listGoogleOccurrences?: (userId: string, from: number, to: number) => Promise<GoogleOccurrence[] | undefined>;
  now?: number;
};
type GoogleOccurrence = Awaited<ReturnType<typeof listPrimaryCalendarOccurrences>> extends (infer T)[] | undefined ? T : never;
type ClashCandidate = InviteClash & { icalUid?: string | null; inviteId?: string | null; declined?: boolean; transparent?: boolean };
const MAX_CLASHES = 3;
function overlaps(a: { startsAt: string; endsAt: string | null }, b: { startsAt: string; endsAt?: string | null }) {
  const aStart = Date.parse(a.startsAt), aEnd = Date.parse(a.endsAt ?? a.startsAt);
  const bStart = Date.parse(b.startsAt), bEnd = Date.parse(b.endsAt ?? b.startsAt);
  return [aStart, aEnd, bStart, bEnd].every(Number.isFinite) && bStart < aEnd && bEnd > aStart;
}
/**
 * Adds what the card needs beyond the stored invite: whether the user can answer it (7d), whether
 * the event is already on their calendar, and which of their timed events overlap it (7b).
 * Calendar reads are best effort; a failure leaves the card without that line, never without the card.
 */
async function enrichInviteViews(
  userId: string,
  rows: Array<InviteRow & { account_id: string | null }>,
  db: Db,
  deps: InviteViewDeps,
): Promise<EmailCalendarInviteView[]> {
  const now = deps.now ?? Date.now();
  const accountIds = [...new Set(rows.flatMap(row => row.account_id ? [row.account_id] : []))];
  const accounts = new Map(await Promise.all(accountIds.map(async id => [
    id,
    await (deps.loadAccount ?? loadMailAccount)(userId, id).then(account => account.user_id === userId ? account : null).catch(() => null),
  ] as const)));

  const inviteIds = rows.map(row => row.id);
  const timed = rows.filter(row => !row.all_day && !row.rrule && row.ends_at && Date.parse(row.ends_at) > now
    && row.method === "REQUEST" && row.status?.toUpperCase() !== "CANCELLED");
  const from = Math.min(...rows.map(row => Date.parse(row.starts_at))) - 60_000;
  const to = Math.max(...rows.map(row => Date.parse(row.ends_at ?? row.starts_at))) + 60_000;
  const [items, overlapping, google] = await Promise.all([
    db.from("workspace_calendar_items").select("id,user_id,calendar_invite_id").eq("user_id", userId).in("calendar_invite_id", inviteIds).limit(50),
    timed.length
      ? db.from("workspace_calendar_items").select("user_id,title,starts_at,ends_at,all_day,calendar_invite_id").eq("user_id", userId)
        .eq("all_day", false).lt("starts_at", new Date(to).toISOString()).gt("ends_at", new Date(from).toISOString())
        .order("starts_at").limit(20)
      : Promise.resolve({ data: [], error: null }),
    (deps.listGoogleOccurrences ?? ((user, start, end) => listPrimaryCalendarOccurrences(user, start, end, AbortSignal.timeout(6000))))(userId, from, to)
      .then(list => ({ ok: true as const, list }), () => ({ ok: false as const, list: undefined })),
  ]);
  const ownItems = items.error ? null : (items.data ?? []).filter(item => item.user_id === userId);
  const localClashes: ClashCandidate[] = overlapping.error ? [] : (overlapping.data ?? [])
    .filter(item => item.user_id === userId && item.ends_at)
    .map(item => ({ title: item.title, startsAt: item.starts_at, endsAt: item.ends_at, allDay: false, inviteId: item.calendar_invite_id }));
  const googleClashes: ClashCandidate[] = (google.list ?? []).filter(event => !event.allDay)
    .map(event => ({ title: event.title, startsAt: event.startsAt, endsAt: event.endsAt ?? null, allDay: false,
      icalUid: event.icalUid ?? null, declined: event.declined, transparent: event.transparent }));

  return rows.map(row => {
    const view = calendarInviteView(row);
    const account = row.account_id ? accounts.get(row.account_id) ?? null : null;
    view.responseUnavailable = inviteResponseUnavailableReason(row, account, now);
    const item = ownItems?.find(candidate => candidate.calendar_invite_id === row.id);
    const googleCopy = google.list?.find(event => event.icalUid === row.ical_uid && !event.declined);
    view.calendar = item
      ? { state: "present", source: "albarque", calendarItemId: item.id }
      : googleCopy ? { state: "present", source: "google" }
      : ownItems === null || !google.ok ? { state: "unknown" }
      : { state: "absent" };
    if (timed.includes(row)) {
      const range = { startsAt: view.startsAt, endsAt: view.endsAt };
      view.clashes = [...localClashes, ...googleClashes]
        .filter(event => event.inviteId !== row.id && event.icalUid !== row.ical_uid && !event.declined && !event.transparent && overlaps(range, event))
        .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
        .slice(0, MAX_CLASHES)
        .map(({ title, startsAt, endsAt, allDay }) => ({ title: title.slice(0, 200), startsAt, endsAt, allDay }));
    } else view.clashes = [];
    return view;
  });
}
