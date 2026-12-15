import type { RoutedEmailMessage } from "./email-types";
/**
 * Who an email comes from, for deciding whether it may take a Today row.
 * - person: a human writing to the User directly.
 * - list: a discussion list (List-Id, Gmail Forums) where a human may still ask the User something.
 * - automated: a company or system notice (codes, sign-in and security alerts, receipts,
 *   statements, renewals, newsletters). The User checks these in Inbox.
 */
export type EmailSenderKind = "person" | "list" | "automated";
/** Addresses only a system uses. */
const SYSTEM_LOCAL_PART = /^(?:no[-_.]?reply|do[-_.]?not[-_.]?reply|notifications?|notify|alerts?|announce|news(?:letter)?|mail[-_.]?magazine|magazine|marketing|promo(?:tions?)?|mailer(?:-daemon)?|bounces?|auto(?:mated)?|verify|verification|campaign|digest)(?:[-_.+][^@]*)?@|(?:^|[-_.])(?:no[-_.]?reply|do[-_.]?not[-_.]?reply|notifications?|mailer(?:-daemon)?|bounces?)(?:[-_.+][^@]*)?@/i;
/** Shared role addresses: usually notices, but a person can write from them (a venue's info@ asking for rates). */
const ROLE_LOCAL_PART = /(?:^(?:security|accounts?|info(?:rmation)?|support|service|system|updates?|billing|receipts?|orders?|confirm(?:ation)?|members?|customer(?:[-_.]?service)?|reminders?)|[-_](?:info|billing|receipts?|statements?|alerts?))(?:[-_.+][^@]*)?@/i;
type SenderFields = Pick<RoutedEmailMessage, "fromEmail" | "verificationMatched"> &
  Partial<Pick<RoutedEmailMessage, "normalizedFromEmail" | "listId" | "listUnsubscribe" | "bulkIndicators" | "gmailLabels">> & {
    triage?: Partial<Pick<RoutedEmailMessage["triage"], "flags" | "queue">>;
  };
const addressOf = (value: string | undefined) => /[^\s<>"]+@[^\s<>"]+/.exec(value ?? "")?.[0].toLowerCase() ?? "";
/** Sender fields from a stored email_messages row (snake_case), for server pipelines. */
export function senderFieldsFromRow(row: {
  sender: string; normalized_from_email?: string | null; list_id?: string | null; list_unsubscribe?: string | null;
  bulk_indicators?: string[] | null; gmail_labels?: string[] | null; verification_matched?: boolean | null; triage_flags?: string[] | null;
  triage_queue?: string | null;
}): SenderFields {
  type Triage = NonNullable<SenderFields["triage"]>;
  return {
    fromEmail: row.sender, normalizedFromEmail: row.normalized_from_email ?? undefined, listId: row.list_id ?? undefined,
    listUnsubscribe: row.list_unsubscribe ?? undefined, bulkIndicators: row.bulk_indicators ?? [], gmailLabels: row.gmail_labels ?? [],
    verificationMatched: Boolean(row.verification_matched),
    triage: { flags: (row.triage_flags ?? []) as Triage["flags"], queue: (row.triage_queue ?? undefined) as Triage["queue"] },
  };
}
/** True for a sender address that only a system uses (no-reply@, notifications@, newsletter@ …). */
export function automatedSenderAddress(address: string | undefined) {
  return SYSTEM_LOCAL_PART.test(addressOf(address));
}
/** True for a shared role address (info@, support@, billing@ …), which a person may still write from. */
export function roleSenderAddress(address: string | undefined) {
  return ROLE_LOCAL_PART.test(addressOf(address));
}
export function emailSenderKind(mail: SenderFields): EmailSenderKind { return mail.listId ? "list" : "person"; }
export function senderEarnsToday(mail: SenderFields & { triage: Pick<RoutedEmailMessage["triage"], "queue" | "priority" | "flags"> & { dueAt?: string | null } }) { return false; }
