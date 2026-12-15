import { assertLegacyMailEnabled } from "./legacy-mail-account-policy";
import { GmailOAuthReauthRequiredError, refreshGmailAccessToken } from "./gmail-oauth";
import { decryptSecret, encryptSecret } from "./secret-crypto";
import { createSupabaseAdmin } from "./supabase-admin";
const GMAIL_API_BASE = "https://gmail.googleapis.com/gmail/v1/users/me";
const BATCH_THRESHOLD = 5;
const RETRY_AFTER_SECONDS_HEADER = "Retry-After";
export type GmailActionType =
  | "star"
  | "unstar"
  | "mark_read"
  | "mark_unread"
  | "archive"
  | "restore"
  | "trash"
  | "spam"
  | "unspam"
  | "permanent_delete";
export type GmailActionResult = {
  successful: string[];
  failed: Array<{ gmailMessageId: string; error: string }>;
};
type EmailConnectorRow = {
  user_id: string;
  auth_method?: "smtp" | "oauth";
  encrypted_oauth_refresh_token?: string | null;
  encrypted_oauth_access_token?: string | null;
  oauth_access_token_expires_at?: string | null;
  oauth_scopes?: string | null;
  gmail_sync_actions_back?: boolean;
  status: string;
};
export class GmailActionPermissionError extends Error {
  constructor(message = "Gmail sync-to-Gmail is disabled. Enable it in Settings > Email connector.") {
    super(message);
    this.name = "GmailActionPermissionError";
  }
}
export class GmailActionReauthRequiredError extends Error {
  constructor() {
    super("Gmail access no longer authorizes mutations. Reconnect with Google.");
    this.name = "GmailActionReauthRequiredError";
  }
}
const ACTION_LABEL_PLAN: Record<
  Exclude<GmailActionType, "permanent_delete">,
  { addLabels: string[]; removeLabels: string[] }
