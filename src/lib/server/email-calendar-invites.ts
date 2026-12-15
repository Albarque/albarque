import type { EmailAttachmentSummary } from "@/lib/types";
import { isCalendarAttachment } from "@/lib/email-calendar-invite";
import { MAX_CALENDAR_INVITE_BYTES, normalizeAddress, parseCalendarInvite, type ParsedCalendarInvite } from "./calendar-invite-parser";
import type { createSupabaseAdmin } from "./supabase-admin";
/**
 * Stores the calendar invites carried by an imported message (step 7a).
 *
 * Called by inbound routing for every mail path (account sync for Gmail, Outlook and IMAP, and the
 * legacy Gmail connector) once the message row exists. An invite is an enhancement of the mail,
 * so parse and storage failures are logged and never fail the import.
 */

type Db = ReturnType<typeof createSupabaseAdmin>;
export { isCalendarAttachment };
/** Parses every calendar part of a message; duplicate parts (inline plus invite.ics) collapse. */
export function parseMessageCalendarInvites(
  attachments: EmailAttachmentSummary[],
  bytesById: Map<string, Buffer> | undefined,
  ownAddresses: Iterable<string>,
): ParsedCalendarInvite[] {
  const own = [...ownAddresses];
  const byKey = new Map<string, ParsedCalendarInvite>();
  for (const attachment of attachments) {
    if (!isCalendarAttachment(attachment)) continue;
    const bytes = bytesById?.get(attachment.id);
    if (!bytes || bytes.length === 0 || bytes.length > MAX_CALENDAR_INVITE_BYTES) continue;
    for (const invite of parseCalendarInvite(bytes, { mimeMethod: attachment.calendarMethod, ownAddresses: own })) {
      const key = `${invite.method}\u0000${invite.uid}\u0000${invite.recurrenceId ?? ""}`;
      const previous = byKey.get(key);
      if (!previous || compareInviteVersion(invite, previous) > 0) byKey.set(key, invite);
    }
  }
  return [...byKey.values()];
}
/** Positive when `a` is newer: SEQUENCE first, then DTSTAMP (missing is oldest). */
export function compareInviteVersion(a: Pick<ParsedCalendarInvite, "sequence" | "dtstamp">, b: Pick<ParsedCalendarInvite, "sequence" | "dtstamp">) {
  if (a.sequence !== b.sequence) return a.sequence - b.sequence;
  return (a.dtstamp ? Date.parse(a.dtstamp) : -Infinity) - (b.dtstamp ? Date.parse(b.dtstamp) : -Infinity) || 0;
}
/** The receiving mailbox address and its verified aliases; every connected address without one. */
export async function loadInviteRecipientAddresses(db: Db, userId: string, accountId: string | null | undefined) {
  const addresses = new Set<string>();
  if (accountId) {
    const [account, aliases] = await Promise.all([
      db.from("email_accounts").select("email").eq("user_id", userId).eq("id", accountId).maybeSingle(),
      db.from("email_account_verified_reply_aliases").select("email").eq("user_id", userId).eq("account_id", accountId),
    ]);
    if (account.error || aliases.error) throw new Error("Unable to load mailbox addresses.");
    if (account.data?.email) addresses.add(normalizeAddress(account.data.email));
    for (const alias of aliases.data ?? []) if (alias.email) addresses.add(normalizeAddress(alias.email));
    return addresses;
  }
  const [accounts, connectors] = await Promise.all([
    db.from("email_accounts").select("email").eq("user_id", userId),
    db.from("email_connectors").select("from_email").eq("user_id", userId),
  ]);
  if (accounts.error || connectors.error) throw new Error("Unable to load mailbox addresses.");
  for (const row of accounts.data ?? []) if (row.email) addresses.add(normalizeAddress(row.email));
  for (const row of connectors.data ?? []) if (row.from_email) addresses.add(normalizeAddress(row.from_email));
  return addresses;
}
export function calendarInviteRpcPayload(invite: ParsedCalendarInvite) {
  return {
    method: invite.method,
    uid: invite.uid,
    recurrence_id: invite.recurrenceId,
    sequence: invite.sequence,
    dtstamp: invite.dtstamp,
    status: invite.status,
    summary: invite.summary,
    starts_at: invite.startsAt,
    ends_at: invite.endsAt,
    all_day: invite.allDay,
    tzid: invite.tzid,
    rrule: invite.rrule,
    location: invite.location,
    conference_url: invite.conferenceUrl,
    organizer_email: invite.organizer?.email ?? null,
    organizer_name: invite.organizer?.name ?? null,
    attendee_email: invite.attendee?.email ?? null,
    attendee_name: invite.attendee?.name ?? null,
    partstat: invite.attendee?.partstat ?? null,
  };
}
export async function persistEmailCalendarInvites({
  db, userId, messageId, accountId, attachments, bytesById,
}: {
  db: Db;
  userId: string;
  messageId: string;
  accountId: string | null | undefined;
  attachments: EmailAttachmentSummary[] | undefined;
  bytesById: Map<string, Buffer> | undefined;
}): Promise<number> {
  if (!attachments?.some(isCalendarAttachment) || !bytesById?.size) return 0;
  try {
    const own = await loadInviteRecipientAddresses(db, userId, accountId);
    const invites = parseMessageCalendarInvites(attachments, bytesById, own);
    if (!invites.length) return 0;
    const { data, error } = await db.rpc("om_record_email_calendar_invites", {
      p_user_id: userId,
      // The function accepts null: a legacy message without a mailbox account.
      p_account_id: (accountId ?? null) as string,
      p_message_id: messageId,
      p_invites: invites.map(calendarInviteRpcPayload),
    });
    if (error) throw new Error(error.message);
    return typeof data === "number" ? data : 0;
  } catch (error) {
    console.error("[mail-import] calendar invite not stored", {
      messageId,
      reason: error instanceof Error ? error.message.slice(0, 200) : "unknown",
    });
    return 0;
  }
}
