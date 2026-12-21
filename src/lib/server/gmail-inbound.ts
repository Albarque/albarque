import { originalRecipientHints } from "./mail-recipient-hints";
import { mailingListHeaders } from "./mailing-list-headers";
import { assertLegacyMailEnabled } from "./legacy-mail-account-policy";
import { GmailOAuthReauthRequiredError, refreshGmailAccessToken } from "./gmail-oauth";
import { randomUUID } from "node:crypto";
import { gmailSenderWithName } from "./gmail-sender";
import { decryptSecret, encryptSecret } from "./secret-crypto";
import { createSupabaseAdmin } from "./supabase-admin";
import { routeInboundEmail } from "./email-inbound-routing";
import { gmailLabelsRead } from "./mail-read-state";
import { gmailProviderPlacement } from "./provider-placement";
import { closeMailArchivedInGmail, messagesLeftInbox, type GmailHistoryLabelEntry } from "./email-gmail-archive";
import { getAttachmentTextLimit } from "./email-config";
import { extractEmailAddress, parseReferencesHeader } from "./email-routing";
import { MAX_INBOUND_ATTACHMENTS, decodeMimeAttachmentHeaderFilename, resolveAttachmentFilename } from "@/lib/email-attachments";
import type { EmailAttachmentSummary } from "@/lib/types";
const GMAIL_API_BASE = "https://gmail.googleapis.com/gmail/v1/users/me";
const BOOTSTRAP_LOOKBACK_DAYS = 30;
const BOOTSTRAP_MAX_MESSAGES = 50;
const HISTORY_BATCH_SIZE = 100;
const TEXT_PREVIEW_LIMIT = 2000;
const GMAIL_STALE_AFTER_MS = 5 * 60 * 1000;
const GMAIL_RETRY_DELAYS_MS = [60_000, 5 * 60_000, 15 * 60_000] as const;
export class GmailSyncReauthRequiredError extends Error {
  constructor() {
    super("Gmail access no longer authorizes inbox reads. Reconnect with Google.");
    this.name = "GmailSyncReauthRequiredError";
  }
}
export class GmailSyncBusyError extends Error {
  constructor() {
    super("A Gmail sync is already processing this mailbox.");
    this.name = "GmailSyncBusyError";
  }
}
class GmailSyncAccessTokenRejectedError extends Error {
  constructor() {
    super("Gmail rejected the current access token.");
    this.name = "GmailSyncAccessTokenRejectedError";
  }
}
class GmailSyncTransientError extends Error {
  constructor(
    message: string,
    readonly syncErrorCode: string,
    readonly httpStatus: number
  ) {
    super(message);
    this.name = "GmailSyncTransientError";
  }
}
export type GmailSyncResult = {
  userId: string;
  bootstrap: boolean;
  inspected: number;
  imported: number;
  duplicates: number;
  skipped: number;
  errors: number;
  historyId?: string;
  reconciliation?: {
    status: "in_progress" | "complete";
    nextPageToken?: string;
  };
  reason?: "reauth_required" | "no_credential" | "no_route";
};
export type GmailSyncHealth = {
  status: "healthy" | "delayed" | "retrying" | "reauth_required" | "not_connected";
  lastSuccessfulSyncAt?: string;
  lastAttemptAt?: string;
  retryAt?: string;
  errorCode?: string;
};
type GmailHeader = { name?: string | null; value?: string | null };
type GmailPartBody = { attachmentId?: string | null; size?: number; data?: string | null };
type GmailPart = {
  partId?: string | null;
  mimeType?: string | null;
  filename?: string | null;
  headers?: GmailHeader[];
  body?: GmailPartBody | null;
  parts?: GmailPart[];
};
type GmailMessage = {
  id: string;
  threadId?: string;
  labelIds?: string[];
  snippet?: string;
  historyId?: string | number;
  internalDate?: string;
  payload?: GmailPart | null;
};
export type GmailEmailConnectorRow = {
  id: string;
  user_id: string;
  provider: "gmail" | "outlook";
  auth_method?: "smtp" | "oauth";
  encrypted_oauth_refresh_token?: string | null;
  encrypted_oauth_access_token?: string | null;
  oauth_access_token_expires_at?: string | null;
  oauth_scopes?: string | null;
  gmail_history_id?: string | null;
  gmail_last_sync_at?: string | null;
  gmail_last_sync_attempt_at?: string | null;
  gmail_last_sync_error?: string | null;
  gmail_sync_failure_count?: number | null;
  gmail_sync_retry_after?: string | null;
  status: string;
  gmail_reconciliation_started_at?: string | null;
  gmail_reconciliation_cutoff_at?: string | null;
  gmail_reconciliation_page_token?: string | null;
  gmail_reconciliation_history_id?: string | null;
  gmail_push_pending_at?: string | null;
  gmail_sent_learning_backfill_started_at?: string | null;
  gmail_sent_learning_backfill_cutoff_at?: string | null;
  gmail_sent_learning_backfill_page_token?: string | null;
  last_error: string | null;
  updated_at: string;
  from_email: string;
};
export type GmailInboundSyncOptions = {
  maxMessages?: number;
  rescan?: boolean;
  prioritizeIncremental?: boolean;
  freshOnly?: boolean;
  sentLearningBackfill?: boolean;
  onTriageJobEnqueued?: (job: { userId: string; messageId: string }) => void | Promise<void>;
};
type GmailReconciliation = {
  startedAt: string;
  cutoffAt: string;
  historyId: string;
  pageToken?: string;
};
type GmailSentLearningBackfill = {
  startedAt: string;
  cutoffAt: string;
  pageToken?: string;
};
async function loadConnector(userId: string) {
  const supabase = createSupabaseAdmin();
  const { data, error } = await supabase
    .from("email_connectors")
    .select("*")
    .eq("user_id", userId)
    .eq("provider", "gmail")
    .maybeSingle();
  if (error) {
    throw new Error(error.message);
  }
  return data as GmailEmailConnectorRow | null;
}
function isGmailSyncStale(lastSuccessfulSyncAt?: string | null) {
  const timestamp = lastSuccessfulSyncAt ? Date.parse(lastSuccessfulSyncAt) : 0;
  return !timestamp || Date.now() - timestamp > GMAIL_STALE_AFTER_MS;
}
function syncHealthForConnector(connector: GmailEmailConnectorRow | null): GmailSyncHealth {
  if (!connector || connector.auth_method !== "oauth") return { status: "not_connected" };
  const lastSuccessfulSyncAt = connector.gmail_last_sync_at ?? undefined;
  const lastAttemptAt = connector.gmail_last_sync_attempt_at ?? undefined;
  const retryAt = connector.gmail_sync_retry_after ?? undefined;
  const errorCode = connector.gmail_last_sync_error ?? connector.last_error ?? undefined;
  if (connector.status === "verification_failed" || errorCode === "gmail_oauth_read_scope_reauth_required") {
    return { status: "reauth_required", lastSuccessfulSyncAt, lastAttemptAt, errorCode };
  }
  if (connector.status !== "configured") return { status: "not_connected", lastSuccessfulSyncAt, lastAttemptAt, errorCode };
  if (retryAt && Date.parse(retryAt) > Date.now()) {
    return { status: "retrying", lastSuccessfulSyncAt, lastAttemptAt, retryAt, errorCode };
  }
  if (isGmailSyncStale(lastSuccessfulSyncAt)) {
    return { status: "delayed", lastSuccessfulSyncAt, lastAttemptAt, errorCode };
  }
  return { status: "healthy", lastSuccessfulSyncAt, lastAttemptAt, errorCode };
}
export async function getGmailSyncHealth(userId: string): Promise<GmailSyncHealth> {
  return syncHealthForConnector(await loadConnector(userId));
}
async function loadRouteKey(userId: string): Promise<string | null> {
  const supabase = createSupabaseAdmin();
  const { data } = await supabase
    .from("email_routes")
    .select("route_key")
    .eq("user_id", userId)
    .maybeSingle();
  return data?.route_key ?? null;
}
export async function getGmailAccessToken(
  userId: string,
  connector: GmailEmailConnectorRow,
  options: { forceRefresh?: boolean } = {}
): Promise<string> {
  await assertLegacyMailEnabled(userId, "gmail");
  return readGmailAccessToken(userId, connector, options);
}
async function readGmailAccessToken(
  userId: string, connector: GmailEmailConnectorRow, options: { forceRefresh?: boolean }
): Promise<string> {
  if (!connector.encrypted_oauth_refresh_token) {
    throw new GmailSyncReauthRequiredError();
  }
  if (!connector.oauth_scopes || !connector.oauth_scopes.includes("gmail.readonly") || !connector.oauth_scopes.includes("gmail.modify")) {
    throw new GmailSyncReauthRequiredError();
  }
  if (!options.forceRefresh && connector.encrypted_oauth_access_token && connector.oauth_access_token_expires_at) {
    const expiresAt = Date.parse(connector.oauth_access_token_expires_at);
    if (Number.isFinite(expiresAt) && expiresAt - 60_000 > Date.now()) {
      try {
        return decryptSecret(connector.encrypted_oauth_access_token);
      } catch {
        // Fall through to refresh.
      }
    }
  }
  const refreshToken = decryptSecret(connector.encrypted_oauth_refresh_token);
  const refreshed = await refreshGmailAccessToken(refreshToken).catch((error) => {
    if (error instanceof GmailOAuthReauthRequiredError) {
      throw new GmailSyncReauthRequiredError();
    }
    throw error;
  });
  const supabase = createSupabaseAdmin();
  await supabase
    .from("email_connectors")
    .update({
      encrypted_oauth_access_token: encryptSecret(refreshed.accessToken),
      oauth_access_token_expires_at: new Date(Date.now() + refreshed.expiresInSeconds * 1000).toISOString(),
      updated_at: new Date().toISOString()
    })
    .eq("user_id", userId)
    .eq("provider", "gmail");
  return refreshed.accessToken;
}
async function gmailFetch<T>(accessToken: string, path: string): Promise<T> {
  const response = await fetch(`${GMAIL_API_BASE}${path}`, {
    headers: { authorization: `Bearer ${accessToken}` }
  });
  const payload = await response.json().catch(() => undefined);
  if (response.status === 401) throw new GmailSyncAccessTokenRejectedError();
  if (response.status === 403 && isGmailAuthorizationError(payload)) throw new GmailSyncReauthRequiredError();
  if (!response.ok) {
    throw new GmailSyncTransientError(
      `Gmail API ${path} returned HTTP ${response.status}`,
      gmailTransientErrorCode(response.status, payload),
      response.status
    );
  }
  return payload as T;
}
function isGmailAuthorizationError(payload: unknown) {
  const reasons = gmailApiErrorReasons(payload);
  return reasons.some((reason) => reason === "authError" || reason === "insufficientPermissions" || reason === "invalidCredentials");
}
function gmailTransientErrorCode(status: number, payload: unknown) {
  const reasons = gmailApiErrorReasons(payload);
  if (status === 429 || reasons.some((reason) => reason === "rateLimitExceeded" || reason === "userRateLimitExceeded" || reason === "dailyLimitExceeded" || reason === "quotaExceeded")) {
    return "gmail_api_rate_limited";
  }
  if (status >= 500) return "gmail_api_server_error";
  return "gmail_api_transient_failure";
}
function gmailApiErrorReasons(payload: unknown): string[] {
  if (!payload || typeof payload !== "object") return [];
  const error = (payload as { error?: unknown }).error;
  if (!error || typeof error !== "object") return [];
  const details = (error as { errors?: unknown }).errors;
  if (!Array.isArray(details)) return [];
  return details.flatMap((detail) =>
    detail && typeof detail === "object" && typeof (detail as { reason?: unknown }).reason === "string"
      ? [(detail as { reason: string }).reason]
      : []
  );
}
type GmailHistoryResponse = {
  history?: Array<{
    id?: string;
    messagesAdded?: Array<{ message?: { id?: string; labelIds?: string[] } }>;
    labelsAdded?: Array<{ message?: { id?: string }; labelIds?: string[] }>;
    labelsRemoved?: Array<{ message?: { id?: string }; labelIds?: string[] }>;
  }>;
  historyId?: string | number;
  nextPageToken?: string;
};
type GmailListResponse<T> = {
  messages?: T[];
  nextPageToken?: string;
  resultSizeEstimate?: number;
};
function headerValue(headers: GmailHeader[] | undefined, name: string): string | undefined {
  if (!headers) return undefined;
  const lower = name.toLowerCase();
  for (const header of headers) {
    if (header.name?.toLowerCase() === lower) {
      return header.value ?? undefined;
    }
  }
  return undefined;
}
function normalizeContentId(value: string | undefined): string | undefined {
  const normalized = value?.trim().replace(/^<|>$/g, "").toLowerCase();
  return normalized || undefined;
}
function decodeBase64Url(value: string): string {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/");
  const remainder = padded.length % 4;
  const full = remainder === 0 ? padded : padded + "=".repeat(4 - remainder);
  return Buffer.from(full, "base64").toString("utf8");
}
function decodeBase64UrlBytes(value: string): Buffer {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/");
  const remainder = padded.length % 4;
  const full = remainder === 0 ? padded : padded + "=".repeat(4 - remainder);
  return Buffer.from(full, "base64");
}
const textLikeTypes = new Set([
  "text/plain",
  "text/markdown",
  "text/csv",
  "application/json",
  "application/xml",
  "text/xml"
]);
type BodyParts = {
  text: string;
  html?: string;
  attachments: EmailAttachmentSummary[];
  /** Small inline calendar parts that Gmail returns with their data instead of an attachment ID. */
  inlineCalendar: Array<{ attachment: EmailAttachmentSummary; bytes: Buffer }>;
};
const calendarPartTypes = new Set(["text/calendar", "application/ics"]);
/** The iTIP method from a calendar part's Content-Type, such as text/calendar; method=REQUEST. */
function calendarMethodParam(contentType: string | undefined) {
  const method = contentType?.match(/;\s*method\s*=\s*"?([A-Za-z-]+)"?/i)?.[1];
  return method ? method.toUpperCase() : undefined;
}
function walkParts(part: GmailPart | undefined, collected: BodyParts): void {
  if (!part) return;
  const mime = part.mimeType?.toLowerCase() ?? "text/plain";

  if (part.body?.attachmentId) {
    const disposition = headerValue(part.headers, "Content-Disposition") ?? undefined;
    const contentTypeHeader = headerValue(part.headers, "Content-Type") ?? undefined;
    const filename = resolveAttachmentFilename(
      part.filename,
      decodeMimeAttachmentHeaderFilename(disposition, ["filename", "name"]),
      decodeMimeAttachmentHeaderFilename(contentTypeHeader, ["name", "filename"]),
    );
    collected.attachments.push({
      id: part.body.attachmentId,
      filename,
      contentType: part.mimeType ?? "application/octet-stream",
      size: part.body.size ?? undefined,
      disposition,
      contentId: normalizeContentId(headerValue(part.headers, "Content-ID")),
      ...(calendarMethodParam(contentTypeHeader) ? { calendarMethod: calendarMethodParam(contentTypeHeader) } : {})
    });
    if (Array.isArray(part.parts)) {
      for (const sub of part.parts) {
        walkParts(sub, collected);
      }
    }
    return;
  }

  if (Array.isArray(part.parts) && part.parts.length > 0) {
    for (const sub of part.parts) {
      walkParts(sub, collected);
    }
    return;
  }

  if (typeof part.body?.data !== "string" || !part.body.data) {
    return;
  }

  // An inline invite is stored as an attachment and parsed, not appended to the body text.
  if (calendarPartTypes.has(mime)) {
    const bytes = decodeBase64UrlBytes(part.body.data);
    const contentTypeHeader = headerValue(part.headers, "Content-Type") ?? undefined;
    const method = calendarMethodParam(contentTypeHeader);
    collected.inlineCalendar.push({
      bytes,
      attachment: {
        id: `inline-calendar:${part.partId ?? collected.inlineCalendar.length}`,
        filename: resolveAttachmentFilename(part.filename, decodeMimeAttachmentHeaderFilename(contentTypeHeader, ["name", "filename"]), "invite.ics"),
        contentType: mime,
        size: bytes.length,
        disposition: headerValue(part.headers, "Content-Disposition") ?? "inline",
        ...(method ? { calendarMethod: method } : {})
      }
    });
    return;
  }

  const decoded = decodeBase64Url(part.body.data);
  if (mime === "text/html") {
    collected.html = collected.html ? `${collected.html}\n${decoded}` : decoded;
  } else {
    collected.text = collected.text ? `${collected.text}\n${decoded}` : decoded;
  }
}
function extractBody(payload: GmailPart | null | undefined): BodyParts {
  const collected: BodyParts = { text: "", attachments: [], inlineCalendar: [] };
  walkParts(payload ?? undefined, collected);
  return collected;
}
async function fetchAttachmentBytes(
  accessToken: string,
  messageId: string,
  attachmentId: string
): Promise<Buffer> {
  type AttachmentResponse = { data?: string; size?: number };
  const data = await gmailFetch<AttachmentResponse>(
    accessToken,
    `/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`
  );
  if (typeof data.data !== "string" || !data.data) {
    throw new Error("Gmail attachment payload missing data.");
  }
  return decodeBase64UrlBytes(data.data);
}
async function enrichAttachmentPreviews(
  accessToken: string,
  messageId: string,
  attachments: EmailAttachmentSummary[]
): Promise<{ attachments: EmailAttachmentSummary[]; bytesByAttachmentId: Map<string, Buffer> }> {
  const bytesByAttachmentId = new Map<string, Buffer>();
  const limit = getAttachmentTextLimit();
  const enriched: EmailAttachmentSummary[] = [];

  for (const attachment of attachments) {
    try {
      const bytes = await fetchAttachmentBytes(accessToken, messageId, attachment.id);
      bytesByAttachmentId.set(attachment.id, bytes);
      const isText = textLikeTypes.has(attachment.contentType.toLowerCase());
      if (!isText) {
        enriched.push({ ...attachment, skippedReason: "Preview skipped for non-text attachment." });
        continue;
      }
      if (typeof attachment.size === "number" && attachment.size > limit) {
        enriched.push({ ...attachment, skippedReason: "Preview skipped because attachment exceeds text preview size limit." });
        continue;
      }
      const text = bytes.toString("utf8");
      const preview = text.slice(0, TEXT_PREVIEW_LIMIT);
      enriched.push({ ...attachment, preview, previewTruncated: text.length > preview.length });
    } catch (error) {
      enriched.push({
        ...attachment,
        skippedReason: `Preview skipped because attachment download failed (${error instanceof Error ? error.message : "unknown"}).`
      });
    }
  }

  return { attachments: enriched, bytesByAttachmentId };
}
function buildInboundEvent({
  message,
  fromEmail,
  to,
  cc,
  bcc,
  subject,
  body,
  attachments,
  receivedAt,
  gmailLabels,
  gmailThreadId,
  direction
}: {
  message: GmailMessage;
  fromEmail: string;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  body: BodyParts;
  attachments: EmailAttachmentSummary[];
  receivedAt: string;
  gmailLabels: string[];
  gmailThreadId: string | null;
  direction: "incoming" | "outgoing";
}) {
  const messageIdHeader = headerValue(message.payload?.headers, "Message-ID") ?? headerValue(message.payload?.headers, "Message-Id");
  const inReplyTo = headerValue(message.payload?.headers, "In-Reply-To") ?? null;
  const referencesHeader = headerValue(message.payload?.headers, "References");
  const references = referencesHeader ? parseReferencesHeader(referencesHeader) : [];
  return {
    resendEmailId: `gmail:${message.id}`,
    routeKey: undefined as unknown as string,
    from: gmailSenderWithName(headerValue(message.payload?.headers, "From"), fromEmail),
    to,
    cc,
    bcc,
    subject,
    text: body.text || message.snippet || "",
    html: body.html,
    attachments,
    messageId: messageIdHeader?.replace(/^<|>$/g, "") ?? message.id,
    inReplyTo: (inReplyTo?.replace(/^<|>$/g, "") ?? undefined) as string | undefined,
    references,
    receivedAt,
    gmailLabels,
    providerPlacement: gmailProviderPlacement(gmailLabels),
    gmailThreadId,
    ...(gmailLabelsRead(message.labelIds) !== undefined ? { providerRead: gmailLabelsRead(message.labelIds) } : {}),
    ...(() => {
      const { signedNewsletterSender, ...metadata } = mailingListHeaders(
        message.payload?.headers ?? [], "gmail_api", process.env.ALBARQUE_FREE_TRIAGE_SHADOW === "true");
      return {
        listId: metadata.listId ?? undefined, listUnsubscribe: metadata.unsubscribe ?? undefined,
        mailingListMetadata: metadata, hasSignedNewsletterHeaders: signedNewsletterSender,
      };
    })(),
    originalRecipientHints: originalRecipientHints(message.payload?.headers ?? []),
    gmailMessageId: message.id,
    hasOriginalPlainText: Boolean(body.text.trim()),
    direction
  };
}
function splitAddresses(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}
function classifyMessageDirection(labels: string[]): "incoming" | "outgoing" | "skip" {
  // Gmail drafts are scratch space for half-written messages. They never
  // belong in Albarque's inbox model - even scheduled drafts. Skip.
  if (labels.includes("DRAFT")) {
    return "skip";
  }
  // SENT means the user sent this from Gmail itself. INBOX + SENT means
  // the user replied to a thread and their reply is also in their inbox
  // (rare). Either way it is mail the user wrote, so it is outgoing.
  if (labels.includes("SENT")) {
    return "outgoing";
  }
  return "incoming";
}
async function collectIncrementalMessageIds(
  accessToken: string,
  startHistoryId: string,
  maxMessages: number
): Promise<{ ids: string[]; latestHistoryId?: string; expired: boolean; hasMore: boolean; leftInbox: string[] }> {
  const ids = new Set<string>();
  const seenEntries: GmailHistoryLabelEntry[] = [];
  const result = (partial: { ids: string[]; latestHistoryId?: string; expired: boolean; hasMore: boolean }) =>
    ({ ...partial, leftInbox: messagesLeftInbox(seenEntries) });
  let pageToken: string | undefined;
  let latestHistoryId: string | undefined;
  while (true) {
    const params = new URLSearchParams({
      startHistoryId,
      maxResults: String(Math.min(HISTORY_BATCH_SIZE, maxMessages)),
      historyTypes: "messageAdded"
    });
    // Archiving or trashing in Gmail is a label change, so ask for those too.
    params.append("historyTypes", "labelAdded");
    params.append("historyTypes", "labelRemoved");
    if (pageToken) params.set("pageToken", pageToken);

    let response: GmailHistoryResponse;
    try {
      response = await gmailFetch<GmailHistoryResponse>(accessToken, `/history?${params.toString()}`);
    } catch (error) {
      // Only an expired history cursor requires reconciliation.
      if (error instanceof GmailSyncTransientError && error.httpStatus === 404) {
        return result({ ids: [...ids], latestHistoryId, expired: true, hasMore: false });
      }
      throw error;
    }

    const entries = response.history ?? [];
    for (const [entryIndex, entry] of entries.entries()) {
      const addedIds = [...new Set((entry.messagesAdded ?? []).flatMap(added => added.message?.id ? [added.message.id] : []))];
      const newIds = addedIds.filter(id => !ids.has(id));
      if (newIds.length && !entry.id) throw new Error("Gmail history did not provide an entry checkpoint.");
      // History entries are chronological. Never split one entry or advance to
      // the response's mailbox-wide historyId before its messages are imported.
      if (ids.size > 0 && ids.size + newIds.length > maxMessages) {
        return result({ ids: [...ids], latestHistoryId, expired: false, hasMore: true });
      }
      seenEntries.push(entry);
      for (const id of addedIds) ids.add(id);
      if (entry.id) latestHistoryId = String(entry.id);
      if (ids.size >= maxMessages) return result({ ids: [...ids], latestHistoryId, expired: false, hasMore: entryIndex < entries.length - 1 || Boolean(response.nextPageToken) });
    }
    if (!response.nextPageToken) {
      if (!response.history?.length && response.historyId !== undefined) latestHistoryId = String(response.historyId);
      break;
    }
    pageToken = response.nextPageToken;
  }
  return result({ ids: [...ids], latestHistoryId, expired: false, hasMore: false });
}
async function collectGmailReconciliationPage(
  accessToken: string,
  reconciliation: GmailReconciliation,
  maxMessages: number
): Promise<{ ids: string[]; nextPageToken?: string }> {
  const params = new URLSearchParams({
    q: `after:${reconciliation.cutoffAt.slice(0, 10).replaceAll("-", "/")}`,
    maxResults: String(maxMessages),
    includeSpamTrash: "true"
  });
  if (reconciliation.pageToken) params.set("pageToken", reconciliation.pageToken);
  const response = await gmailFetch<GmailListResponse<{ id?: string }>>(
    accessToken,
    `/messages?${params.toString()}`
  );
  return {
    ids: (response.messages ?? []).flatMap((message) => message.id ? [message.id] : []),
    nextPageToken: response.nextPageToken
  };
}
async function collectGmailSentLearningBackfillPage(
  accessToken: string,
  backfill: GmailSentLearningBackfill,
  maxMessages: number
): Promise<{ ids: string[]; nextPageToken?: string }> {
  const params = new URLSearchParams({
    q: `in:sent after:${backfill.cutoffAt.slice(0, 10).replaceAll("-", "/")}`,
    maxResults: String(maxMessages)
  });
  if (backfill.pageToken) params.set("pageToken", backfill.pageToken);
  const response = await gmailFetch<GmailListResponse<{ id?: string }>>(
    accessToken,
    `/messages?${params.toString()}`
  );
  return {
    ids: (response.messages ?? []).flatMap((message) => message.id ? [message.id] : []),
    nextPageToken: response.nextPageToken
  };
}
function activeGmailSentLearningBackfill(connector: GmailEmailConnectorRow): GmailSentLearningBackfill | null {
  if (!connector.gmail_sent_learning_backfill_started_at || !connector.gmail_sent_learning_backfill_cutoff_at) return null;
  return {
    startedAt: connector.gmail_sent_learning_backfill_started_at,
    cutoffAt: connector.gmail_sent_learning_backfill_cutoff_at,
    pageToken: connector.gmail_sent_learning_backfill_page_token ?? undefined
  };
}
async function saveGmailSentLearningBackfill(
  userId: string,
  backfill: GmailSentLearningBackfill,
  nextPageToken: string | undefined
) {
  const supabase = createSupabaseAdmin();
  const { error } = await (supabase.from("email_connectors") as any)
    .update({
      gmail_sent_learning_backfill_started_at: backfill.startedAt,
      gmail_sent_learning_backfill_cutoff_at: backfill.cutoffAt,
      gmail_sent_learning_backfill_page_token: nextPageToken ?? null,
      updated_at: new Date().toISOString()
    })
    .eq("user_id", userId)
    .eq("provider", "gmail");
  if (error) throw new Error(error.message);
}
async function completeGmailSentLearningBackfill(userId: string) {
  const supabase = createSupabaseAdmin();
  const { error } = await (supabase.from("email_connectors") as any)
    .update({
      gmail_sent_learning_backfill_started_at: null,
      gmail_sent_learning_backfill_cutoff_at: null,
      gmail_sent_learning_backfill_page_token: null,
      updated_at: new Date().toISOString()
    })
    .eq("user_id", userId)
    .eq("provider", "gmail");
  if (error) throw new Error(error.message);
}
function activeGmailReconciliation(connector: GmailEmailConnectorRow): GmailReconciliation | null {
  if (!connector.gmail_reconciliation_started_at || !connector.gmail_reconciliation_cutoff_at || !connector.gmail_reconciliation_history_id) {
    return null;
  }
  return {
    cutoffAt: connector.gmail_reconciliation_cutoff_at,
    startedAt: connector.gmail_reconciliation_started_at,
    historyId: connector.gmail_reconciliation_history_id,
    pageToken: connector.gmail_reconciliation_page_token ?? undefined
  };
}
async function saveGmailReconciliation(
  userId: string,
  reconciliation: GmailReconciliation,
  nextPageToken: string | undefined,
  historyId?: string
) {
  const supabase = createSupabaseAdmin();
  const { error } = await supabase
    .from("email_connectors")
    .update({
      gmail_reconciliation_started_at: reconciliation.startedAt,
      gmail_reconciliation_cutoff_at: reconciliation.cutoffAt,
      gmail_reconciliation_page_token: nextPageToken ?? null,
      gmail_reconciliation_history_id: reconciliation.historyId,
      ...(historyId ? { gmail_history_id: historyId } : {}),
      updated_at: new Date().toISOString()
    })
    .eq("user_id", userId)
    .eq("provider", "gmail");
  if (error) throw new Error(error.message);
}
type GmailFreshInputs = { connector: GmailEmailConnectorRow; routeKey: string };
type GmailFreshClaim = ({ state: "claimed" } & GmailFreshInputs)
  | { state: "busy" | "disabled" | "no_route" | "no_credential" };