> = {
  star: { addLabels: ["STARRED"], removeLabels: [] },
  unstar: { addLabels: [], removeLabels: ["STARRED"] },
  mark_read: { addLabels: [], removeLabels: ["UNREAD"] },
  mark_unread: { addLabels: ["UNREAD"], removeLabels: [] },
  archive: { addLabels: [], removeLabels: ["INBOX"] },
  restore: { addLabels: ["INBOX"], removeLabels: ["TRASH"] },
  trash: { addLabels: ["TRASH"], removeLabels: [] },
  spam: { addLabels: ["SPAM"], removeLabels: [] },
  unspam: { addLabels: [], removeLabels: ["SPAM"] }
};
async function loadConnectorForActions(userId: string): Promise<EmailConnectorRow | null> {
  const supabase = createSupabaseAdmin();
  const { data, error } = await supabase
    .from("email_connectors")
    .select("*")
    .eq("user_id", userId)
    .eq("provider", "gmail")
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data as EmailConnectorRow | null;
}
export async function isGmailActionSyncEnabled(userId: string): Promise<boolean> {
  const connector = await loadConnectorForActions(userId);
  return connector?.gmail_sync_actions_back === true;
}
async function requireConnectorAuthorizedForActions(userId: string): Promise<EmailConnectorRow> {
  await assertLegacyMailEnabled(userId, "gmail");
  const connector = await loadConnectorForActions(userId);
  if (!connector) throw new GmailActionPermissionError();
  if (connector.status !== "configured") throw new GmailActionPermissionError();
  if (connector.auth_method !== "oauth") throw new GmailActionPermissionError();
  if (!connector.gmail_sync_actions_back) throw new GmailActionPermissionError();
  if (!connector.oauth_scopes || !connector.oauth_scopes.includes("gmail.modify")) {
    throw new GmailActionReauthRequiredError();
  }
  return connector;
}
async function getValidAccessToken(userId: string, connector: EmailConnectorRow): Promise<string> {
  if (!connector.encrypted_oauth_refresh_token) {
    throw new GmailActionReauthRequiredError();
  }
  if (connector.encrypted_oauth_access_token && connector.oauth_access_token_expires_at) {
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
      throw new GmailActionReauthRequiredError();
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
type GmailModifyResponse = {
  id?: string;
  threadId?: string;
  labelIds?: string[];
};
async function fetchLabelsForMessage(accessToken: string, gmailMessageId: string): Promise<string[]> {
  const response = await fetch(
    `${GMAIL_API_BASE}/messages/${encodeURIComponent(gmailMessageId)}?format=metadata&fields=labelIds`,
    { headers: { authorization: `Bearer ${accessToken}` } }
  );
  if (!response.ok) {
    return [];
  }
  const payload = (await response.json()) as GmailModifyResponse;
  return Array.isArray(payload.labelIds) ? payload.labelIds : [];
}
async function writeAuditRows(
  userId: string,
  entries: Array<{
    emailMessageId: string | null;
    gmailMessageId: string;
    actionType: GmailActionType;
    labelsBefore: string[];
    labelsAfter: string[];
    status: "success" | "failed";
    error?: string;
  }>
) {
  if (entries.length === 0) return;
  const supabase = createSupabaseAdmin();
  const rows = entries.map((entry) => ({
    user_id: userId,
    email_message_id: entry.emailMessageId,
    gmail_message_id: entry.gmailMessageId,
    action_type: entry.actionType,
    labels_before: entry.labelsBefore,
    labels_after: entry.labelsAfter,
    status: entry.status,
    error: entry.error ?? null,
    actor_user_id: userId
  }));
  const { error } = await supabase.from("email_message_actions").insert(rows);
  if (error) {
    console.error("[gmail-actions] audit insert failed:", error.message);
  }
}
function gmailApiErrorMessage(status: number): string {
  if (status === 401 || status === 403) return "Reconnect with Google to continue.";
  if (status === 404) return "Message not found in Gmail (already removed?).";
  if (status === 429) return "Gmail rate-limited the request.";
  return `Gmail API responded with HTTP ${status}.`;
}
async function gapiCall(
  accessToken: string,
  path: string,
  init: RequestInit,
  retryAfterBudget = 1
): Promise<Response> {
  const response = await fetch(`${GMAIL_API_BASE}${path}`, {
    ...init,
    headers: {
      ...(init.headers ?? {}),
      authorization: `Bearer ${accessToken}`
    }
  });

  if (response.status === 429 && retryAfterBudget > 0) {
    const header = response.headers.get(RETRY_AFTER_SECONDS_HEADER);
    const retryAfterMs = header ? Math.max(500, Number.parseInt(header, 10) * 1000) : 1000;
    await new Promise((resolve) => setTimeout(resolve, Math.min(retryAfterMs, 5000)));
    return gapiCall(accessToken, path, init, retryAfterBudget - 1);
  }

  return response;
}
export type GmailMutationTarget = {
  emailMessageId: string | null;
  gmailMessageId: string;
};
async function fetchLabelsInParallel(
  accessToken: string,
  targets: GmailMutationTarget[]
): Promise<Map<string, string[]>> {
  const labels = new Map<string, string[]>();
  await Promise.all(
    targets.map(async (target) => {
      labels.set(target.gmailMessageId, await fetchLabelsForMessage(accessToken, target.gmailMessageId));
    })
  );
  return labels;
}
export async function applyGmailLabelMutation(
  userId: string,
  actionType: Exclude<GmailActionType, "permanent_delete">,
  targets: GmailMutationTarget[]
): Promise<GmailActionResult> {
  if (targets.length === 0) return { successful: [], failed: [] };
  const connector = await requireConnectorAuthorizedForActions(userId);
  const accessToken = await getValidAccessToken(userId, connector);
  const plan = ACTION_LABEL_PLAN[actionType];

  const labelsBefore = await fetchLabelsInParallel(accessToken, targets);
  const uniqueIds = Array.from(new Set(targets.map((t) => t.gmailMessageId)));

  const successful: string[] = [];
  const failed: Array<{ gmailMessageId: string; error: string }> = [];

  if (uniqueIds.length >= BATCH_THRESHOLD) {
    const response = await gapiCall(accessToken, "/messages/batchModify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ids: uniqueIds,
        addLabelIds: plan.addLabels,
        removeLabelIds: plan.removeLabels
      })
    });
    if (!response.ok) {
      const error = gmailApiErrorMessage(response.status);
      for (const id of uniqueIds) {
        failed.push({ gmailMessageId: id, error });
      }
    } else {
      for (const id of uniqueIds) successful.push(id);
    }
  } else {
    for (const id of uniqueIds) {
      const response = await gapiCall(accessToken, `/messages/${encodeURIComponent(id)}/modify`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          addLabelIds: plan.addLabels,
          removeLabelIds: plan.removeLabels
        })
      });
      if (response.ok) {
        successful.push(id);
      } else {
        failed.push({ gmailMessageId: id, error: gmailApiErrorMessage(response.status) });
      }
    }
  }

  const labelsAfter = new Map<string, string[]>();
  for (const id of uniqueIds) {
    const before = labelsBefore.get(id) ?? [];
    const next = new Set(before);
    for (const label of plan.addLabels) next.add(label);
    for (const label of plan.removeLabels) next.delete(label);
    labelsAfter.set(id, Array.from(next));
  }

  const emailMessageIdByGmailId = new Map<string, string | null>();
  for (const target of targets) {
    emailMessageIdByGmailId.set(target.gmailMessageId, target.emailMessageId);
  }

  await writeAuditRows(
    userId,
    uniqueIds.map((id) => {
      const status = successful.includes(id) ? "success" : "failed";
      const errorEntry = failed.find((entry) => entry.gmailMessageId === id);
      return {
        emailMessageId: emailMessageIdByGmailId.get(id) ?? null,
        gmailMessageId: id,
        actionType,
        labelsBefore: labelsBefore.get(id) ?? [],
        labelsAfter: labelsAfter.get(id) ?? [],
        status,
        error: status === "failed" ? errorEntry?.error : undefined
      };
    })
  );

  return { successful, failed };
}
export async function applyGmailPermanentDelete(
  userId: string,
  targets: GmailMutationTarget[]
): Promise<GmailActionResult> {
  if (targets.length === 0) return { successful: [], failed: [] };
  const connector = await requireConnectorAuthorizedForActions(userId);
  const accessToken = await getValidAccessToken(userId, connector);
  const labelsBefore = await fetchLabelsInParallel(accessToken, targets);
  const uniqueIds = Array.from(new Set(targets.map((t) => t.gmailMessageId)));

  const successful: string[] = [];
  const failed: Array<{ gmailMessageId: string; error: string }> = [];

  if (uniqueIds.length >= BATCH_THRESHOLD) {
    const response = await gapiCall(accessToken, "/messages/batchDelete", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ids: uniqueIds })
    });
    if (!response.ok) {
      const error = gmailApiErrorMessage(response.status);
      for (const id of uniqueIds) failed.push({ gmailMessageId: id, error });
    } else {
      for (const id of uniqueIds) successful.push(id);
    }
  } else {
    for (const id of uniqueIds) {
      const response = await gapiCall(accessToken, `/messages/${encodeURIComponent(id)}`, {
        method: "DELETE"
      });
      if (response.ok) {
        successful.push(id);
      } else {
        failed.push({ gmailMessageId: id, error: gmailApiErrorMessage(response.status) });
      }
    }
  }

  const emailMessageIdByGmailId = new Map<string, string | null>();
  for (const target of targets) {
    emailMessageIdByGmailId.set(target.gmailMessageId, target.emailMessageId);
  }

  await writeAuditRows(
    userId,
    uniqueIds.map((id) => {
      const status = successful.includes(id) ? "success" : "failed";
      const errorEntry = failed.find((entry) => entry.gmailMessageId === id);
      return {
        emailMessageId: emailMessageIdByGmailId.get(id) ?? null,
        gmailMessageId: id,
        actionType: "permanent_delete",
        labelsBefore: labelsBefore.get(id) ?? [],
        labelsAfter: [],
        status,
        error: status === "failed" ? errorEntry?.error : undefined
      };
    })
  );

  return { successful, failed };
}
export async function setGmailSyncActionsBack(userId: string, enabled: boolean) {
  const supabase = createSupabaseAdmin();
  const { error } = await supabase
    .from("email_connectors")
    .update({
      gmail_sync_actions_back: enabled,
      updated_at: new Date().toISOString()
    })
    .eq("user_id", userId)
    .eq("provider", "gmail");
  if (error) throw new Error(error.message);
}
