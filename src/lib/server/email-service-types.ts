import type { EmailDraftState, EmailProvider, EmailTriagePriority, EmailTriageSource } from "@/lib/types";
import type { EmailMessageTriageRow } from "./email-triage-types";
import type { CalendarMirrorOutcome } from "./workspace-settlement";
import { extractEmailAddress } from "./email-routing";
export type EmailRouteRow = {
  user_id: string;
  route_key: string;
  agent_email: string;
  forwarding_verified: boolean;
  verification_token: string;
};
export type EmailConnectorRow = {
  account_id?: string;
  user_id: string;
  provider: EmailProvider;
  from_email: string;
  smtp_host: string;
  smtp_port: number;
  smtp_secure: boolean;
  encrypted_smtp_username: string | null;
  encrypted_smtp_password: string | null;
  auth_method?: "smtp" | "oauth";
  encrypted_oauth_refresh_token?: string | null;
  encrypted_oauth_access_token?: string | null;
  oauth_access_token_expires_at?: string | null;
  oauth_granted_email?: string | null;
  oauth_scopes?: string | null;
  gmail_history_id?: string | null;
  gmail_last_sync_at?: string | null;
  gmail_sync_actions_back?: boolean;
  status: "not_configured" | "configured" | "verification_failed" | "complaint_received";
  last_error: string | null;
  updated_at: string;
};
export type EmailMessageRow = EmailMessageTriageRow & {
  outgoing_draft_id?: string | null;
  resend_email_id?: string | null;
  account_id?: string | null;
  id: string;
  user_id: string;
  route_key?: string;
  provider?: EmailProvider | null;
  sender: string;
  recipients: string[];
  cc?: string[] | null;
  bcc?: string[] | null;
  subject: string;
  gmail_labels?: string[];
  gmail_thread_id?: string | null;
  gmail_message_id?: string | null;
  direction?: "incoming" | "outgoing";
  text_body?: string | null;
  html_body?: string | null;
  message_id: string;
  references_header: string[];
  original_recipient_hints?: string[] | null;
  in_reply_to?: string | null;
  attachment_summaries: unknown;
  verification_matched?: boolean;
  triage_priority?: EmailTriagePriority | null;
  triage_source?: EmailTriageSource | null;
  triage_summary?: string | null;
  triage_suggested_action?: string | null;
  triage_updated_at?: string | null;
  card_preview?: string | null;
  card_content_flags?: string[] | null;
  received_at: string;
  opened_at?: string | null;
  user_flagged_at?: string | null;
  user_pinned_at?: string | null;
  user_snoozed_until?: string | null;
  user_woken_at?: string | null;
  user_muted_at?: string | null;
  work_queue_status?: string | null;
  work_queue_added_at?: string | null;
  work_queue_added_by?: string | null;
  work_queue_done_at?: string | null;
};
export type EmailAttachmentRow = {
  id: string;
  user_id: string;
  message_id: string;
  filename: string;
  content_type: string;
  size_bytes?: number | null;
  disposition?: string | null;
  content_id?: string | null;
  storage_bucket: string;
  storage_path?: string | null;
  provider_attachment_id?: string | null;
  content_sha256?: string | null;
};
export type EmailDraftAttachmentRow = {
  id: string;
  draft_id: string;
  filename: string;
  content_type: string;
  size_bytes?: number | null;
  content_id?: string | null;
  storage_bucket: string;
  storage_path: string;
};
export type EmailDraftRow = {
  smtp_identity_id?: string | null;
  user_id?: string;
  account_id?: string | null;
  reply_language?: string | null;
  id: string;
  message_id?: string | null;
  provider: EmailProvider;
  draft_kind?: "reply" | "forward" | "new" | null;
  to_email: string;
  to_emails?: string[] | null;
  cc_emails?: string[] | null;
  bcc_emails?: string[] | null;
  reply_mode?: "reply_all" | "sender_only" | "custom" | null;
  from_email: string;
  subject: string;
  summary: string;
  suggested_reply: string;
  forward_html_body?: string | null;
  compose_signature?: unknown;
  high_priority?: boolean;
  action_items: string[];
  state: EmailDraftState;
  last_error: string | null;
  sent_message_id?: string | null;
  send_method?: "resend" | "smtp" | null;
  created_at?: string | null;
  updated_at: string;
  email_messages: EmailMessageRow | null;
};
export type EmailDraftStateRow = Pick<EmailDraftRow, "id" | "state">;
export type EmailSendMethod = "resend" | "smtp";
export type EmailSendAfter = "waiting" | "done";
type EmailSendTiming = {
  claimMs: number;
  preparationMs: number;
  providerMs: number;
  finalizationMs: number;
  totalMs: number;
};
export type EmailSendResult = {
  timing: EmailSendTiming;
  sentAt?: string;
  /** For a calendar reply: the mirror outcome of each Albarque event that follows it. */
  calendarSync?: CalendarMirrorOutcome[];
};
export type EmailSendClaimRow = {
  high_priority?: boolean;
  attempt_id: string;
  draft_id: string;
  draft_kind?: "reply" | "forward" | "new" | "calendar_reply" | null;
  user_id: string;
  message_id: string | null;
  provider: EmailProvider;
  to_email: string;
  to_emails?: string[] | null;
  cc_emails: string[] | null;
  bcc_emails: string[] | null;
  reply_mode: "reply_all" | "sender_only" | "custom" | null;
  from_email: string;
  subject: string;
  suggested_reply: string;
  original_message_id: string | null;
  original_references_header: string[] | null;
  after_send: EmailSendAfter;
};
export type EmailSendAttemptRow = {
  completed_at?: string | null;
  id: string;
  user_id: string;
  draft_id: string;
  message_id: string;
  provider: EmailProvider;
  send_method: EmailSendMethod | null;
  status: "claimed" | "sending" | "succeeded" | "failed" | "unknown";
  after_send: EmailSendAfter;
  provider_message_id: string | null;
};
export type WelcomeEmailDeliveryResult = {
  mode: "draft" | "send";
  status: "skipped" | "sent" | "already_sent" | "failed" | "delivery_unknown";
  sentMessageId?: string;
  error?: string;
};
export class EmailServiceNotFoundError extends Error {
  constructor(message = "Not found.") {
    super(message);
    this.name = "EmailServiceNotFoundError";
  }
}
export class EmailServiceConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmailServiceConflictError";
  }
}
export class GmailMirrorFailedError extends Error {
  constructor(message = "Gmail could not apply this action. Albarque was left unchanged.") {
    super(message);
    this.name = "GmailMirrorFailedError";
  }
}
export class EmailServiceDeliveryError extends Error {
  readonly retryable: boolean;

  constructor(message: string, retryable = true) {
    super(message);
    this.name = "EmailServiceDeliveryError";
    this.retryable = retryable;
  }
}
export function normalizeAddress(value?: string | null) {
  const email = value?.trim().toLowerCase();
  return email || undefined;
}
/** Lower-cased bare addresses, without duplicates or empty entries. */
export function normalizeEmailList(values: string[]) {
  const seen = new Set<string>();
  return values.flatMap((value) => {
    const email = normalizeAddress(extractEmailAddress(value) || value);
    if (!email || seen.has(email)) return [];
    seen.add(email);
    return email;
  });
}
export function normalizeEmailContentId(value: string | undefined): string | undefined {
  const normalized = value?.trim().replace(/^<|>$/g, "").toLowerCase();
  return normalized || undefined;
}
export function displayNameFromAddress(value: string) {
  const cleaned = value.replace(/<[^>]+>/g, "").replaceAll("\"", "").trim();
  return cleaned && !cleaned.includes("@") ? cleaned : null;
}
