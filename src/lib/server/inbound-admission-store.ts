import type { MailProvider } from "@/lib/email-accounts";
import type { EmailAttachmentSummary, EmailLabelSummary, EmailTriagePatch } from "@/lib/types";
import type { AttachmentRowIdentity } from "./email-attachment-identity";
import { persistEmailCalendarInvites } from "./email-calendar-invites";
import { findRouteByKey, getFirstConfiguredConnector } from "./email-connectors";
import { routeMutedConversationArrival, type MuteArrivalOutcome } from "./email-mute";
import { finishSearchImport } from "./email-search-import";
import type { EmailAttachmentRow, EmailConnectorRow, EmailMessageRow, EmailRouteRow } from "./email-service-types";
import { ensureDefaultEmailLabels, getEmailLabelIdsForSlugs, hydrateEmailLabelsForMessages, listEmailLabels } from "./email-triage-label-store";
import { isOwnSentCrossAccountCopy } from "./email-triage-message";
import { settleEmailTriage, writeEmailTriage, type EmailTriageActor, type EmailTriageCopy } from "./email-triage-settlement";
import type { EmailMessageTriageRow } from "./email-triage-types";
import { isSmtpSenderCheck } from "./smtp-sender-check-triage";
import { createSupabaseAdmin } from "./supabase-admin";

/** The mailbox a sync admits mail from, with the lease it holds on it. */
export type AdmissionMailbox = { id: string; userId: string; provider: MailProvider; generation: number; leaseId: string };
/** The forwarding route a message arrived on, and whether forwarding to it is verified. */
export type AdmissionRoute = Pick<EmailRouteRow, "user_id" | "verification_token" | "forwarding_verified">;
/** The row inbound admission stores a new message as, read back whole. */
export type StoredInboundMessage = EmailMessageRow & EmailMessageTriageRow;
/** A database failure, as the database reported it. */
export type StoreFailure = { code?: string; message: string };
export type StoredAttachmentRow = Pick<EmailAttachmentRow, "id" | "filename" | "content_id" | "content_sha256" | "provider_attachment_id" | "storage_path">;
export type NewAttachmentRow = {
  user_id: string;
  message_id: string;
  filename: string;
  content_type: string;
  size_bytes: number | null;
  disposition: string | null;
  content_id: string | null;
  provider_attachment_id: string | null;
  storage_bucket: "email-attachments";
  storage_path: string | null;
  content_sha256: string | null;
};
export type ParticipantRow = {
  user_id: string; message_id: string; role: "from" | "to" | "cc" | "bcc";
  email: string; email_normalized: string; display_name: string | null; domain: string | null;
};
export type MessageLabelRow = {
  user_id: string; message_id: string; label_id: string; source: string; confidence: number | null; reason: string;
};
type SenderCheckMessage = Parameters<typeof isSmtpSenderCheck>[1];
type OwnSentCopyMessage = Parameters<typeof isOwnSentCrossAccountCopy>[1];

/** Where attachment rows and their content live. */
export interface InboundAttachmentStore {
  listForMessage(userId: string, messageId: string): Promise<StoredAttachmentRow[]>;
  /** Filenames of the owner's attachments with these bytes, at most ten. */
  filenamesWithContent(userId: string, contentSha256: string): Promise<Array<{ filename?: string | null }>>;
  rename(userId: string, attachmentId: string, filename: string): Promise<void>;
  delete(userId: string, attachmentIds: string[]): Promise<void>;
  /** Writes new rows under the unique key their identity names; returns the failure, if any. */
  upsert(rows: NewAttachmentRow[], identity: AttachmentRowIdentity): Promise<StoreFailure | null>;
  download(url: string, signal: AbortSignal): Promise<Buffer | undefined>;
  /** Content storage for one admission; it connects on its first upload. */
  openContentStorage(signal: AbortSignal): { upload(path: string, bytes: Buffer, contentType: string): Promise<StoreFailure | null> };
}

/**
 * The seam between inbound admission and everything it reads or writes. The Supabase adapter
 * below is the production store; tests substitute an in-memory one.
 */