async function claimFreshGmailSync(userId: string, leaseToken: string): Promise<GmailFreshClaim | null> {
  const { data, error } = await createSupabaseAdmin().rpc("om_claim_gmail_fresh_sync", {
    p_user_id: userId, p_lease_token: leaseToken,
    p_multi: process.env.ALBARQUE_MULTI_ACCOUNT_EMAIL === "true"
  });
  // Allow the web worker to roll out ahead of the additive RPC or its schema-cache reload.
  if (error?.code === "PGRST202") return null;
  if (error) throw new Error(error.message);
  return data as GmailFreshClaim;
}
async function claimGmailSync(userId: string, leaseToken: string): Promise<boolean> {
  const supabase = createSupabaseAdmin();
  const { data, error } = await supabase.rpc("om_claim_gmail_sync", {
    p_user_id: userId,
    p_lease_token: leaseToken,
    p_lease_seconds: 300
  });
  if (error) throw new Error(error.message);
  return data === true;
}
async function releaseGmailSync(userId: string, leaseToken: string): Promise<void> {
  const supabase = createSupabaseAdmin();
  const { error } = await supabase.rpc("om_release_gmail_sync", {
    p_user_id: userId,
    p_lease_token: leaseToken
  });
  if (error) console.error("[gmail-inbound] failed to release sync lease:", error.message);
}
export async function markGmailPushPending(userId: string): Promise<void> {
  const { error } = await createSupabaseAdmin()
    .from("email_connectors")
    .update({ gmail_push_pending_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq("user_id", userId)
    .eq("provider", "gmail");
  if (error) throw new Error(error.message);
}
async function readGmailPushPendingAt(userId: string): Promise<string | null> {
  const { data, error } = await createSupabaseAdmin()
    .from("email_connectors")
    .select("gmail_push_pending_at")
    .eq("user_id", userId)
    .eq("provider", "gmail")
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as { gmail_push_pending_at?: string | null } | null)?.gmail_push_pending_at ?? null;
}
async function clearGmailPushPending(userId: string, observedAt: string): Promise<void> {
  const { error } = await createSupabaseAdmin()
    .from("email_connectors")
    .update({ gmail_push_pending_at: null, updated_at: new Date().toISOString() })
    .eq("user_id", userId)
    .eq("provider", "gmail")
    .lte("gmail_push_pending_at", observedAt);
  if (error) throw new Error(error.message);
}
async function fetchMessage(accessToken: string, id: string): Promise<GmailMessage> {
  return gmailFetch<GmailMessage>(accessToken, `/messages/${encodeURIComponent(id)}?format=full`);
}
async function getCurrentHistoryId(accessToken: string): Promise<string | undefined> {
  type Profile = { historyId?: string | number };
  const profile = await gmailFetch<Profile>(accessToken, "/profile");
  return profile.historyId !== undefined ? String(profile.historyId) : undefined;
}
async function recordGmailSyncAttempt(userId: string) {
  const { error } = await createSupabaseAdmin()
    .from("email_connectors")
    .update({
      gmail_last_sync_attempt_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    })
    .eq("user_id", userId)
    .eq("provider", "gmail");
  if (error) throw new Error(error.message);
}
async function recordGmailSyncSuccess(userId: string) {
  const { error } = await createSupabaseAdmin()
    .from("email_connectors")
    .update({
      gmail_last_sync_at: new Date().toISOString(),
      gmail_last_sync_attempt_at: new Date().toISOString(),
      gmail_last_sync_error: null,
      gmail_sync_failure_count: 0,
      gmail_sync_retry_after: null,
      last_error: null,
      updated_at: new Date().toISOString()
    })
    .eq("user_id", userId)
    .eq("provider", "gmail");
  if (error) throw new Error(error.message);
}
async function recordTransientGmailSyncFailure(
  userId: string,
  connector: GmailEmailConnectorRow | null,
  errorCode = "gmail_sync_transient_failure"
) {
  const failureCount = Math.min((connector?.gmail_sync_failure_count ?? 0) + 1, GMAIL_RETRY_DELAYS_MS.length);
  const retryDelay = GMAIL_RETRY_DELAYS_MS[failureCount - 1] ?? GMAIL_RETRY_DELAYS_MS.at(-1)!;
  const { error } = await createSupabaseAdmin()
    .from("email_connectors")
    .update({
      gmail_last_sync_attempt_at: new Date().toISOString(),
      gmail_last_sync_error: errorCode,
      gmail_sync_failure_count: failureCount,
      gmail_sync_retry_after: new Date(Date.now() + retryDelay).toISOString(),
      last_error: errorCode,
      updated_at: new Date().toISOString()
    })
    .eq("user_id", userId)
    .eq("provider", "gmail");
  if (error) console.error("[gmail-inbound] failed to persist sync failure:", error.message);
}
function recordSyncMeta(userId: string, historyId: string | undefined) {
  const supabase = createSupabaseAdmin();
  return supabase
    .from("email_connectors")
    .update({
      gmail_history_id: historyId ?? undefined,
      gmail_last_sync_at: new Date().toISOString(),
      gmail_last_sync_attempt_at: new Date().toISOString(),
      gmail_last_sync_error: null,
      gmail_sync_failure_count: 0,
      gmail_sync_retry_after: null,
      last_error: null,
      updated_at: new Date().toISOString(),
      gmail_reconciliation_started_at: null,
      gmail_reconciliation_cutoff_at: null,
      gmail_reconciliation_page_token: null,
      gmail_reconciliation_history_id: null,
    })
    .eq("user_id", userId)
    .eq("provider", "gmail")
    .then(({ error }) => {
      if (error) {
        console.error("[gmail-inbound] failed to persist sync metadata:", error.message);
      }
    });
}
function recordIncrementalSyncMeta(userId: string, historyId: string | undefined) {
  const supabase = createSupabaseAdmin();
  return supabase
    .from("email_connectors")
    .update({
      gmail_history_id: historyId ?? undefined,
      gmail_last_sync_at: new Date().toISOString(),
      gmail_last_sync_attempt_at: new Date().toISOString(),
      gmail_last_sync_error: null,
      gmail_sync_failure_count: 0,
      gmail_sync_retry_after: null,
      last_error: null,
      updated_at: new Date().toISOString()
    })
    .eq("user_id", userId)
    .eq("provider", "gmail")
    .then(({ error }) => {
      if (error) {
        console.error("[gmail-inbound] failed to persist incremental sync metadata:", error.message);
      }
    });
}
export async function syncGmailInboundForUser(userId: string, options: GmailInboundSyncOptions = {}): Promise<GmailSyncResult> {
  const leaseToken = randomUUID();
  const fresh = options.freshOnly ? await claimFreshGmailSync(userId, leaseToken) : null;
  if (fresh && fresh.state !== "claimed") {
    if (fresh.state === "busy") throw new GmailSyncBusyError();
    if (fresh.state === "disabled") throw new Error("Enable this email account before continuing.");
    return { userId, bootstrap: false, inspected: 0, imported: 0, duplicates: 0, skipped: 0, errors: 0, reason: fresh.state };
  }
  if (!fresh) {
    await assertLegacyMailEnabled(userId, "gmail");
    if (!await claimGmailSync(userId, leaseToken)) throw new GmailSyncBusyError();
  }
  try {
    if (!fresh) {
      await recordGmailSyncAttempt(userId);
      const initialPendingAt = await readGmailPushPendingAt(userId);
      if (initialPendingAt) await clearGmailPushPending(userId, initialPendingAt);
    }

    let historyBacklog = false;
    const runPass = async (passOptions: GmailInboundSyncOptions, inputs?: GmailFreshInputs) => {
      historyBacklog = false;
      return syncClaimedGmailInboundWithAccessTokenRecovery(userId, passOptions, (hasMore) => { historyBacklog = hasMore; }, inputs);
    };
    let result = await runPass(options, fresh ?? undefined);
    for (let pass = 0; pass < 2 && result.errors === 0; pass += 1) {
      const pendingAt = await readGmailPushPendingAt(userId);
      if (!pendingAt) break;
      await clearGmailPushPending(userId, pendingAt);
      result = await runPass({
        ...options,
        rescan: false,
        prioritizeIncremental: true
      });
    }
    // Queue bounded history continuation after draining external pushes, so it
    // does not recursively turn this invocation back into an unbounded scan.
    if (historyBacklog && result.errors === 0) await markGmailPushPending(userId);
    return result;
  } catch (error) {
    if (!(error instanceof GmailSyncReauthRequiredError)) {
      await recordTransientGmailSyncFailure(
        userId,
        await loadConnector(userId).catch(() => null),
        error instanceof GmailSyncTransientError ? error.syncErrorCode : undefined
      );
    }
    throw error;
  } finally {
    await releaseGmailSync(userId, leaseToken);
  }
}
async function syncClaimedGmailInboundWithAccessTokenRecovery(
  userId: string, options: GmailInboundSyncOptions, onHistoryBacklog: (hasMore: boolean) => void, inputs?: GmailFreshInputs
): Promise<GmailSyncResult> {
  try {
    return await syncClaimedGmailInboundForUser(userId, options, false, onHistoryBacklog, inputs);
  } catch (error) {
    if (!(error instanceof GmailSyncAccessTokenRejectedError)) throw error;
  }

  try {
    return await syncClaimedGmailInboundForUser(userId, options, true, onHistoryBacklog);
  } catch (error) {
    if (!(error instanceof GmailSyncAccessTokenRejectedError)) throw error;
    await flagReauth(userId, "gmail_oauth_read_scope_reauth_required");
    return { userId, bootstrap: false, inspected: 0, imported: 0, duplicates: 0, skipped: 0, errors: 1, reason: "reauth_required" };
  }
}
async function syncClaimedGmailInboundForUser(
  userId: string,
  options: GmailInboundSyncOptions = {},
  forceAccessTokenRefresh = false,
  onHistoryBacklog: (hasMore: boolean) => void,
  inputs?: GmailFreshInputs
): Promise<GmailSyncResult> {
  const connector = inputs?.connector ?? await loadConnector(userId);
  if (!connector) {
    return { userId, bootstrap: false, inspected: 0, imported: 0, duplicates: 0, skipped: 0, errors: 0, reason: "no_credential" };
  }
  if (connector.status !== "configured" || connector.auth_method !== "oauth") {
    return { userId, bootstrap: false, inspected: 0, imported: 0, duplicates: 0, skipped: 0, errors: 0, reason: "no_credential" };
  }
  const routeKey = inputs?.routeKey ?? await loadRouteKey(userId);
  if (!routeKey) {
    return { userId, bootstrap: false, inspected: 0, imported: 0, duplicates: 0, skipped: 0, errors: 0, reason: "no_route" };
  }

  let accessToken: string;
  try {
    accessToken = await (inputs ? readGmailAccessToken : getGmailAccessToken)(userId, connector, { forceRefresh: forceAccessTokenRefresh });
  } catch (error) {
    if (error instanceof GmailSyncReauthRequiredError) {
      await flagReauth(userId, "gmail_oauth_read_scope_reauth_required");
      return { userId, bootstrap: false, inspected: 0, imported: 0, duplicates: 0, skipped: 0, errors: 0, reason: "reauth_required" };
    }
    throw error;
  }

  const maxMessages = Math.min(Math.max(options.maxMessages ?? BOOTSTRAP_MAX_MESSAGES, 1), BOOTSTRAP_MAX_MESSAGES);
  try {
  let bootstrap = false;
  let reconciliation = options.rescan ? null : activeGmailReconciliation(connector);
  let reconciliationNextPageToken: string | undefined;
  const sentLearningBackfill = options.sentLearningBackfill ? activeGmailSentLearningBackfill(connector) : null;
  let sentLearningBackfillNextPageToken: string | undefined;
  let messageIds: string[] = [];
  let hasMoreIncremental = false;
  let latestHistoryId = connector.gmail_history_id ?? undefined;
  let existingHistoryId = connector.gmail_history_id;

  const beginReconciliation = async () => {
    const historyId = await getCurrentHistoryId(accessToken);
    if (!historyId) throw new Error("Gmail profile did not provide a history cursor.");
    reconciliation = {
      startedAt: new Date().toISOString(),
      cutoffAt: new Date(Date.now() - BOOTSTRAP_LOOKBACK_DAYS * 24 * 60 * 60 * 1000).toISOString(),
      historyId
    };
    // The snapshot is also the incremental baseline. Without this, mail that
    // arrives after page one is skipped by the reconciliation page token.
    existingHistoryId = historyId;
    latestHistoryId = historyId;
    await saveGmailReconciliation(userId, reconciliation, undefined, historyId);
  };

  if (options.rescan || !existingHistoryId) {
    bootstrap = true;
    await beginReconciliation();
  }

  if (existingHistoryId) {
    const collected = await collectIncrementalMessageIds(accessToken, existingHistoryId, maxMessages);
    if (collected.expired) {
      bootstrap = true;
      await beginReconciliation();
    } else {
      messageIds = collected.ids;
      hasMoreIncremental = collected.hasMore;
      latestHistoryId = collected.latestHistoryId ?? existingHistoryId;
      // Mail archived in Gmail is handled. Never fail the sync over it: the label
      // change is not seen again once the cursor moves, but the mail stays visible.
      if (collected.leftInbox.length) {
        try { await closeMailArchivedInGmail(userId, collected.leftInbox); }
        catch (error) { console.error("[gmail-inbound] archive sync failed:", error instanceof Error ? error.message : String(error)); }
      }
    }
  }

  // A push with a usable history cursor does not wait on a historical page.
  const deferReconciliation = Boolean(reconciliation && options.freshOnly && !bootstrap);
  if (reconciliation && !deferReconciliation) {
    bootstrap = true;
    const page = await collectGmailReconciliationPage(accessToken, reconciliation, maxMessages);
    messageIds = Array.from(new Set([...messageIds, ...page.ids]));
    reconciliationNextPageToken = page.nextPageToken;
  }

  if (sentLearningBackfill) {
    const page = await collectGmailSentLearningBackfillPage(accessToken, sentLearningBackfill, maxMessages);
    messageIds = Array.from(new Set([...messageIds, ...page.ids]));
    sentLearningBackfillNextPageToken = page.nextPageToken;
  }

  let imported = 0;
  let duplicates = 0;
  let errors = 0;
  let transientErrorCode: string | undefined;
  let skipped = 0;

  for (const id of messageIds) {
    try {
      let message: GmailMessage;
      try {
        message = await fetchMessage(accessToken, id);
      } catch (error) {
        // A history entry can outlive a deleted message. Keep stored mail intact
        // and allow the cursor to move past that permanent source absence.
        if (error instanceof GmailSyncTransientError && error.httpStatus === 404) {
          skipped += 1;
          continue;
        }
        throw error;
      }
      if (!message.payload) {
        continue;
      }
      const labels = message.labelIds ?? [];
      const direction = classifyMessageDirection(labels);
      if (direction === "skip") {
        skipped += 1;
        continue;
      }
      const fromHeader = headerValue(message.payload.headers, "From");
      const toHeader = headerValue(message.payload.headers, "To");
      const ccHeader = headerValue(message.payload.headers, "Cc");
      const bccHeader = headerValue(message.payload.headers, "Bcc");
      const subject = headerValue(message.payload.headers, "Subject") ?? "(no subject)";
      const fromAddress = fromHeader ? extractEmailAddress(fromHeader) || fromHeader : connector.from_email;

      const to = splitAddresses(toHeader);
      const cc = splitAddresses(ccHeader);
      const bcc = splitAddresses(bccHeader);

      const body = extractBody(message.payload);
      const { attachments, bytesByAttachmentId } = await enrichAttachmentPreviews(accessToken, message.id, body.attachments.slice(0, MAX_INBOUND_ATTACHMENTS));
      for (const inline of body.inlineCalendar.slice(0, MAX_INBOUND_ATTACHMENTS - attachments.length)) {
        attachments.push(inline.attachment);
        bytesByAttachmentId.set(inline.attachment.id, inline.bytes);
      }

      const receivedAt = message.internalDate ? new Date(Number(message.internalDate)).toISOString() : new Date().toISOString();

      const event = buildInboundEvent({
        message,
        fromEmail: fromAddress,
        to,
        cc,
        bcc,
        subject,
        body,
        attachments,
        receivedAt,
        gmailLabels: labels,
        gmailThreadId: message.threadId ?? null,
        direction
      });
      event.routeKey = routeKey;

      const result = await routeInboundEmail(event, {
        legacyGmailConnector: { id: connector.id, userId },
        attachmentBytesById: bytesByAttachmentId
      });
      if (result.excluded === "support_verification") {
        skipped += 1;
      } else if (result.duplicate) {
        duplicates += 1;
      } else {
        imported += 1;
      }
    } catch (error) {
      if (error instanceof GmailSyncReauthRequiredError) {
        await flagReauth(userId, "gmail_oauth_read_scope_reauth_required");
        return { userId, bootstrap, inspected: messageIds.length, imported, duplicates, errors: errors + 1, skipped, reason: "reauth_required" };
      }
      errors += 1;
      if (error instanceof GmailSyncTransientError) transientErrorCode = error.syncErrorCode;
      console.error("[gmail-inbound] message sync failed:", error instanceof Error ? error.message : String(error));
      if (error instanceof GmailSyncTransientError && error.syncErrorCode === "gmail_api_rate_limited") break;
    }
  }

  if (errors === 0) onHistoryBacklog(hasMoreIncremental);

  if (sentLearningBackfill) {
    if (errors > 0) {
      await saveGmailSentLearningBackfill(userId, sentLearningBackfill, sentLearningBackfill.pageToken);
    } else if (sentLearningBackfillNextPageToken) {
      await saveGmailSentLearningBackfill(userId, sentLearningBackfill, sentLearningBackfillNextPageToken);
    } else {
      await completeGmailSentLearningBackfill(userId);
    }
  }

  if (reconciliation && !deferReconciliation) {
    if (errors > 0) {
      await saveGmailReconciliation(userId, reconciliation, reconciliation.pageToken);
      await recordTransientGmailSyncFailure(userId, connector, transientErrorCode ?? "gmail_reconciliation_batch_failed");
      return {
        userId, bootstrap, inspected: messageIds.length, imported, duplicates, skipped, errors,
        historyId: latestHistoryId,
        reconciliation: { status: "in_progress", nextPageToken: reconciliation.pageToken }
      };
    }
    if (reconciliationNextPageToken) {
      await saveGmailReconciliation(userId, reconciliation, reconciliationNextPageToken, latestHistoryId);
      await recordGmailSyncSuccess(userId);
      return {
        userId, bootstrap, inspected: messageIds.length, imported, duplicates, skipped, errors,
        historyId: latestHistoryId,
        reconciliation: { status: "in_progress", nextPageToken: reconciliationNextPageToken }
      };
    }
    await recordSyncMeta(userId, latestHistoryId ?? reconciliation.historyId);
    return {
      userId, bootstrap, inspected: messageIds.length, imported, duplicates, skipped, errors,
      historyId: reconciliation.historyId,
      reconciliation: { status: "complete" }
    };
  }

  if (errors > 0) {
    await recordTransientGmailSyncFailure(userId, connector, transientErrorCode);
    return { userId, bootstrap, inspected: messageIds.length, imported, duplicates, skipped, errors, historyId: existingHistoryId ?? undefined };
  }
  const nextHistoryId = latestHistoryId ?? (await getCurrentHistoryId(accessToken));
  if (deferReconciliation && reconciliation) {
    await recordIncrementalSyncMeta(userId, nextHistoryId);
    return { userId, bootstrap, inspected: messageIds.length, imported, duplicates, skipped, errors, historyId: nextHistoryId,
      reconciliation: { status: "in_progress", nextPageToken: reconciliation.pageToken } };
  }
  await recordSyncMeta(userId, nextHistoryId);

  return { userId, bootstrap, inspected: messageIds.length, imported, duplicates, skipped, errors, historyId: nextHistoryId };
  } catch (error) {
    if (error instanceof GmailSyncReauthRequiredError) {
      await flagReauth(userId, "gmail_oauth_read_scope_reauth_required");
      return { userId, bootstrap: false, inspected: 0, imported: 0, duplicates: 0, skipped: 0, errors: 1, reason: "reauth_required" };
    }
    throw error;
  }

}
async function flagReauth(userId: string, reason: string) {
  const supabase = createSupabaseAdmin();
  const { error } = await supabase
    .from("email_connectors")
    .update({
      status: "verification_failed",
      last_error: reason,
      gmail_last_sync_error: reason,
      gmail_last_sync_attempt_at: new Date().toISOString(),
      gmail_sync_retry_after: null,
      updated_at: new Date().toISOString()
    })
    .eq("user_id", userId)
    .eq("provider", "gmail");
  if (error) {
    console.error("[gmail-inbound] failed to flag reauth:", error.message);
  }
}
