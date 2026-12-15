import { randomUUID } from "node:crypto";
import { createSupabaseAdmin } from "./supabase-admin";
import { decryptSecret, encryptSecret } from "./secret-crypto";
import { credentialsReadOnly, mailAccountReadOnly } from "./mail-account-access";
import { mailCapabilities, MAIL_PROVIDERS, type MailProviderAvailability, MAIL_ACCOUNT_FIELDS, isMailProvider, type MailAccount, type MailProvider } from "@/lib/email-accounts";
import type { RecentTriageDays } from "@/lib/manual-email-recent-triage";
import type { MailSyncFailureReason } from "@/lib/mail-account-health";
import { requestRecentMailTriageAfterConnect } from "./email-recent-triage";
import { recordProductEvent } from "./product-activity";
import { mailOAuthClient, mailOAuthClientFields } from "./mail-oauth-client";
export type MailAccountConnectPreferences = { enabled?: boolean; aiEnabled?: boolean; importDays?: 7 | 14 | 30; recentTriageDays?: RecentTriageDays };
export type MailCredentials = {
  username?: string;
  password?: string;
  imapHost?: string;
  imapPort?: number;
  smtpHost?: string;
  smtpPort?: number;
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: number;
  scopes?: string;
  subject?: string;
  /** Outlook connected with Mail.Read only, as chosen at sign-in. */
  readOnly?: boolean;
};
export type StoredMailAccount = MailAccount & {
  user_id: string;
  encrypted_credentials: string | null;
  lease_id: string | null;
  lease_until: string | null;
  legacy_connector_id: string | null;
  failure_count?: number;
  display_name?: string | null;
  notify_new_mail?: boolean | null;
};
export class MailAccountError extends Error {
  constructor(
    message: string,
    readonly status = 400,
    readonly retryAfterMs = 120000,
    readonly code?: string,
    /** The provider's own HTTP status, when the error came from a provider response. */
    readonly providerStatus?: number,
  ) {
    super(message);
  }
}
export function mailAccountError(error: unknown) {
  return error instanceof MailAccountError
    ? {
        status: error.status,
        body: {
          error: error.message,
          ...(error.code ? { code: error.code } : {}),
          ...(error.status === 503 &&
          /setup|enabled|OAuth application/i.test(error.message)
            ? { setupRequired: true }
            : {}),
        },
      }
    : undefined;
}
export function mailProviderAvailability(): Record<MailProvider, MailProviderAvailability> {
  return Object.fromEntries(MAIL_PROVIDERS.map(provider => {
    const enabled = process.env.ALBARQUE_MULTI_ACCOUNT_EMAIL === "true" && (provider === "gmail" || process.env.ALBARQUE_ADDITIONAL_EMAIL_PROVIDERS === "true");
    const configured = provider === "gmail" || provider === "outlook" ? Boolean(mailOAuthClient(provider)) : true;
    return [provider, !enabled ? { available: false, reason: "disabled" } : !configured ? { available: false, reason: "configuration_required" } : { available: true }];
  })) as Record<MailProvider, MailProviderAvailability>;
}
export function requireMailAccounts(provider?: MailProvider) {
  if (process.env.ALBARQUE_MULTI_ACCOUNT_EMAIL !== "true")
    throw new MailAccountError(
      "Multi-account email setup is not enabled.",
      503,
    );
  if (
    provider &&
    provider !== "gmail" &&
    process.env.ALBARQUE_ADDITIONAL_EMAIL_PROVIDERS !== "true"
  )
    throw new MailAccountError(
      "Additional email providers are not enabled.",
      503,
    );
}
export async function listMailAccounts(userId: string): Promise<MailAccount[]> {
  const { data, error } = await createSupabaseAdmin()
    .from("email_accounts")
    .select(`${MAIL_ACCOUNT_FIELDS},encrypted_credentials`)
    .eq("user_id", userId)
    .order("created_at");
  if (error) throw new Error("Unable to list email accounts.");
  // The stored credentials are read here only to learn the read-only choice; they never leave the server.
  return (data as Array<MailAccount & { encrypted_credentials?: string | null }>).map(({ encrypted_credentials, ...account }) => ({
    ...account,
    capabilities: mailCapabilities(account.transport, { readOnly: mailAccountReadOnly({ transport: account.transport, encrypted_credentials }) }),
  }));
}
export { credentialsReadOnly, mailAccountReadOnly };
export class MailAccountReadOnlyError extends MailAccountError {
  constructor() {
    super("This Outlook account was connected with read-only access and cannot send. Reconnect it with sending allowed to send from it.", 403, undefined, "MAIL_ACCOUNT_READ_ONLY");
  }
}
/** Number of mailboxes the user has connected, in any state. */
export async function countMailAccounts(userId: string, db = createSupabaseAdmin()) {
  const { count, error } = await db.from("email_accounts").select("id", { count: "exact", head: true }).eq("user_id", userId);
  if (error) throw new Error(error.message);
  return count ?? 0;
}
export async function loadMailAccount(
  userId: string,
  id: string,
): Promise<StoredMailAccount> {
  if (!/^[0-9a-f-]{36}$/i.test(id))
    throw new MailAccountError("Account not found.", 404);
  const { data, error } = await createSupabaseAdmin()
    .from("email_accounts")
    .select("*")
    .eq("user_id", userId)
    .eq("id", id)
    .maybeSingle();
  if (error || !data) throw new MailAccountError("Account not found.", 404);
  return { ...data, chatSearchEnabled: data.chat_search_enabled, aiEnabled: data.ai_enabled, learningSourceEnabled: data.learning_source_enabled, draftingOverrides: data.drafting_overrides } as StoredMailAccount;
}
export function accountCredentials(
  account: StoredMailAccount,
): MailCredentials {
  if (account.status !== "connected" || !account.encrypted_credentials)
    throw new MailAccountError("Reconnect this email account.", 409);
  return JSON.parse(
    decryptSecret(account.encrypted_credentials),
  ) as MailCredentials;
}
/** A From name: one line, at most 120 characters, or nothing. */
export function cleanDisplayName(value: unknown) {
  if (typeof value !== "string") return null;
  const name = value.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120).trim();
  return name || null;
}
export async function saveMailAccount(
  userId: string,
  provider: MailProvider,
  email: string,
  credentials: MailCredentials,
  accountId?: string,
  preferences?: MailAccountConnectPreferences,
  /** The provider's name for the person, used as the From name until they choose another. */
  providerName?: string,
) {
  requireMailAccounts(provider);
  email = email.trim().toLowerCase();
  if (!/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(email))
    throw new MailAccountError("Invalid account email.");
  const db = createSupabaseAdmin();
  const { data: existing, error: lookupError } = await db
    .from("email_accounts")
    .select("id,generation,lease_until,provider_subject")
    .eq("user_id", userId)
    .eq("provider", provider)
    .eq("email", email)
    .maybeSingle();
  if (lookupError)
    throw new MailAccountError("Unable to check account identity.", 503);
  if (
    existing?.provider_subject &&
    credentials.subject &&
    existing.provider_subject !== credentials.subject
  )
    throw new MailAccountError(
      "This authorization belongs to a different mailbox identity.",
      409,
    );
  if (accountId && existing?.id !== accountId)
    throw new MailAccountError(
      "Reconnect must authorize the same mailbox.",
      409,
    );
  if (existing?.lease_until && Date.parse(existing.lease_until) > Date.now())
    throw new MailAccountError("This account is busy. Try again shortly.", 409);
  const row = {
    ...(!existing ? {
      enabled: preferences?.enabled !== false,
      ai_enabled: preferences?.aiEnabled === true,
      learning_source_enabled: false,
      ...(cleanDisplayName(providerName) ? { display_name: cleanDisplayName(providerName) } : {}),
      ...(preferences?.importDays === 7 || preferences?.importDays === 14 || preferences?.importDays === 30
        ? { import_since: new Date(Date.now() - preferences.importDays * 86_400_000).toISOString() }
        : {}),
    } : {}),
    id: existing?.id ?? randomUUID(),
    user_id: userId,
    provider,
    email,
    transport:
      provider === "gmail"
        ? "gmail_api"
        : provider === "outlook"
          ? "graph"
          : "imap_smtp",
    encrypted_credentials: encryptSecret(JSON.stringify(credentials)),
    chat_search_enabled: false,
    provider_subject: credentials.subject ?? null,
    status: "connected",
    generation: (existing?.generation ?? 0) + 1,
    lease_id: null,
    lease_until: null,
    last_error: null,
    last_error_reason: null,
    retry_at: null,
    failure_count: 0,
    updated_at: new Date().toISOString(),
  };
  const write = existing
    ? db
        .from("email_accounts")
        .update(row)
        .eq("id", existing.id)
        .eq("user_id", userId)
        .eq("generation", existing.generation)
        .or(`lease_until.is.null,lease_until.lte.${new Date().toISOString()}`)
    : db.from("email_accounts").insert(row);
  const { data: written, error } = await write.select("id");
  // A failed write is a database problem, not a busy account.
  if (error) throw new MailAccountError("Unable to save email account.", 503);
  if (!written?.length)
    throw new MailAccountError(
      "Account changed or is busy. Retry shortly.",
      409,
    );
  if (!existing) await recordProductEvent(userId, "mailbox_connected", db);
  // Only a new account with Automatic AI on asks for older mail to be sorted.
  if (!existing && row.ai_enabled === true)
    await requestRecentMailTriageAfterConnect(userId, row.id, preferences?.recentTriageDays, db);
  return row.id;
}
/**
 * Gmail tokens are revoked at Google. Microsoft has no per-app token revocation
 * short of `revokeSignInSessions`, which would sign the person out of every
 * Microsoft app, so an Outlook disconnect only deletes the stored tokens (the
 * caller clears `encrypted_credentials`) and the settings page tells the person
 * where to remove the app's consent themselves.
 */