export interface InboundAdmissionStore {
  attachments: InboundAttachmentStore;
  findRoute(routeKey: string): Promise<AdmissionRoute | null>;
  /** Whether the sync still holds this mailbox's lease at this generation. */
  holdsMailboxLease(mailbox: AdmissionMailbox, ownerId: string): Promise<boolean>;
  findStoredMessage(userId: string, importKey: string): Promise<{ id: string; account_id?: string | null; direction?: string | null } | null>;
  /** Claims an unattributed stored message for this mailbox; false when the write failed. */
  attachToMailbox(userId: string, messageId: string, mailboxId: string): Promise<boolean>;
  /** Copies real transport headers onto Albarque's own sent snapshot of this message. */
  fillSentSnapshotHeaders(userId: string, messageId: string, headers: Record<string, unknown>): Promise<void>;
  markForwardingVerified(userId: string): Promise<void>;
  firstConfiguredConnector(userId: string): Promise<Pick<EmailConnectorRow, "provider"> | null>;
  /** The account made from a legacy connector: this one, or any one when connectorId is null. */
  findLegacyAccount(userId: string, provider: string | null, connectorId: string | null): Promise<{ account: { id: string; enabled?: boolean | null } | null; failed: boolean }>;
  isSenderCheck(userId: string, message: SenderCheckMessage): Promise<boolean>;
  isOwnSentCrossAccountCopy(userId: string, message: OwnSentCopyMessage): Promise<boolean>;
  insertMessage(row: Record<string, unknown>): Promise<{ message: StoredInboundMessage; failure?: undefined } | { message?: undefined; failure: StoreFailure }>;
  /** The row another writer stored under the same import key while this one was inserting. */
  findRacedMessage(userId: string, importKey: string): Promise<{ id: string; account_id?: string | null; direction?: string | null } | null>;
  hasGmailMessage(userId: string, gmailMessageId: string): Promise<boolean>;
  /** This mailbox's stored copy of a Gmail message, whatever import key it was stored under. */
  findMailboxGmailMessage(userId: string, mailboxId: string, gmailMessageId: string): Promise<{ id: string; direction?: string | null } | null>;
  upsertParticipants(rows: ParticipantRow[]): Promise<StoreFailure | null>;
  recordCalendarInvites(input: { userId: string; messageId: string; accountId: string | null | undefined; attachments: EmailAttachmentSummary[]; bytesById: Map<string, Buffer> | undefined }): Promise<void>;
  finishSearchImport(userId: string, messageId: string): Promise<void>;
  activeLabels(userId: string): Promise<EmailLabelSummary[]>;
  labelAssignments(userId: string, messageId: string): Promise<EmailLabelSummary[]>;
  /** Adds automatic category labels, keeping any already assigned. */
  addCategoryLabels(rows: MessageLabelRow[]): Promise<StoreFailure | null>;
  ensureDefaultLabels(userId: string): Promise<void>;
  labelIdsForSlugs(userId: string, slugs: string[]): Promise<string[]>;
  addClassifierLabels(rows: MessageLabelRow[]): Promise<void>;
  writeTriage(userId: string, messageId: string, patch: EmailTriagePatch, actor: EmailTriageActor, copy: EmailTriageCopy): Promise<void>;
  routeMutedArrival(userId: string, message: StoredInboundMessage): Promise<MuteArrivalOutcome>;
  settleTriage(userId: string, messageId: string): Promise<Awaited<ReturnType<typeof settleEmailTriage>>>;
}

const ATTACHMENT_CONFLICT_KEYS: Record<AttachmentRowIdentity, string> = {
  content: "user_id,message_id,content_sha256",
  provider: "user_id,message_id,provider_attachment_id",
  name: "user_id,message_id,filename,content_id",
};

