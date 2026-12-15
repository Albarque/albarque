import type { SupabaseClient } from "@supabase/supabase-js";
import { decryptSecret, encryptSecret } from "./secret-crypto";
import { GmailOAuthReauthRequiredError, refreshGmailAccessToken, revokeGmailOAuthToken } from "./gmail-oauth";
import { createSupabaseAdmin } from "./supabase-admin";
export const GOOGLE_PHOTOS_PICKER_SCOPE = "https://www.googleapis.com/auth/photospicker.mediaitems.readonly";
const API = "https://photospicker.googleapis.com/v1";
/** Photos come down at most this size, which is plenty for a diary page and stays under the 10 MB media limit. */
const DOWNLOAD_SIZE = "=w2048-h2048";
export class GooglePhotosError extends Error {
  constructor(readonly code: "not_connected" | "reauth" | "failed", message: string = code) {
    super(message);
    this.name = "GooglePhotosError";
  }
}
export type GooglePhotosStatus = { connected: boolean; email?: string; reauthRequired: boolean };
type Fetch = typeof fetch;
type Db = Pick<SupabaseClient, "from">;
export async function upsertGooglePhotosConnector(userId: string, input: { email: string; refreshToken: string; accessToken: string; expiresInSeconds: number; scope: string }, db: Db = createSupabaseAdmin()) {
  const now = new Date().toISOString();
  const { error } = await db.from("photo_connectors").upsert({
    user_id: userId, provider: "google", encrypted_oauth_refresh_token: encryptSecret(input.refreshToken),
    encrypted_oauth_access_token: encryptSecret(input.accessToken), oauth_access_token_expires_at: new Date(Date.now() + input.expiresInSeconds * 1000).toISOString(),
    oauth_granted_email: input.email, oauth_scopes: input.scope, status: "configured", connected_at: now, updated_at: now,
  }, { onConflict: "user_id,provider" });
  if (error) throw new Error(error.message);
}
const hasPickerScope = (scopes: string | null | undefined) => (scopes ?? "").split(/\s+/).includes(GOOGLE_PHOTOS_PICKER_SCOPE);
export async function getGooglePhotosStatus(userId: string, db: Db = createSupabaseAdmin()): Promise<GooglePhotosStatus> {
  const { data, error } = await db.from("photo_connectors").select("oauth_granted_email,oauth_scopes,status").eq("user_id", userId).eq("provider", "google").maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return { connected: false, reauthRequired: false };
  const row = data as { oauth_granted_email: string; oauth_scopes: string; status: string };
  return { connected: row.status === "configured", email: row.oauth_granted_email, reauthRequired: row.status === "needs_reauth" || !hasPickerScope(row.oauth_scopes) };
}
export async function disconnectGooglePhotos(userId: string, db: Db = createSupabaseAdmin()) {
  const { data, error } = await db.from("photo_connectors").select("encrypted_oauth_refresh_token").eq("user_id", userId).eq("provider", "google").maybeSingle();
  if (error) throw new Error(error.message);
  const token = (data as { encrypted_oauth_refresh_token?: string } | null)?.encrypted_oauth_refresh_token;
  if (token) { try { await revokeGmailOAuthToken(decryptSecret(token)); } catch { /* deleting the tokens still disconnects */ } }
  const { error: deleteError } = await db.from("photo_connectors").delete().eq("user_id", userId).eq("provider", "google");
  if (deleteError) throw new Error(deleteError.message);
}
/** A working access token, refreshed when it is about to expire. */
export async function googlePhotosAccessToken(userId: string, db: Db = createSupabaseAdmin()) {
  const { data, error } = await db.from("photo_connectors")
    .select("encrypted_oauth_refresh_token,encrypted_oauth_access_token,oauth_access_token_expires_at,oauth_scopes,status")
    .eq("user_id", userId).eq("provider", "google").maybeSingle();
  if (error) throw new Error(error.message);
  const row = data as { encrypted_oauth_refresh_token: string; encrypted_oauth_access_token: string | null; oauth_access_token_expires_at: string | null; oauth_scopes: string; status: string } | null;
  if (!row) throw new GooglePhotosError("not_connected");
  if (row.status !== "configured" || !hasPickerScope(row.oauth_scopes)) throw new GooglePhotosError("reauth");
  const expires = row.oauth_access_token_expires_at ? Date.parse(row.oauth_access_token_expires_at) : 0;
  if (row.encrypted_oauth_access_token && expires - Date.now() > 60_000) return decryptSecret(row.encrypted_oauth_access_token);
  try {
    const fresh = await refreshGmailAccessToken(decryptSecret(row.encrypted_oauth_refresh_token));
    await db.from("photo_connectors").update({
      encrypted_oauth_access_token: encryptSecret(fresh.accessToken),
      oauth_access_token_expires_at: new Date(Date.now() + fresh.expiresInSeconds * 1000).toISOString(), updated_at: new Date().toISOString(),
    }).eq("user_id", userId).eq("provider", "google");
    return fresh.accessToken;
  } catch (cause) {
    if (cause instanceof GmailOAuthReauthRequiredError) {
      await db.from("photo_connectors").update({ status: "needs_reauth", updated_at: new Date().toISOString() }).eq("user_id", userId).eq("provider", "google");
      throw new GooglePhotosError("reauth");
    }
    throw cause;
  }
}
async function call<T>(token: string, path: string, init: RequestInit = {}, fetchImpl: Fetch = fetch): Promise<T> {
  const response = await fetchImpl(`${API}${path}`, { ...init, headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...init.headers } });
  if (response.status === 401) throw new GooglePhotosError("reauth");
  if (!response.ok) throw new GooglePhotosError("failed", `Google Photos request failed (HTTP ${response.status}).`);
  return (response.status === 204 ? {} : await response.json()) as T;
}
/** Google gives durations as "5s" or "1.5s". */
export function durationMs(value: unknown, fallback: number) {
  const match = typeof value === "string" ? /^(\d+(?:\.\d+)?)s$/.exec(value) : null;
  return match ? Math.round(Number(match[1]) * 1000) : fallback;
}
export type PickerSession = { id: string; pickerUri: string; pollMs: number; timeoutMs: number; expireTime: string | null; done: boolean };
function session(raw: Record<string, unknown>): PickerSession {
  const polling = (raw.pollingConfig ?? {}) as Record<string, unknown>;
  return {
    id: String(raw.id ?? ""), pickerUri: String(raw.pickerUri ?? ""),
    pollMs: Math.max(2000, durationMs(polling.pollInterval, 5000)), timeoutMs: durationMs(polling.timeoutIn, 30 * 60_000),
    expireTime: typeof raw.expireTime === "string" ? raw.expireTime : null, done: raw.mediaItemsSet === true,
  };
}
export async function createPickerSession(token: string, maxItems: number, fetchImpl: Fetch = fetch) {
  const raw = await call<Record<string, unknown>>(token, "/sessions", { method: "POST", body: JSON.stringify({ pickingConfig: { maxItemCount: String(Math.max(1, Math.min(maxItems, 2000))) } }) }, fetchImpl);
  return session(raw);
}
export async function getPickerSession(token: string, id: string, fetchImpl: Fetch = fetch) {
  return session(await call<Record<string, unknown>>(token, `/sessions/${encodeURIComponent(id)}`, {}, fetchImpl));
}
export async function deletePickerSession(token: string, id: string, fetchImpl: Fetch = fetch) {
  await call(token, `/sessions/${encodeURIComponent(id)}`, { method: "DELETE" }, fetchImpl).catch(() => undefined);
}
export type PickedPhoto = { id: string; baseUrl: string; mimeType: string; createTime: string | null };
/** The photos the user picked in a session (videos are left out: a diary page keeps photos). */
export async function listPickedPhotos(token: string, sessionId: string, fetchImpl: Fetch = fetch): Promise<{ photos: PickedPhoto[]; skipped: number }> {
  const photos: PickedPhoto[] = [];
  let skipped = 0, pageToken: string | undefined;
  for (let page = 0; page < 20; page++) {
    const query = new URLSearchParams({ sessionId, pageSize: "100", ...(pageToken ? { pageToken } : {}) });
    const body = await call<{ mediaItems?: Record<string, unknown>[]; nextPageToken?: string }>(token, `/mediaItems?${query}`, {}, fetchImpl);
    for (const item of body.mediaItems ?? []) {
      const file = (item.mediaFile ?? {}) as Record<string, unknown>;
      const mimeType = typeof file.mimeType === "string" ? file.mimeType : "";
      if (item.type !== "PHOTO" || typeof file.baseUrl !== "string" || !file.baseUrl.startsWith("https://")) { skipped++; continue; }
      photos.push({ id: String(item.id ?? ""), baseUrl: file.baseUrl, mimeType, createTime: typeof item.createTime === "string" ? item.createTime : null });
    }
    pageToken = body.nextPageToken;
    if (!pageToken) break;
  }
  return { photos, skipped };
}
/** One picked photo's bytes, sized down by Google. Only Google's own photo hosts are fetched. */
export async function downloadPickedPhoto(token: string, photo: PickedPhoto, fetchImpl: Fetch = fetch) {
  const url = new URL(photo.baseUrl);
  if (url.protocol !== "https:" || !/(^|\.)googleusercontent\.com$/.test(url.hostname)) throw new GooglePhotosError("failed", "Unexpected photo host.");
  const response = await fetchImpl(`${photo.baseUrl}${DOWNLOAD_SIZE}`, { headers: { authorization: `Bearer ${token}` } });
  if (response.status === 401) throw new GooglePhotosError("reauth");
  if (!response.ok) throw new GooglePhotosError("failed", `Could not download a photo (HTTP ${response.status}).`);
  return new Uint8Array(await response.arrayBuffer());
}
