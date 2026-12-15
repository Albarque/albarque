import { MailAccountError } from "./mail-accounts";
import type { MailSyncFailureReason } from "@/lib/mail-account-health";
const providerReasons: Record<string, string> = {
  insufficientPermissions: "INSUFFICIENT_PERMISSIONS",
  rateLimitExceeded: "RATE_LIMIT",
  userRateLimitExceeded: "USER_RATE_LIMIT",
  dailyLimitExceeded: "DAILY_LIMIT",
  quotaExceeded: "QUOTA",
  accessNotConfigured: "API_DISABLED",
  forbidden: "FORBIDDEN",
  ErrorAccessDenied: "ACCESS_DENIED",
  InvalidAuthenticationToken: "INVALID_AUTHENTICATION_TOKEN",
};
/** Never retain provider prose: it may contain mailbox data or credentials. */
export async function mailProviderFailureCode(response: Response) {
  let reason: string | undefined;
  try {
    const body = await response.clone().json();
    const candidate = body?.error?.errors?.[0]?.reason ?? body?.error?.code;
    if (typeof candidate === "string" && Object.hasOwn(providerReasons, candidate)) reason = providerReasons[candidate];
  } catch { /* HTML gateways and empty responses still retain the HTTP status. */ }
  return `MAIL_PROVIDER_HTTP_${response.status}${reason ? "_" + reason : ""}`;
}
export type MailSyncPhase = "authorization" | "queued_actions" | "folders" | "folder_storage" | "batch_read" | "message_lookup" | "message_import" | "batch_commit" | "sent_reconciliation" | "import_route_lookup" | "mime_parse" | "sent_lineage" | "mail_routing" | "persistence_lookup";
/** Only fixed categories and allowlisted codes leave the server-side error. */
export function mailSyncFailureMetadata(phase: MailSyncPhase, error: unknown) {
  const providerCode = error instanceof MailAccountError && /^MAIL_PROVIDER_HTTP_[45][0-9]{2}(?:_(?:INSUFFICIENT_PERMISSIONS|RATE_LIMIT|USER_RATE_LIMIT|DAILY_LIMIT|QUOTA|API_DISABLED|FORBIDDEN|ACCESS_DENIED|INVALID_AUTHENTICATION_TOKEN))?$/.test(error.code ?? "") ? error.code : undefined;
  // A refused token refresh (mailAccessToken) names its HTTP status and OAuth error code.
  const oauthCode = error instanceof MailAccountError && /^(?:OAUTH_CLIENT_MISSING|OAUTH_REFRESH_HTTP_[1-5][0-9]{2}(?:_[A-Z_]{1,40})?)$/.test(error.code ?? "") ? error.code : undefined;
  const transportTimeoutCodes = ["CONNECT_TIMEOUT", "GREETING_TIMEOUT", "ETIMEOUT", "ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"];
  const transportFailureCodes = ["NoConnection", "ClosedAfterConnectTLS", "ClosedAfterConnectText", "ECONNRESET", "ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH", "ENETDOWN", "ENOTFOUND", "EAI_AGAIN", "EPIPE", "UND_ERR_SOCKET", "ERR_TLS_CERT_ALTNAME_INVALID", "CERT_HAS_EXPIRED", "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "DEPTH_ZERO_SELF_SIGNED_CERT"];
  const message = error instanceof Error ? error.message : "";
  // fetch() reports a dropped or unreachable connection as TypeError("fetch failed") with the code on its cause.
  const fetchFailed = error instanceof TypeError && message === "fetch failed";
  const transportCode = (fetchFailed ? errorCodes(error) : [error instanceof Error && "code" in error ? error.code : undefined])
    .find((code): code is string => typeof code === "string" && [...transportTimeoutCodes, ...transportFailureCodes].includes(code));
  const knownErrors: Record<string, string> = {
    "Mailbox owner mismatch.": "MAILBOX_OWNER_MISMATCH",
    "Mailbox lease expired.": "MAILBOX_LEASE_EXPIRED",
    "Message belongs to another mailbox.": "MAILBOX_MESSAGE_CONFLICT",
    "Unable to associate imported message.": "MAILBOX_ASSOCIATION_FAILED",
    "Unable to check sent-mail lineage.": "SENT_LINEAGE_LOOKUP_FAILED",
    "Imported message was not persisted.": "PERSISTED_MESSAGE_LOOKUP_FAILED",
    "Message MIME missing.": "MIME_MISSING",
  };
  const importCode = Object.hasOwn(knownErrors, message) ? knownErrors[message]
    : message.includes('duplicate key value violates unique constraint "email_messages_gmail_message_idx"') ? "GMAIL_MESSAGE_UNIQUENESS"
    : message.includes("invalid input syntax for type timestamp") ? "INVALID_TIMESTAMP"
    : message.includes("unsupported Unicode escape sequence") ? "INVALID_UNICODE"
    : message.includes("Could not find") && message.includes("schema cache") ? "SCHEMA_CACHE_MISMATCH"
    : undefined;
  const errorClass = error instanceof TypeError ? "TypeError" : error instanceof RangeError ? "RangeError" : undefined;
  const kind = error instanceof MailAccountError && error.status === 413 ? "size_limit"
    : error instanceof MailAccountError && error.status === 401 ? "authorization"
    : oauthCode === "OAUTH_CLIENT_MISSING" ? "setup"
    : providerCode || oauthCode ? "provider"
    : transportCode && transportTimeoutCodes.includes(transportCode) ? "timeout"
    : transportCode || fetchFailed ? "transport"
    : (error instanceof Error || error instanceof DOMException) && ["TimeoutError", "AbortError"].includes(error.name) ? "timeout"
    : message === "Mailbox lease expired." || message === "Mailbox batch commit rejected." ? "lease_or_commit"
    : message === "Message MIME missing." ? "mime_missing"
    : phase === "message_import" ? "message_import"
    : "internal";
  return { phase, kind, ...(providerCode || oauthCode || transportCode || importCode ? { code: providerCode ?? oauthCode ?? transportCode ?? importCode } : {}), ...(errorClass ? { errorClass } : {}), ...(error instanceof MailAccountError ? { status: error.status } : {}) };
}
/** A system error code on the error or anywhere along its cause chain. */
function errorCodes(error: unknown) {
  const codes: string[] = [];
  for (let current = error, depth = 0; typeof current === "object" && current !== null && depth < 5; depth++) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string") codes.push(code);
    current = (current as { cause?: unknown }).cause;
  }
  return codes;
}
/**
 * The fixed category the account panel explains. Built from the same
 * content-free metadata as the logs, so no provider or mailbox text is kept.
 */
