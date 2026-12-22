import ICAL from "ical.js";
import type { Database } from "@/lib/supabase/database.types";
import type { CalendarInviteRsvp, InviteResponseUnavailableReason } from "@/lib/email-calendar-invite";
import { createSupabaseAdmin } from "./supabase-admin";
import { activeDraftStates, isEditableDraftState } from "./email-draft-lifecycle";
import { encryptForUser } from "./user-data-keys";
import { loadMailAccount, mailAccountReadOnly, type StoredMailAccount } from "./mail-accounts";
import { requireMailSender } from "./mail-senders";
import { EmailServiceConflictError, EmailServiceNotFoundError } from "./email-service-types";
import type { EmailDraftState } from "@/lib/types";
import type { CalendarMirrorOutcome } from "./workspace-settlement";
import type { WorkspaceExternalMirror } from "./workspace-external-mirror";
/**
 * Responding to a calendar invite from the inbox (email client gaps, step 7d).
 *
 * Accept, Maybe or Decline creates a `calendar_reply` draft on the invite's message. The client
 * sends it through the normal send claim and undo queue (owner decision 5: the click is consent),
 * so the user gets the same 10-second Undo as any reply. When the send runs, `sendEmailDraft` asks
 * `calendarReplyForDraft` for the iTIP REPLY, which is built only if the reviewed invitation revision still matches. Only a
 * send the provider accepted changes anything else: `applySentCalendarReply` records the response
 * on the invite and creates, updates or removes the Albarque calendar item.
 */

