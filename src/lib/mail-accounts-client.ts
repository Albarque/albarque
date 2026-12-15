import { jsonRequest, requestOutcome, type Outcome } from "./api/outcome";
import type { MailAccount, MailProvider, MailProviderAvailability } from "./email-accounts";
import type { MailSenderGroup } from "./email-senders";
import type { RecentTriageDays, RecentTriageStatus } from "./manual-email-recent-triage";
/**
 * The client's side of the mail account routes (`/api/email/accounts/...`): list and change the
 * connected mailboxes, connect one, finish an Outlook address check, sync, read the sender groups and
 * recover Gmail sender names. Failures come back as values (`Outcome`) because callers show different
 * messages for different `code`s. Surfaces reach it through `MailAccountsTransport`.
 */

export type MailAccountsPayload = {
  providers?: Partial<Record<MailProvider, MailProviderAvailability>>;
  accounts?: MailAccount[];
  primaryAccountId?: string | null;
  enabled?: boolean;
  additionalProviders?: boolean;
  independentSmtp?: boolean;
};
/** A whole-mailbox search: the matching messages as Inbox rows, and how many were new. */
export type MailboxSearchPayload = { messages?: import("./email-types").InboxMessageListItem[]; imported?: number };
/** What may be changed on one account in one request. */
export type MailAccountPatch = Partial<{ enabled: boolean; aiEnabled: boolean; chatSearchEnabled: boolean; syncActions: boolean; notifyNewMail: boolean; displayName: string | null; importSince: string; recentTriageDays: RecentTriageDays }> & Record<string, unknown>;
export type GmailSenderRecoveryBatch = { nextCursor?: string | null; cutoff?: string; scanned: number; updated: number; unavailable: number; done?: boolean };
export type SmtpProfileSummary = {
  id: string; name: string; hostname: string; port: number; verified_at: string | null; enabled: boolean; revision: string;
};
export type SmtpIdentitySummary = {
  id: string; email: string; display_name: string; profile_id: string; account_id: string | null;
  reply_to: string | null; signature: string | null; preferred: boolean; enabled: boolean;
  ownership_verified_at: string | null; accepted_revision: string | null;
};
export type OutgoingMailSettings = { profiles: SmtpProfileSummary[]; identities: SmtpIdentitySummary[] };
export type MailAccountsTransport = {
  outgoing: {
    read(signal?: AbortSignal): Promise<Outcome<OutgoingMailSettings>>;
    change(request: Record<string, unknown>): Promise<Outcome<{ id?: string }>>;
  };
  list(signal?: AbortSignal): Promise<Outcome<MailAccountsPayload>>;
  setPrimary(accountId: string): Promise<Outcome<{ primaryAccountId: string | null }>>;
  /** Connect (or reconnect, with `accountId`) a mailbox with its password and server settings. */
  connect(request: Record<string, unknown>): Promise<Outcome<Record<string, unknown>>>;
  update(accountId: string, patch: MailAccountPatch): Promise<Outcome<Record<string, unknown>>>;
  /** Disconnect an account; `purge` also deletes the mail and drafts imported from it. */
  disconnect(accountId: string, options?: { purge?: boolean }): Promise<Outcome<Record<string, unknown>>>;
  /** Run one sync batch for an account. */
  sync(accountId: string, signal?: AbortSignal): Promise<Outcome<Record<string, unknown>>>;
  /**
   * Search all of one mailbox, beyond the import window: up to 25 matches, imported without
   * automatic sorting. A 429 failure (code MAIL_SEARCH_RATE_LIMITED) means "try again in a moment".
   */
  search(accountId: string, query: string, signal?: AbortSignal): Promise<Outcome<MailboxSearchPayload>>;
  /** Outlook: the address check that is waiting, if any. */
  oauthAddress: {
    status(signal?: AbortSignal): Promise<Outcome<{ pending?: boolean }>>;
    submit(email: string): Promise<Outcome<Record<string, unknown>>>;
    cancel(): Promise<Outcome<Record<string, unknown>>>;
  };
  /** Sorting of mail received shortly before Automatic AI was turned on. */
  recentTriage: {
    status(accountId: string, signal?: AbortSignal): Promise<Outcome<{ recentTriage: RecentTriageStatus | null }>>;
    cancel(accountId: string): Promise<Outcome<{ recentTriage: RecentTriageStatus | null }>>;
  };
  /** The sender groups for the From picker. */
  senders(signal?: AbortSignal): Promise<Outcome<{ groups?: MailSenderGroup[] }>>;
  /** One batch of Gmail sender-name recovery. A 429 failure carries `retryAfterMs` in its body. */
  recoverGmailSenders(request: { cursor?: string; cutoff?: string }, signal?: AbortSignal): Promise<Outcome<GmailSenderRecoveryBatch>>;
};
const lower = (method: string, body?: unknown): RequestInit => ({ method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const account = (id: string) => "/api/email/accounts/" + encodeURIComponent(id);
/** The production adapter. */
export function createHttpMailAccounts(): MailAccountsTransport {
  return {
    outgoing: {
      read: signal => requestOutcome("/api/email/outgoing", { signal, cache: "no-store" }),
      change: request => requestOutcome("/api/email/outgoing", jsonRequest("POST", request)),
    },
    list: signal => requestOutcome("/api/email/accounts", { signal }),
    setPrimary: accountId => requestOutcome("/api/email/accounts/primary", lower("PATCH", { accountId })),
    connect: request => requestOutcome("/api/email/accounts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(request) }),
    update: (accountId, patch) => requestOutcome(account(accountId), lower("PATCH", patch)),
    disconnect: (accountId, options) => requestOutcome(account(accountId) + (options?.purge ? "?purge=true" : ""), lower("DELETE")),
    sync: (accountId, signal) => requestOutcome(account(accountId) + "/sync", signal ? { method: "POST", signal } : { method: "POST" }),
    search: (accountId, query, signal) => requestOutcome(account(accountId) + "/search", jsonRequest("POST", { query }, signal ? { signal } : undefined)),
    oauthAddress: {
      status: signal => requestOutcome("/api/email/accounts/oauth/address", { signal }),
      submit: email => requestOutcome("/api/email/accounts/oauth/address", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email }) }),
      cancel: () => requestOutcome("/api/email/accounts/oauth/address", { method: "DELETE" }),
    },
    recentTriage: {
      status: (accountId, signal) => requestOutcome(account(accountId) + "/recent-triage", { signal, cache: "no-store" }),
      cancel: accountId => requestOutcome(account(accountId) + "/recent-triage", lower("DELETE")),
    },
    senders: signal => requestOutcome("/api/email/accounts/senders", { signal, cache: "no-store" }),
    recoverGmailSenders: (request, signal) => requestOutcome("/api/email/gmail-sender-recovery", jsonRequest("POST", request, { signal })),
  };
}