/** The production store: Supabase (or the embedded database) and Supabase Storage. */
export function openSupabaseInboundAdmissionStore(): InboundAdmissionStore {
  const db = createSupabaseAdmin();
  const attachments: InboundAttachmentStore = {
    async listForMessage(userId, messageId) {
      const { data } = await db
        .from("email_attachments")
        .select("id, filename, content_id, content_sha256, provider_attachment_id, storage_path")
        .eq("user_id", userId)
        .eq("message_id", messageId);
      return (data ?? []) as StoredAttachmentRow[];
    },
    async filenamesWithContent(userId, contentSha256) {
      const { data } = await db
        .from("email_attachments")
        .select("filename,content_sha256")
        .eq("user_id", userId)
        .eq("content_sha256", contentSha256)
        .limit(10);
      return (data ?? []) as Array<{ filename?: string | null }>;
    },
    async rename(userId, attachmentId, filename) {
      await db.from("email_attachments").update({ filename }).eq("user_id", userId).eq("id", attachmentId);
    },
    async delete(userId, attachmentIds) {
      await db.from("email_attachments").delete().eq("user_id", userId).in("id", attachmentIds);
    },
    async upsert(rows, identity) {
      // Never update on conflict: a row written meanwhile (for example by a concurrent sync that
      // stored the content) must not be replaced by this one.
      const { error } = await db.from("email_attachments").upsert(rows, { onConflict: ATTACHMENT_CONFLICT_KEYS[identity], ignoreDuplicates: true });
      return error;
    },
    async download(url, signal) {
      const response = await fetch(url, { signal });
      if (!response.ok) return undefined;
      return Buffer.from(await response.arrayBuffer());
    },
    openContentStorage(signal) {
      let storage: ReturnType<typeof createSupabaseAdmin>["storage"] | undefined;
      return {
        async upload(path, bytes, contentType) {
          const { error } = await (storage ??= createSupabaseAdmin({ signal }).storage)
            .from("email-attachments")
            .upload(path, bytes, { contentType, upsert: true });
          return error;
        },
      };
    },
  };
  return {
    attachments,
    findRoute: (routeKey) => findRouteByKey(routeKey),
    async holdsMailboxLease(mailbox, ownerId) {
      const { data, error } = await db.from("email_accounts").select("id").eq("id", mailbox.id).eq("user_id", ownerId)
        .eq("status", "connected").eq("enabled", true).eq("generation", mailbox.generation).eq("lease_id", mailbox.leaseId)
        .gt("lease_until", new Date().toISOString()).maybeSingle();
      return !error && Boolean(data);
    },
    async findStoredMessage(userId, importKey) {
      const { data } = await db
        .from("email_messages")
        .select("id,account_id,direction,classifier_source,triage_decision_evidence,triage_reason")
        .eq("user_id", userId)
        .eq("resend_email_id", importKey)
        .maybeSingle();
      return data;
    },
    async attachToMailbox(userId, messageId, mailboxId) {
      const { error } = await db.from("email_messages").update({ account_id: mailboxId }).eq("user_id", userId).eq("id", messageId).is("account_id", null);
      return !error;
    },
    async fillSentSnapshotHeaders(userId, messageId, headers) {
      await db.from("email_messages").update(headers).eq("user_id", userId).eq("id", messageId).like("message_id", "<albarque-review-%");
    },
    async markForwardingVerified(userId) {
      await db
        .from("email_routes")
        .update({
          forwarding_verified: true,
          verified_at: new Date().toISOString(),
          updated_at: new Date().toISOString()
        })
        .eq("user_id", userId);
    },
    firstConfiguredConnector: (userId) => getFirstConfiguredConnector(userId),
    async findLegacyAccount(userId, provider, connectorId) {
      const accounts = db.from("email_accounts")
        .select("id,enabled")
        .eq("user_id", userId)
        .eq("provider", provider);
      const { data, error } = await (connectorId !== null
        ? accounts.eq("legacy_connector_id", connectorId)
        : accounts.not("legacy_connector_id", "is", null)).maybeSingle();
      return { account: data, failed: Boolean(error) };
    },
    isSenderCheck: (userId, message) => isSmtpSenderCheck(userId, message, db),
    isOwnSentCrossAccountCopy: (userId, message) => isOwnSentCrossAccountCopy(userId, message, db),
    async insertMessage(row) {
      const { data, error } = await db.from("email_messages").insert(row).select("*").single();
      return error ? { failure: error } : { message: data as StoredInboundMessage };
    },
    async findRacedMessage(userId, importKey) {
      const { data } = await db
        .from("email_messages")
        .select("id,account_id,direction,classifier_source,triage_decision_evidence")
        .eq("user_id", userId)
        .eq("resend_email_id", importKey)
        .maybeSingle();
      return data;
    },
    async hasGmailMessage(userId, gmailMessageId) {
      const { data, error } = await db.from("email_messages")
        .select("id")
        .eq("user_id", userId)
        .eq("gmail_message_id", gmailMessageId)
        .maybeSingle();
      return !error && Boolean(data);
    },
    async findMailboxGmailMessage(userId, mailboxId, gmailMessageId) {
      // email_messages_gmail_message_idx is unique on (user_id, gmail_message_id), so this finds
      // the one row that blocks the insert, and only when it is this mailbox's.
      const { data, error } = await db.from("email_messages")
        .select("id,direction")
        .eq("user_id", userId)
        .eq("account_id", mailboxId)
        .eq("gmail_message_id", gmailMessageId)
        .maybeSingle();
      return error ? null : data;
    },
    async upsertParticipants(rows) {
      const { error } = await db.from("email_message_participants").upsert(rows, { onConflict: "user_id,message_id,role,email_normalized" });
      return error;
    },
    async recordCalendarInvites(input) {
      await persistEmailCalendarInvites({ db, ...input });
    },
    finishSearchImport: (userId, messageId) => finishSearchImport(userId, messageId, db),
    activeLabels: (userId) => listEmailLabels(userId, { status: "active" }, db),
    async labelAssignments(userId, messageId) {
      return (await hydrateEmailLabelsForMessages(userId, [messageId], db)).get(messageId) ?? [];
    },
    async addCategoryLabels(rows) {
      const { error } = await db.from("email_message_labels").upsert(rows, { onConflict: "message_id,label_id", ignoreDuplicates: true });
      return error;
    },
    ensureDefaultLabels: (userId) => ensureDefaultEmailLabels(userId, db),
    labelIdsForSlugs: (userId, slugs) => getEmailLabelIdsForSlugs(userId, slugs, db),
    async addClassifierLabels(rows) {
      await db.from("email_message_labels").insert(rows);
    },
    async writeTriage(userId, messageId, patch, actor, copy) {
      await writeEmailTriage(userId, messageId, patch, actor, db, copy);
    },
    routeMutedArrival: (userId, message) => routeMutedConversationArrival(userId, message, db),
    settleTriage: (userId, messageId) => settleEmailTriage({ userId, messageId, db }),
  };
}