type Db = ReturnType<typeof createSupabaseAdmin>;
type InviteRow = Database["public"]["Tables"]["email_calendar_invites"]["Row"];
export const CALENDAR_REPLY_PARTSTAT = {
  accepted: "ACCEPTED",
  tentative: "TENTATIVE",
  declined: "DECLINED",
} as const satisfies Record<CalendarInviteRsvp, string>;
type ReplyPartstat = (typeof CALENDAR_REPLY_PARTSTAT)[CalendarInviteRsvp];
const PARTSTAT_RSVP: Record<ReplyPartstat, CalendarInviteRsvp> = {
  ACCEPTED: "accepted",
  TENTATIVE: "tentative",
  DECLINED: "declined",
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ADDRESS = /^[^\s@<>()",;:\\[\]]+@[^\s@<>()",;:\\[\]]+\.[^\s@<>()",;:\\[\]]+$/;
const PRODID = "-//Albarque//Calendar invite reply//EN";
const REPLY_INVITE_COLUMNS =
  "id,user_id,account_id,message_id,ical_uid,recurrence_id,sequence,dtstamp,method,status,summary,starts_at,ends_at,all_day,rrule,location,organizer_email,organizer_name,attendee_email,attendee_name,partstat";
export type CalendarReplyInvite = Pick<InviteRow,
  "id" | "user_id" | "account_id" | "message_id" | "ical_uid" | "recurrence_id" | "sequence" | "dtstamp" | "method" | "status" |
  "summary" | "starts_at" | "ends_at" | "all_day" | "rrule" | "location" | "organizer_email" | "organizer_name" |
  "attendee_email" | "attendee_name" | "partstat">;
// The importer replaces invitation details only when (SEQUENCE, DTSTAMP) advances.
export function calendarInviteRevision(invite: Pick<InviteRow, "id" | "message_id" | "sequence" | "dtstamp">) {
  return JSON.stringify([invite.id, invite.message_id, invite.sequence, invite.dtstamp]);
}
const INVITE_CHANGED = "This invitation changed. Open the latest invitation and choose your response again.";
export function isCalendarInviteRsvp(value: unknown): value is CalendarInviteRsvp {
  return value === "accepted" || value === "tentative" || value === "declined";
}
function validAddress(value: string | null | undefined): value is string {
  return Boolean(value && value.length <= 320 && ADDRESS.test(value));
}
/** A `mailto:` value with the address percent-safe for a calendar URI. */
function mailto(address: string) {
  return `mailto:${address.toLowerCase()}`;
}
function utcTime(iso: string) {
  return ICAL.Time.fromJSDate(new Date(iso), true);
}
function dateValue(dateOrIso: string) {
  return ICAL.Time.fromDateString(dateOrIso.slice(0, 10));
}
/** Strips characters that would break a one-line text value (the subject and CN). */
function oneLine(value: string | null | undefined, max = 300) {
  return (value ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}
/**
 * The iTIP REPLY (RFC 5546 section 3.2.3) for the receiving mailbox's own attendee entry.
 *
 * It carries the organizer, the one attendee with its new PARTSTAT, the invite's UID and SEQUENCE
 * (so the organizer's calendar applies it to the version the user saw), RECURRENCE-ID for a single
 * changed occurrence, and a fresh DTSTAMP. DTSTART and SUMMARY are included for clients that show
 * replies before matching them.
 */
export function buildCalendarInviteReply(
  invite: Pick<CalendarReplyInvite, "ical_uid" | "recurrence_id" | "sequence" | "summary" | "starts_at" | "ends_at" | "all_day" | "organizer_email" | "organizer_name" | "attendee_email" | "attendee_name">,
  partstat: ReplyPartstat,
  now = new Date(),
): string {
  if (!validAddress(invite.organizer_email)) throw new EmailServiceConflictError("This invitation has no organizer to reply to.");
  if (!validAddress(invite.attendee_email)) throw new EmailServiceConflictError("This mailbox is not on the invitation's guest list.");
  if (!invite.ical_uid) throw new EmailServiceConflictError("This invitation cannot be answered.");

  const calendar = new ICAL.Component(["vcalendar", [], []]);
  calendar.updatePropertyWithValue("prodid", PRODID);
  calendar.updatePropertyWithValue("version", "2.0");
  calendar.updatePropertyWithValue("calscale", "GREGORIAN");
  calendar.updatePropertyWithValue("method", "REPLY");

  const event = new ICAL.Component("vevent");
  event.updatePropertyWithValue("uid", invite.ical_uid);
  event.updatePropertyWithValue("dtstamp", ICAL.Time.fromJSDate(now, true));
  event.updatePropertyWithValue("sequence", Math.max(0, Math.trunc(invite.sequence ?? 0)));
  if (invite.recurrence_id) {
    const recurrence = /^\d{4}-\d{2}-\d{2}$/.test(invite.recurrence_id)
      ? dateValue(invite.recurrence_id)
      : utcTime(invite.recurrence_id);
    event.updatePropertyWithValue("recurrence-id", recurrence);
  }
  event.updatePropertyWithValue("dtstart", invite.all_day ? dateValue(invite.starts_at) : utcTime(invite.starts_at));
  if (invite.ends_at) event.updatePropertyWithValue("dtend", invite.all_day ? dateValue(invite.ends_at) : utcTime(invite.ends_at));
  const summary = oneLine(invite.summary, 1000);
  if (summary) event.updatePropertyWithValue("summary", summary);

  const organizer = new ICAL.Property("organizer");
  organizer.setValue(mailto(invite.organizer_email));
  const organizerName = oneLine(invite.organizer_name);
  if (organizerName) organizer.setParameter("cn", organizerName);
  event.addProperty(organizer);

  const attendee = new ICAL.Property("attendee");
  attendee.setValue(mailto(invite.attendee_email));
  attendee.setParameter("partstat", partstat);
  const attendeeName = oneLine(invite.attendee_name);
  if (attendeeName) attendee.setParameter("cn", attendeeName);
  event.addProperty(attendee);

  calendar.addSubcomponent(event);
  return calendar.toString().replace(/\r?\n/g, "\r\n") + "\r\n";
}
const SUBJECT_PREFIX: Record<ReplyPartstat, string> = {
  ACCEPTED: "Accepted",
  TENTATIVE: "Tentative",
  DECLINED: "Declined",
};
const BODY_VERB: Record<ReplyPartstat, string> = {
  ACCEPTED: "has accepted this invitation.",
  TENTATIVE: "has tentatively accepted this invitation.",
  DECLINED: "has declined this invitation.",
};
/** The subject and plain-text body of the reply mail, in the form calendar clients send. */
export function calendarReplyEnvelope(invite: Pick<CalendarReplyInvite, "summary" | "attendee_email" | "attendee_name">, partstat: ReplyPartstat) {
  const title = oneLine(invite.summary) || "Invitation";
  const who = oneLine(invite.attendee_name) || invite.attendee_email || "The invitee";
  return { subject: `${SUBJECT_PREFIX[partstat]}: ${title}`, text: `${who} ${BODY_VERB[partstat]}` };
}
/**
 * Why the user cannot answer this invite from Albarque, or null when they can.
 *
 * Replies go out from the receiving mailbox account through the account mail path. Legacy
 * connector mail has no account to send from; a read-only Outlook account cannot send at all.
 */
export function inviteResponseUnavailableReason(
  invite: Pick<CalendarReplyInvite, "method" | "status" | "account_id" | "organizer_email" | "attendee_email" | "starts_at" | "ends_at" | "rrule">,
  account: Pick<StoredMailAccount, "enabled" | "status" | "transport" | "encrypted_credentials"> | null,
  now = Date.now(),
): InviteResponseUnavailableReason | null {
  if (invite.method !== "REQUEST" || invite.status?.toUpperCase() === "CANCELLED") return "cancelled";
  if (!validAddress(invite.attendee_email)) return "not_invited";
  if (!validAddress(invite.organizer_email)) return "no_organizer";
  if (invite.organizer_email!.toLowerCase() === invite.attendee_email!.toLowerCase()) return "organizer";
  const end = Date.parse(invite.ends_at ?? invite.starts_at);
  if (!invite.rrule && Number.isFinite(end) && end < now) return "ended";
  if (!invite.account_id || process.env.ALBARQUE_MULTI_ACCOUNT_EMAIL !== "true" || !account) return "no_account";
  if (account.enabled === false || account.status !== "connected") return "account_unavailable";
  if (mailAccountReadOnly(account)) return "read_only";
  return null;
}
const UNAVAILABLE_MESSAGE: Record<InviteResponseUnavailableReason, string> = {
  cancelled: "This event was cancelled.",
  not_invited: "This mailbox is not on the invitation's guest list.",
  no_organizer: "This invitation has no organizer to reply to.",
  organizer: "You organized this event.",
  ended: "This event has already ended.",
  no_account: "Responses can be sent only from a connected mailbox account.",
  account_unavailable: "Connect and enable this mailbox before responding.",
  read_only: "This account is connected read-only, so Albarque cannot send from it.",
};
async function loadOwnInvite(db: Db, userId: string, inviteId: string) {
  const { data, error } = await db
    .from("email_calendar_invites")
    .select(REPLY_INVITE_COLUMNS)
    .eq("user_id", userId)
    .eq("id", inviteId)
    .maybeSingle();
  if (error) throw new Error("Unable to load the calendar invite.");
  // Defence in depth: the service-role client bypasses row-level security.
  return data && data.user_id === userId ? (data as CalendarReplyInvite) : null;
}
/**
 * Creates (or reuses) the RSVP draft for one invite. The draft is not sent here: the caller sends
 * it through the send route, which queues it behind the undo window.
 */
export async function createCalendarInviteResponseDraft(input: {
  userId: string;
  messageId: string;
  inviteId: string;
  response: unknown;
  expectedInviteRevision: unknown;
  db?: Db;
  loadAccount?: (userId: string, accountId: string) => Promise<StoredMailAccount>;
}): Promise<{ draftId: string; updatedAt: string }> {
  const { userId, messageId, inviteId, response } = input;
  const db = input.db ?? createSupabaseAdmin();
  if (!UUID.test(messageId) || !UUID.test(inviteId)) throw new EmailServiceNotFoundError("Invitation not found.");
  if (!isCalendarInviteRsvp(response)) throw new EmailServiceConflictError("Choose Accept, Maybe or Decline.");
  const invite = await loadOwnInvite(db, userId, inviteId);
  if (!invite || invite.message_id !== messageId) throw new EmailServiceNotFoundError("Invitation not found.");
  const revision = calendarInviteRevision(invite);
  if (input.expectedInviteRevision !== revision) throw new EmailServiceConflictError(INVITE_CHANGED);

  const account = invite.account_id
    ? await (input.loadAccount ?? loadMailAccount)(userId, invite.account_id).catch(() => null)
    : null;
  const unavailable = inviteResponseUnavailableReason(invite, account);
  if (unavailable) throw new EmailServiceConflictError(UNAVAILABLE_MESSAGE[unavailable]);
  if (!account || account.user_id !== userId) throw new EmailServiceConflictError(UNAVAILABLE_MESSAGE.no_account);

  const message = await db
    .from("email_messages")
    .select("id,user_id,account_id,provider")
    .eq("user_id", userId)
    .eq("id", messageId)
    .maybeSingle();
  if (message.error) throw new Error("Unable to load the email.");
  if (!message.data || message.data.user_id !== userId || message.data.account_id !== invite.account_id) {
    throw new EmailServiceNotFoundError("Invitation not found.");
  }

  // Reply as the invited address when the account can send as it; otherwise as the account.
  const fromEmail = await requireMailSender(account, invite.attendee_email).catch(() => account.email);
  const partstat = CALENDAR_REPLY_PARTSTAT[response];
  const envelope = calendarReplyEnvelope(invite, partstat);
  const payload = {
    account_id: account.id,
    // The send path refuses a draft whose provider differs from its sending account's.
    provider: account.provider as Database["public"]["Enums"]["email_provider"],
    draft_kind: "calendar_reply",
    calendar_invite_id: invite.id,
    calendar_response: partstat,
    calendar_invite_revision: revision,
    to_email: invite.organizer_email!,
    to_emails: [invite.organizer_email!],
    cc_emails: [],
    bcc_emails: [],
    reply_mode: "custom" as const,
    from_email: fromEmail,
    subject: envelope.subject,
    summary: "Calendar response",
    suggested_reply: await encryptForUser(userId, envelope.text, db),
    compose_signature: null,
    action_items: [],
    state: "draft" as const,
    last_error: null,
    sent_message_id: null,
    send_method: null,
  };

  const existing = await db
    .from("email_drafts")
    .select("id,state,updated_at")
    .eq("user_id", userId)
    .eq("message_id", messageId)
    .eq("draft_kind", "calendar_reply")
    .in("state", activeDraftStates)
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (existing.error) throw new Error("Unable to prepare the response.");
  if (existing.data) {
    if (!isEditableDraftState(existing.data.state as EmailDraftState)) {
      throw new EmailServiceConflictError("Your previous response is still being sent.");
    }
    const updated = await db
      .from("email_drafts")
      .update({ ...payload, updated_at: new Date(Math.max(Date.now(), Date.parse(existing.data.updated_at) + 1)).toISOString() })
      .eq("user_id", userId)
      .eq("id", existing.data.id)
      .eq("state", existing.data.state)
      .eq("updated_at", existing.data.updated_at)
      .select("id,updated_at")
      .maybeSingle();
    if (updated.error) throw new Error("Unable to prepare the response.");
    if (!updated.data) throw new EmailServiceConflictError("Your previous response changed. Please try again.");
    return { draftId: updated.data.id, updatedAt: updated.data.updated_at };
  }
  const inserted = await db
    .from("email_drafts")
    .insert({ user_id: userId, message_id: messageId, ...payload, updated_at: new Date().toISOString() })
    .select("id,updated_at")
    .single();
  if (inserted.error || !inserted.data) throw new Error("Unable to prepare the response.");
  return { draftId: inserted.data.id, updatedAt: inserted.data.updated_at };
}
type CalendarReplyDraft = { calendar_invite_id: string | null; calendar_response: string | null; calendar_invite_revision: string | null; draft_kind: string; user_id: string };
async function loadCalendarReplyDraft(db: Db, userId: string, draftId: string) {
  const { data, error } = await db
    .from("email_drafts")
    .select("user_id,draft_kind,calendar_invite_id,calendar_response,calendar_invite_revision")
    .eq("user_id", userId)
    .eq("id", draftId)
    .maybeSingle();
  if (error) throw new Error("Unable to load the calendar response.");
  const row = data as CalendarReplyDraft | null;
  if (!row || row.user_id !== userId || row.draft_kind !== "calendar_reply" || !row.calendar_invite_id) return null;
  const partstat = row.calendar_response as ReplyPartstat;
  if (!Object.hasOwn(PARTSTAT_RSVP, partstat)) return null;
  return { inviteId: row.calendar_invite_id, partstat, revision: row.calendar_invite_revision };
}
/**
 * Validates the reviewed revision and captures the invitation for delivery and follow-up.
 */
export async function calendarReplyForDraft(userId: string, draftId: string, db: Db = createSupabaseAdmin(), now = new Date()) {
  const draft = await loadCalendarReplyDraft(db, userId, draftId);
  if (!draft) throw new EmailServiceConflictError("This calendar response is incomplete.");
  const invite = await loadOwnInvite(db, userId, draft.inviteId);
  if (!invite) throw new EmailServiceConflictError("This invitation is no longer available.");
  if (invite.method !== "REQUEST" || invite.status?.toUpperCase() === "CANCELLED") {
    throw new EmailServiceConflictError("This event was cancelled, so no response was sent.");
  }
  if (draft.revision !== calendarInviteRevision(invite)) throw new EmailServiceConflictError(INVITE_CHANGED);
  return {
    draftId,
    invite: { ...invite },
    partstat: draft.partstat,
    icalEvent: {
      method: "REPLY" as const,
      filename: "invite.ics",
      content: buildCalendarInviteReply(invite, draft.partstat, now),
    },
  };
}
type CalendarItemWriter = {
  create(userId: string, item: CalendarItemFromInvite, inviteId: string): Promise<CalendarMirrorOutcome[]>;
  update(userId: string, calendarItemId: string, item: CalendarItemFromInvite): Promise<CalendarMirrorOutcome[]>;
  remove(userId: string, calendarItemId: string): Promise<void>;
};
export type CalendarItemFromInvite = {
  title: string;
  kind: "call";
  startsAt: string;
  endsAt?: string;
  allDay: boolean;
  location?: string;
  notes: string;
  icalUid: string;
};
export function calendarItemFromInvite(invite: Pick<CalendarReplyInvite, "summary" | "starts_at" | "ends_at" | "all_day" | "location" | "ical_uid">, partstat: ReplyPartstat): CalendarItemFromInvite {
  const title = oneLine(invite.summary, 300) || "Invitation";
  return {
    title,
    kind: "call",
    startsAt: invite.all_day ? invite.starts_at.slice(0, 10) : new Date(invite.starts_at).toISOString(),
    // All-day items are a single day in Albarque; a timed item keeps the invite's end.
    endsAt: invite.all_day || !invite.ends_at ? undefined : new Date(invite.ends_at).toISOString(),
    allDay: invite.all_day,
    location: oneLine(invite.location, 1000) || undefined,
    notes: partstat === "TENTATIVE" ? "Tentative: you answered Maybe to this invitation." : "",
    icalUid: invite.ical_uid,
  };
}
async function defaultCalendarItemWriter(db: Db, mirror?: WorkspaceExternalMirror): Promise<CalendarItemWriter> {
  const { settleWorkspaceAction } = await import("./workspace-settlement");
  // The reply was already sent, so a failed mirror to Google is reported as that event's outcome, not raised.
  const options = { provenance: "invite_reply" as const, db, mirror };
  return {
    async create(userId, item, inviteId) {
      return (await settleWorkspaceAction(userId, { action: "apply", mutation: { kind: "create_calendar_item", calendarItem: item } }, { ...options, calendarInviteId: inviteId })).calendarSync;
    },
    async update(userId, calendarItemId, item) {
      return (await settleWorkspaceAction(userId, { action: "apply", mutation: { kind: "update_calendar_item", calendarItemId, patch: item } }, options)).calendarSync;
    },
    async remove(userId, calendarItemId) {
      await settleWorkspaceAction(userId, { action: "delete_calendar_item", calendarItemId }, options);
    },
  };
}
/**
 * Runs after the provider accepted a calendar reply. Records the response on the invite, then
 * makes the Albarque calendar match it: Accept and Maybe create or update the item for this
 * invite, Decline removes an item the invite created. Returns each mirrored event's outcome, as a
 * manual change does, so a failed copy to Google reaches the caller. Other failures are logged;
 * the reply has already been sent and must never be reported as failed.
 */
export async function applySentCalendarReply(
  userId: string,
  reply: Awaited<ReturnType<typeof calendarReplyForDraft>>,
  db: Db = createSupabaseAdmin(),
  options: { writer?: CalendarItemWriter; mirror?: WorkspaceExternalMirror; now?: Date } = {},
): Promise<{ calendarSync: CalendarMirrorOutcome[] }> {
  let calendarSync: CalendarMirrorOutcome[] = [];
  try {
    const { invite, partstat } = reply;
    const now = options.now ?? new Date();
    const update = db
      .from("email_calendar_invites")
      .update({ partstat: partstat, partstat_dtstamp: now.toISOString(), updated_at: now.toISOString() })
      .eq("user_id", userId)
      .eq("id", invite.id)
      .eq("message_id", invite.message_id)
      .eq("sequence", invite.sequence);
    const recorded = await (invite.dtstamp === null ? update.is("dtstamp", null) : update.eq("dtstamp", invite.dtstamp))
      .select("id")
      .maybeSingle();
    if (recorded.error) throw new Error("Unable to record the response.");
    // A newer request or cancellation arrived during delivery. Leave it unanswered.
    if (!recorded.data) return { calendarSync };

    // A response for one changed occurrence never touches the series item.
    if (invite.recurrence_id) return { calendarSync };
    const items = await db
      .from("workspace_calendar_items")
      .select("id,user_id")
      .eq("user_id", userId)
      .eq("calendar_invite_id", invite.id)
      .order("created_at", { ascending: true })
      .limit(5);
    if (items.error) throw new Error("Unable to load the calendar item.");
    const own = (items.data ?? []).filter(item => item.user_id === userId);
    const writer = options.writer ?? await defaultCalendarItemWriter(db, options.mirror);
    if (partstat === "DECLINED") {
      for (const item of own) await writer.remove(userId, item.id);
      return { calendarSync };
    }
    const item = calendarItemFromInvite(invite, partstat);
    calendarSync = own[0] ? await writer.update(userId, own[0].id, item) : await writer.create(userId, item, invite.id);
  } catch (error) {
    console.error("[calendar-reply] follow-up after send failed", {
      draftId: reply.draftId,
      reason: error instanceof Error ? error.message.slice(0, 200) : "unknown",
    });
  }
  // A queued send has no caller to show the outcome, so a failed copy is also logged.
  for (const outcome of calendarSync) {
    if (outcome.status === "failed") console.error("[calendar-reply] Google sync failed:", outcome.error?.slice(0, 200) ?? "unknown");
  }
  return { calendarSync };
}
/** "Remove from calendar" on a cancelled invite: deletes the Albarque items it created. */
export async function removeCancelledInviteFromCalendar(
  userId: string,
  messageId: string,
  inviteId: string,
  db: Db = createSupabaseAdmin(),
  writer?: Pick<CalendarItemWriter, "remove">,
) {
  if (!UUID.test(messageId) || !UUID.test(inviteId)) throw new EmailServiceNotFoundError("Invitation not found.");
  const invite = await loadOwnInvite(db, userId, inviteId);
  if (!invite || invite.message_id !== messageId) throw new EmailServiceNotFoundError("Invitation not found.");
  if (invite.method !== "CANCEL" && invite.status?.toUpperCase() !== "CANCELLED") {
    throw new EmailServiceConflictError("Only a cancelled event can be removed here.");
  }
  // Calendar items store the UID, but cannot identify a single occurrence of it.
  if (invite.recurrence_id !== null) {
    throw new EmailServiceConflictError("A single cancelled occurrence cannot be removed here.");
  }
  const items = await db
    .from("workspace_calendar_items")
    .select("id,user_id")
    .eq("user_id", userId)
    .eq("calendar_invite_id", invite.id)
    .limit(5);
  if (items.error) throw new Error("Unable to load the calendar item.");
  const own = (items.data ?? []).filter(item => item.user_id === userId);
  const remove = writer ?? await defaultCalendarItemWriter(db);
  for (const item of own) await remove.remove(userId, item.id);
  return { removed: own.length };
}