async function revokeStoredMailOAuth(account: StoredMailAccount) {
  if (account.transport !== "gmail_api") return false;
  if (!account.encrypted_credentials) return true;
  try {
    const creds = JSON.parse(decryptSecret(account.encrypted_credentials)) as MailCredentials;
    const token = creds.refreshToken || creds.accessToken;
    if (!token) return true;
    const { revokeGmailOAuthToken } = await import("./gmail-oauth");
    await revokeGmailOAuthToken(token);
    return false;
  } catch {
    return true;
  }
}
async function purgeMailAccountData(
  db: ReturnType<typeof createSupabaseAdmin>,
  userId: string,
  accountId: string,
) {
  for (const table of [
    "email_provider_messages",
    "email_account_folders",
    "email_send_attempts",
    "email_messages",
    "email_drafts",
  ] as const) {
    const { error } = await db
      .from(table)
      .delete()
      .eq("user_id", userId)
      .eq("account_id", accountId);
    if (error) {
      throw new MailAccountError(`Unable to purge ${table} for this account.`, 503);
    }
  }
}
export async function disconnectMailAccount(
  userId: string,
  id: string,
  options?: { purgeData?: boolean },
) {
  const account = await loadMailAccount(userId, id);
  const db = createSupabaseAdmin();
  let googleRevocationUnconfirmed = account.transport === "gmail_api";
  if (account.status !== "disconnected") {
    const leaseId = randomUUID();
    const { data: reserved, error: reserveError } = await db
      .from("email_accounts")
      .update({
        lease_id: leaseId,
        lease_until: new Date(Date.now() + 90000).toISOString(),
      })
      .eq("user_id", userId)
      .eq("id", id)
      .eq("generation", account.generation)
      .or(`lease_until.is.null,lease_until.lte.${new Date().toISOString()}`)
      .select("id");
    if (reserveError || !reserved?.length)
      throw new MailAccountError(
        "Account is busy. Retry disconnect shortly.",
        409,
      );
    try {
      googleRevocationUnconfirmed = await revokeStoredMailOAuth(account);
      if (account.legacy_connector_id) {
        const { data: legacy, error } = await db
          .from("email_connectors")
          .select("from_email")
          .eq("id", account.legacy_connector_id)
          .eq("user_id", userId)
          .maybeSingle();
        if (error)
          throw new MailAccountError(
            "Unable to disconnect the legacy connection.",
            503,
          );
        if (legacy?.from_email.toLowerCase() === account.email) {
          const { deleteEmailConnector } = await import("./email-connectors");
          await deleteEmailConnector(userId, account.provider);
        }
      }
      const { data: disconnected, error } = await db
        .from("email_accounts")
        .update({
          chat_search_enabled: false,
          status: "disconnected",
          encrypted_credentials: null,
          generation: account.generation + 1,
          lease_id: null,
          lease_until: null,
          updated_at: new Date().toISOString(),
        })
        .eq("user_id", userId)
        .eq("id", id)
        .eq("generation", account.generation)
        .eq("lease_id", leaseId)
        .select("id");
      if (error || !disconnected?.length)
        throw new MailAccountError("Account changed. Retry disconnect.", 409);
    } finally {
      await db
        .from("email_accounts")
        .update({ lease_id: null, lease_until: null })
        .eq("id", id)
        .eq("user_id", userId)
        .eq("lease_id", leaseId);
    }
  }
  if (options?.purgeData) {
    await purgeMailAccountData(db, userId, id);
  }
  return { googleRevocationUnconfirmed };
}
export async function claimMailAccount(userId: string, id: string) {
  const current = await loadMailAccount(userId, id);
  if (current.enabled === false) throw new MailAccountError("Enable this email account before continuing.", 409);
  const leaseId = randomUUID();
  const { data, error } = await createSupabaseAdmin().rpc(
    "om_claim_mail_account",
    { p_account_id: id, p_user_id: userId, p_lease_id: leaseId },
  );
  if (error || !data?.length)
    throw new MailAccountError(
      "Account is busy, disconnected, or waiting to retry.",
      409,
      undefined,
      error ? undefined : "MAIL_ACCOUNT_LEASE_UNAVAILABLE",
    );
  return { account: data[0] as StoredMailAccount, leaseId };
}
export async function releaseMailAccount(
  account: StoredMailAccount,
  leaseId: string,
  error?: unknown,
  synced = false,
  /** Why the sync failed, as a fixed category the account panel explains. Unknown when left out. */
  reason?: MailSyncFailureReason,
) {
  const reauth = (error instanceof MailAccountError && error.status === 401) ||
    (typeof error === "object" && error !== null && "authenticationFailed" in error && error.authenticationFailed === true);
  const { error: dbError } = await createSupabaseAdmin()
    .from("email_accounts")
    .update({
      lease_id: null,
      lease_until: null,
      ...(error
        ? {
            status: reauth ? "reauth_required" : "connected",
            last_error: reauth
              ? "Reconnect this account."
              : "Email synchronization failed. Retry later.",
            last_error_reason: reauth ? "reauth" : (reason ?? null),
            failure_count: (account.failure_count ?? 0) + 1,
            retry_at: new Date(
              Date.now() +
                Math.max(
                  error instanceof MailAccountError
                    ? error.retryAfterMs
                    : 120000,
                  Math.min(
                    3600000,
                    60000 * 2 ** Math.min(account.failure_count ?? 0, 6),
                  ),
                ),
            ).toISOString(),
          }
        : synced
          ? {
              last_sync_at: new Date().toISOString(),
              last_error: null,
              last_error_reason: null,
              retry_at: null,
              failure_count: 0,
            }
          : {}),
    })
    .eq("id", account.id)
    .eq("user_id", account.user_id)
    .eq("generation", account.generation)
    .eq("lease_id", leaseId);
  if (dbError) throw new Error("Unable to release mailbox lease.");
}
/**
 * OAuth's own error codes for a refused token refresh (RFC 6749 section 5.2,
 * plus Google's and Microsoft's additions). They name the failure and never
 * carry account data, so they can be logged.
 */
