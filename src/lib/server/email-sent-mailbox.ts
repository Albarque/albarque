import { nativeSendId } from "@/lib/email-accounts";
import type { EmailAttachmentSummary, EmailProvider, PendingEmailDraft } from "@/lib/types";
import { createSupabaseAdmin } from "./supabase-admin";
/**
 * Sent mail that the user sent from another mail app (Gmail, Outlook, ...) and
 * that mailbox sync imported as `direction = 'outgoing'`. The Sent view merges
 * these read-only rows with Albarque's own sent drafts, so every send that
 * Albarque already lists must be excluded here to avoid duplicates.
 */
export const MAILBOX_SENT_ID_PREFIX = "mailbox-sent:";
export const MAILBOX_SENT_LIMIT = 200;
const BODY_LIMIT = 20_000;
/** Fallback lineage when a provider copy carries no shared identifier. */
const FUZZY_WINDOW_MS = 15 * 60 * 1000;
export type SentDraftLineage = {
  id: string;
  account_id?: string | null;
  sent_message_id?: string | null;
  subject?: string | null;
  to_email?: string | null;
  to_emails?: string[] | null;
  updated_at?: string | null;
  sentAt?: string;
};
export type OutgoingMessageRow = {
  id: string;
  account_id?: string | null;
  provider?: string | null;
  sender?: string | null;
  recipients?: string[] | null;
  cc?: string[] | null;
  bcc?: string[] | null;
  subject?: string | null;
  text_body?: string | null;
  received_at: string;
  message_id?: string | null;
  gmail_message_id?: string | null;
  resend_email_id?: string | null;
  attachment_summaries?: unknown;
  triage_disposition?: string | null;
  triage_queue?: string | null;
};
const bare = (value: string) => value.trim().replace(/^<|>$/g, "").toLowerCase();
const normalizeSubject = (value?: string | null) => (value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
const recipientKey = (values: Array<string | null | undefined>) =>
  [...new Set(values.filter((value): value is string => Boolean(value)).map(value => value.trim().toLowerCase()))].sort().join(",");
/** Identifiers under which a sent draft's provider copy can appear in `email_messages`. */
export function sentDraftLineageKeys(drafts: SentDraftLineage[]) {
  const resendKeys = new Set<string>();
  const headerIds = new Set<string>();
  const accountNativeIds: Array<{ accountId: string; nativeId: string }> = [];
  for (const draft of drafts) {
    resendKeys.add(`albarque-sent:${draft.id}`);
    headerIds.add(bare(`albarque-review-${draft.id}`));
    const sent = draft.sent_message_id?.trim();
    if (!sent) continue;
    resendKeys.add(`gmail:${sent}`);
    headerIds.add(bare(sent));
    if (!draft.account_id) continue;
    resendKeys.add(`account-sent:${draft.account_id}:${sent}`);
    const nativeId = nativeSendId(draft.account_id, sent);
    if (nativeId) {
      headerIds.add(bare(nativeId));
      accountNativeIds.push({ accountId: draft.account_id, nativeId });
    }
  }
  return { resendKeys, headerIds, accountNativeIds };
}
function isAlbarqueSend(row: OutgoingMessageRow, drafts: SentDraftLineage[], keys: ReturnType<typeof sentDraftLineageKeys>, linkedMessageIds: Set<string>) {
  if (linkedMessageIds.has(row.id)) return true;
  if (row.resend_email_id && keys.resendKeys.has(row.resend_email_id)) return true;
  if (row.message_id && keys.headerIds.has(bare(row.message_id))) return true;
  if (row.gmail_message_id && keys.headerIds.has(bare(row.gmail_message_id))) return true;
  // Some transports (for example Microsoft Graph) return no durable identifier.
  // Treat a same-account copy with the same subject and recipients sent within
  // a few minutes of an Albarque send as that send.
  const sentAt = Date.parse(row.received_at);
  const subject = normalizeSubject(row.subject);
  const recipients = recipientKey(row.recipients ?? []);
  return drafts.some(draft => {
    if (draft.account_id && row.account_id && draft.account_id !== row.account_id) return false;
    const draftTime = Date.parse(draft.sentAt ?? draft.updated_at ?? "");
    if (!Number.isFinite(sentAt) || !Number.isFinite(draftTime) || Math.abs(sentAt - draftTime) > FUZZY_WINDOW_MS) return false;
    return normalizeSubject(draft.subject) === subject
      && recipientKey(draft.to_emails?.length ? draft.to_emails : [draft.to_email]) === recipients;
  });
}
function attachmentSummaries(value: unknown, messageId: string): EmailAttachmentSummary[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item, index) => {
    if (!item || typeof item !== "object") return [];
    const record = item as Record<string, unknown>;
    if (typeof record.filename !== "string") return [];
    return [{
      id: typeof record.id === "string" ? record.id : `${messageId}:${index}`,
      filename: record.filename,
      contentType: typeof record.contentType === "string" ? record.contentType : "application/octet-stream",
      ...(typeof record.size === "number" ? { size: record.size } : {}),
    }];
  });
}
/** Map visible provider-synced sent mail to read-only Sent mailbox rows. */
export function mailboxSentItems(rows: OutgoingMessageRow[], drafts: SentDraftLineage[], linkedMessageIds = new Set<string>()): PendingEmailDraft[] {
  const keys = sentDraftLineageKeys(drafts);
  return rows
    .filter(row => row.triage_disposition !== "system_hidden" && row.triage_queue !== "trash")
    .filter(row => !isAlbarqueSend(row, drafts, keys, linkedMessageIds))
    .map(row => {
      const toEmails = (row.recipients ?? []).filter(Boolean);
      const body = row.text_body ?? "";
      return {
        id: `${MAILBOX_SENT_ID_PREFIX}${row.id}`,
        origin: "mailbox" as const,
        accountId: row.account_id ?? undefined,
        provider: (row.provider ?? "imap") as EmailProvider,
        draftKind: "new" as const,
        fromEmail: row.sender ?? "",
        toEmail: toEmails[0] ?? "",
        toEmails,
        ccEmails: row.cc ?? [],
        bccEmails: row.bcc ?? [],
        subject: row.subject ?? "",
        summary: "",
        suggestedReply: body.length > BODY_LIMIT ? `${body.slice(0, BODY_LIMIT)}\n…` : body,
        actionItems: [],
        state: "sent" as const,
        attachments: attachmentSummaries(row.attachment_summaries, row.id),
        receivedAt: row.received_at,
        sentAt: row.received_at,
        updatedAt: row.received_at,
      };
    });
}
/** Load the user's most recent provider-synced sent mail not sent through Albarque. */
export async function listMailboxSentMessages(userId: string, drafts: SentDraftLineage[], db = createSupabaseAdmin()): Promise<PendingEmailDraft[]> {
  const { data, error } = await db.from("email_messages")
    .select("id,account_id,provider,sender,recipients,cc,bcc,subject,text_body,received_at,message_id,gmail_message_id,resend_email_id,attachment_summaries,triage_disposition,triage_queue")
    .eq("user_id", userId).eq("direction", "outgoing")
    .order("received_at", { ascending: false }).limit(MAILBOX_SENT_LIMIT);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as OutgoingMessageRow[];
  if (!rows.length) return [];
  const linked = new Set<string>();
  const { accountNativeIds } = sentDraftLineageKeys(drafts);
  const nativeIds = [...new Set(accountNativeIds.map(item => item.nativeId))];
  if (nativeIds.length) {
    const accounts = new Set(accountNativeIds.map(item => `${item.accountId}\u0000${item.nativeId}`));
    for (let start = 0; start < nativeIds.length; start += 100) {
      const links = await db.from("email_provider_messages").select("account_id,provider_id,message_id")
        .eq("user_id", userId).in("provider_id", nativeIds.slice(start, start + 100));
      if (links.error) throw new Error(links.error.message);
      for (const link of (links.data ?? []) as Array<{ account_id: string; provider_id: string; message_id: string }>) {
        if (accounts.has(`${link.account_id}\u0000${link.provider_id}`)) linked.add(link.message_id);
      }
    }
  }
  return mailboxSentItems(rows, drafts, linked);
}
