export type MailProvider =
  "gmail" | "outlook" | "qq" | "163" | "126" | "yahoo" | "yahoo_japan" | "imap";
export type MailTransport = "gmail_api" | "graph" | "imap_smtp" | "legacy_smtp";
export type MailAccount = {
  enabled?: boolean;
  aiEnabled?: boolean;
  chatSearchEnabled?: boolean;
  learningSourceEnabled?: boolean;
  draftingOverrides?: Partial<import("./types").EmailDraftingPreferences> | null;
  automation_revision?: number;
  automation_since?: string | null;
  capabilities?: MailCapabilities;
  id: string;
  provider: MailProvider;
  transport: MailTransport;
  email: string;
  status: "connected" | "disconnected" | "reauth_required" | "setup_required";
  sync_actions: boolean;
  /** The name shown beside the address on mail sent from this account. */
  displayName?: string | null;
  /** Desktop notifications for new mail in this account's Inbox. */
  notifyNewMail?: boolean;
  import_since: string;
  last_sync_at: string | null;
  retry_at: string | null;
  last_error: string | null;
  /** A fixed category for why the last sync failed (see mail-account-health); never provider text. */
  last_error_reason?: string | null;
  generation: number;
};
export const MAIL_PROVIDERS: MailProvider[] = [
  "gmail",
  "outlook",
  "qq",
  "163",
  "126",
  "yahoo",
  "yahoo_japan",
  "imap",
];
export type MailProviderAvailability = {
  available: boolean;
  reason?: "disabled" | "configuration_required";
};
export const MAIL_PRESETS = {
  yahoo: {
    imapHost: "imap.mail.yahoo.com",
    smtpHost: "smtp.mail.yahoo.com",
    imapPort: 993,
    smtpPort: 465,
  },
  yahoo_japan: {
    imapHost: "imap.mail.yahoo.co.jp",
    smtpHost: "smtp.mail.yahoo.co.jp",
    imapPort: 993,
    smtpPort: 465,
  },
  qq: {
    imapHost: "imap.qq.com",
    smtpHost: "smtp.qq.com",
    imapPort: 993,
    smtpPort: 465,
  },
  "163": {
    imapHost: "imap.163.com",
    smtpHost: "smtp.163.com",
    imapPort: 993,
    smtpPort: 465,
  },
  "126": {
    imapHost: "imap.126.com",
    smtpHost: "smtp.126.com",
    imapPort: 993,
    smtpPort: 465,
  },
} as const;
export function isMailProvider(value: unknown): value is MailProvider {
  return (
    typeof value === "string" && MAIL_PROVIDERS.includes(value as MailProvider)
  );
}
export const MAIL_ACCOUNT_FIELDS =
  "id,provider,transport,email,status,sync_actions,import_since,last_sync_at,retry_at,last_error,last_error_reason,generation,enabled,aiEnabled:ai_enabled,chatSearchEnabled:chat_search_enabled,learningSourceEnabled:learning_source_enabled,draftingOverrides:drafting_overrides,automation_revision,automation_since,displayName:display_name,notifyNewMail:notify_new_mail";
// Existing send-attempt uniqueness predates multiple accounts. Namespace receipts
// while preserving the exact native ID reversibly for provider reconciliation.
export function accountSendReceipt(accountId: string, nativeId: string) {
  return `account:${accountId}:${encodeURIComponent(nativeId)}`;
}
export function nativeSendId(accountId: string, receipt: string) {
  const prefix = `account:${accountId}:`;
  if (!receipt.startsWith(prefix)) return null;
  try {
    return decodeURIComponent(receipt.slice(prefix.length));
  } catch {
    return null;
  }
}
export type MailCapabilities = {
  sync: boolean;
  send: boolean;
  attachments: boolean;
  labels: boolean;
  folders: boolean;
  mailboxActions: "available" | "server_dependent" | "unavailable";
  /**
   * Mail is read through one all-mail folder and its place (Inbox, Sent, Trash, Spam) comes from
   * system labels on each message (Gmail). Otherwise the folder a message was read from says it.
   */
  stateFromLabels: boolean;
  /**
   * Message ids belong to a folder and change when the message moves (IMAP UIDs). Imports are
   * keyed by content, and a message moved back is found by its Message-ID and import hash.
   */
  folderScopedIds: boolean;
  /** Read or unread changes to several messages reach the mailbox in one batch request. */
  batchReadMirror: boolean;
};
/** `readOnly` is an Outlook account connected with Mail.Read only: it syncs but never sends. */
export function mailCapabilities(transport: MailTransport, options: { readOnly?: boolean } = {}): MailCapabilities {
  return {
    sync: transport !== "legacy_smtp",
    send: !(transport === "graph" && options.readOnly === true),
    attachments: true,
    labels: transport === "gmail_api",
    folders: transport !== "legacy_smtp",
    mailboxActions:
      transport === "legacy_smtp"
        ? "unavailable"
        : transport === "imap_smtp"
          ? "server_dependent"
          : "available",
    stateFromLabels: transport === "gmail_api",
    folderScopedIds: transport === "imap_smtp",
    batchReadMirror: transport === "gmail_api" || transport === "graph",
  };
}
/** Changes made in Albarque reach this account's mailbox: the account is on, mirrors actions, and its transport has a mailbox to change. */
export function mirrorsMailboxActions(account: Pick<MailAccount, "enabled" | "sync_actions" | "transport">) {
  return account.enabled !== false && Boolean(account.sync_actions) && mailCapabilities(account.transport).mailboxActions !== "unavailable";
}
