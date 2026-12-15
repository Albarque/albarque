import { apiGetOrNull, readApiJson } from "./client";
export type GmailSyncHealth = {
  status: "healthy" | "delayed" | "retrying" | "reauth_required" | "not_connected";
  lastSuccessfulSyncAt?: string;
  lastAttemptAt?: string;
  retryAt?: string;
  preferPush?: boolean;
};
/** Best-effort sync health read; returns `null` when unavailable. */
export async function getGmailSyncHealth(): Promise<GmailSyncHealth | null> {
  return apiGetOrNull<GmailSyncHealth>("/api/email/gmail-sync?health=true");
}
export type GmailSyncResult = {
  error?: string;
  busy?: boolean;
  retryAt?: string;
  retryAfterMs?: number;
  errors?: number;
  imported?: number;
  reason?: string;
  reconciliation?: {
    status?: "in_progress" | "complete";
    nextPageToken?: string;
  };
};
/**
 * Trigger a Gmail sync. Never throws for an HTTP error: returns the parsed
 * payload plus `ok` so the caller can keep its per-case toast flow.
 */
export async function requestGmailSync(
  options: { force?: boolean } = {},
): Promise<{ ok: boolean; payload: GmailSyncResult | null }> {
  const response = await fetch("/api/email/gmail-sync", {
    method: "POST",
    ...(options.force ? { headers: { "x-force-sync": "true" } } : {}),
  });
  const payload = (await response.json().catch(() => null)) as GmailSyncResult | null;
  return { ok: response.ok, payload };
}
/** Permanently delete messages via Gmail (empty trash / card delete). */
export async function permanentDeleteMessages(
  messageIds: string[],
  fallbackMessage: string,
): Promise<void> {
  const response = await fetch("/api/email/gmail-actions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ actionType: "permanent_delete", messageIds }),
  });
  await readApiJson(response, fallbackMessage);
}