const OAUTH_REFRESH_ERRORS = [
  "invalid_grant", "invalid_client", "unauthorized_client", "invalid_request", "invalid_scope",
  "unsupported_grant_type", "access_denied", "admin_policy_enforced", "invalid_rapt",
  "temporarily_unavailable", "server_error", "interaction_required",
];
/** Errors that a new sign-in fixes, whatever HTTP status they came with. */
const OAUTH_REAUTH_ERRORS = ["invalid_grant", "unauthorized_client", "access_denied", "admin_policy_enforced", "invalid_rapt", "interaction_required"];
/**
 * The error for a token refresh the provider refused, with a code such as
 * OAUTH_REFRESH_HTTP_503_TEMPORARILY_UNAVAILABLE that says which refusal it
 * was. A refusal that only a new sign-in fixes is a 401 (Reconnect).
 */
export async function oauthRefreshError(response: Response) {
  let error: string | undefined;
  try {
    const body = (await response.json()) as { error?: unknown };
    if (typeof body.error === "string" && OAUTH_REFRESH_ERRORS.includes(body.error)) error = body.error;
  } catch {
    // Not JSON: the status alone says what happened.
  }
  const reauth = response.status === 400 || response.status === 401 || (error !== undefined && OAUTH_REAUTH_ERRORS.includes(error));
  const code = `OAUTH_REFRESH_HTTP_${response.status}${error ? `_${error.toUpperCase()}` : ""}`;
  return new MailAccountError("OAuth refresh failed.", reauth ? 401 : 503, undefined, code, response.status);
}
export async function mailAccessToken(
  account: StoredMailAccount,
): Promise<string> {
  const credentials = accountCredentials(account);
  if (
    credentials.accessToken &&
    (credentials.expiresAt ?? 0) > Date.now() + 60000
  )
    return credentials.accessToken;
  if (!credentials.refreshToken)
    throw new MailAccountError("Reconnect this account.", 401);
  const google = account.provider === "gmail";
  const client = mailOAuthClient(google ? "gmail" : "outlook");
  if (!client)
    throw new MailAccountError("OAuth application setup is required.", 503, undefined, "OAUTH_CLIENT_MISSING");
  const response = await fetch(
    google
      ? "https://oauth2.googleapis.com/token"
      : "https://login.microsoftonline.com/common/oauth2/v2.0/token",
    {
      method: "POST",
      body: new URLSearchParams({
        ...mailOAuthClientFields(client),
        grant_type: "refresh_token",
        refresh_token: credentials.refreshToken,
      }),
      signal: AbortSignal.timeout(20000),
    },
  );
  if (!response.ok) throw await oauthRefreshError(response);
  const tokens = await response.json();
  credentials.accessToken = tokens.access_token;
  credentials.refreshToken = tokens.refresh_token ?? credentials.refreshToken;
  credentials.expiresAt = Date.now() + tokens.expires_in * 1000;
  const { data, error } = await createSupabaseAdmin()
    .from("email_accounts")
    .update({
      encrypted_credentials: encryptSecret(JSON.stringify(credentials)),
    })
    .eq("id", account.id)
    .eq("user_id", account.user_id)
    .eq("generation", account.generation)
    .eq("status", "connected")
    .eq("lease_id", account.lease_id)
    .select("id");
  if (error || !data?.length)
    throw new MailAccountError("Account changed during refresh.", 409);
  account.encrypted_credentials = encryptSecret(JSON.stringify(credentials));
  return credentials.accessToken!;
}
export function validateMailProvider(value: unknown) {
  if (!isMailProvider(value))
    throw new MailAccountError("Unsupported email provider.");
  return value;
}
export async function connectorForAccount(userId: string, id: string) {
  const account = await loadMailAccount(userId, id);
  if (process.env.ALBARQUE_MULTI_ACCOUNT_EMAIL !== "true") {
    if (!account.legacy_connector_id)
      throw new MailAccountError(
        "Multi-account email setup is not enabled.",
        503,
      );
    const { data, error } = await createSupabaseAdmin()
      .from("email_connectors")
      .select("*")
      .eq("user_id", userId)
      .eq("id", account.legacy_connector_id)
      .eq("status", "configured")
      .maybeSingle();
    if (error || !data || data.from_email.toLowerCase() !== account.email)
      throw new MailAccountError("Reconnect this email account.", 409);
    return data as import("./email-service-types").EmailConnectorRow;
  }
  requireMailAccounts(account.provider);
  accountCredentials(account);
  return {
    user_id: userId,
    provider: account.provider,
    from_email: account.email,
    smtp_host: "",
    smtp_port: 465,
    smtp_secure: true,
    encrypted_smtp_username: null,
    encrypted_smtp_password: null,
    status: "configured" as const,
    last_error: null,
    updated_at: new Date().toISOString(),
    account_id: account.id,
  };
}
export async function requireUnambiguousLegacyAccount(
  userId: string,
  provider?: string,
) {
  if (process.env.ALBARQUE_MULTI_ACCOUNT_EMAIL !== "true") return;
  let query = createSupabaseAdmin()
    .from("email_accounts")
    .select("id")
    .eq("user_id", userId)
    .eq("status", "connected").eq("enabled", true);
  if (provider) query = query.eq("provider", provider);
  const { data, error } = await query.limit(2);
  if (error)
    throw new MailAccountError("Unable to resolve sending account.", 503);
  if ((data?.length ?? 0) > 1)
    throw new MailAccountError(
      "Select an email account before continuing.",
      409,
    );
}
export async function backfillLegacyMailAccounts(userId: string) {
  requireMailAccounts();
  const db = createSupabaseAdmin();
  const { data, error } = await db
    .from("email_connectors")
    .select("*")
    .eq("user_id", userId)
    .eq("status", "configured");
  if (error) throw new Error("Unable to read legacy accounts.");
  for (const row of data ?? []) {
    const { data: receipt, error: receiptError } = await db
      .from("email_account_backfill_receipts")
      .select("connector_id")
      .eq("connector_id", row.id)
      .eq("user_id", userId)
      .maybeSingle();
    if (receiptError)
      throw new Error("Unable to read account migration receipt.");
    if (receipt) continue;
    const credentials: MailCredentials =
      row.auth_method === "oauth"
        ? {
            accessToken: row.encrypted_oauth_access_token
              ? decryptSecret(row.encrypted_oauth_access_token)
              : undefined,
            refreshToken: decryptSecret(row.encrypted_oauth_refresh_token),
            expiresAt: Date.parse(row.oauth_access_token_expires_at),
            scopes: row.oauth_scopes,
          }
        : {
            username: decryptSecret(row.encrypted_smtp_username),
            password: decryptSecret(row.encrypted_smtp_password),
            smtpHost: row.smtp_host,
            smtpPort: row.smtp_port,
          };
    const { error: copyError } = await db.rpc("om_backfill_mail_account", {
      p_user_id: userId,
      p_connector_id: row.id,
      p_credentials: encryptSecret(JSON.stringify(credentials)),
    });
    if (copyError)
      throw new Error(
        "Legacy account migration failed; original connector remains available.",
      );
  }
}