export function mailSyncFailureReason(phase: MailSyncPhase, error: unknown): MailSyncFailureReason {
  const codes = errorCodes(error);
  const message = error instanceof Error ? error.message : "";
  // ENOSPC from the file system, 53100 (disk_full) from PostgreSQL.
  if (codes.includes("ENOSPC") || codes.includes("53100") || /no space left on device/i.test(message)) return "disk_full";
  const metadata = mailSyncFailureMetadata(phase, error);
  if (metadata.kind === "authorization") return "reauth";
  if (metadata.kind === "setup") return "app_setup";
  const code = metadata.code ?? "";
  const providerStatus = error instanceof MailAccountError ? error.providerStatus : undefined;
  if (/_(?:RATE_LIMIT|USER_RATE_LIMIT|QUOTA)$/.test(code) || providerStatus === 429) return "rate_limited";
  if (code.endsWith("_DAILY_LIMIT")) return "daily_limit";
  if (code.endsWith("_API_DISABLED")) return "api_disabled";
  if (code.endsWith("_INVALID_AUTHENTICATION_TOKEN")) return "reauth";
  if (/_(?:INSUFFICIENT_PERMISSIONS|ACCESS_DENIED|FORBIDDEN)$/.test(code) || providerStatus === 403) return "permission_missing";
  if (code.startsWith("OAUTH_REFRESH_")) return "sign_in_refresh";
  if (metadata.kind === "provider") return "provider_unavailable";
  if (metadata.kind === "timeout") return "timeout";
  if (metadata.kind === "transport") return "network";
  // fetch() reports an unreachable host as a TypeError whose cause carries the code.
  if (error instanceof TypeError && message === "fetch failed") return "network";
  if (metadata.kind === "size_limit") return "message_too_large";
  if (metadata.kind === "lease_or_commit") return "busy";
  if (metadata.kind === "message_import" || metadata.kind === "mime_missing") return "message_import";
  // The sync's own database steps fail with fixed "Unable to …" messages.
  if (/^Unable to /.test(message) || ["folder_storage", "message_lookup", "sent_reconciliation"].includes(phase)) return "storage";
  return "internal";
}
/** PostgreSQL/PostgREST codes and owned constraint names are metadata, never row data. */
export function mailDatabaseFailureMetadata(error: { code?: unknown; message?: unknown }) {
  const databaseCode = typeof error.code === "string" && /^(?:[0-9A-Z]{5}|PGRST[0-9]{3})$/.test(error.code) ? error.code : "unknown";
  const match = databaseCode !== "unknown" && typeof error.message === "string" ? /constraint "(email_messages_[a-z0-9_]+)"/.exec(error.message) : null;
  return { databaseCode, ...(match ? { constraint: match[1] } : {}) };
}
