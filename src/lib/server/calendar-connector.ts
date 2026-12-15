import { decryptSecret, encryptSecret } from "./secret-crypto";
import { GmailOAuthReauthRequiredError, refreshGmailAccessToken, revokeGmailOAuthToken } from "./gmail-oauth";
import { createSupabaseAdmin } from "./supabase-admin";
const GOOGLE_CALENDAR_SCOPES = [
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/calendar.calendars.readonly",
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly"
] as const;
export const GOOGLE_CALENDAR_SCOPE = GOOGLE_CALENDAR_SCOPES.join(" ");
const GOOGLE_TASKS_SCOPE = "https://www.googleapis.com/auth/tasks";
export const GOOGLE_CALENDAR_AND_TASKS_SCOPE = [GOOGLE_CALENDAR_SCOPE, GOOGLE_TASKS_SCOPE].join(" ");
export type CalendarConnectorStatus = {
  connected: boolean;
  email?: string;
  reauthRequired: boolean;
  proposalEventSyncEnabled: boolean;
};
type Row = {
  user_id: string;
  encrypted_oauth_refresh_token: string;
  encrypted_oauth_access_token?: string | null;
  oauth_access_token_expires_at?: string | null;
  oauth_granted_email: string;
  oauth_scopes: string;
  status: string;
  proposal_event_sync_enabled?: boolean | null;
};
export async function upsertGoogleCalendarConnector(userId: string, input: { email: string; refreshToken: string; accessToken: string; expiresInSeconds: number; scope: string }) {
  const { error } = await createSupabaseAdmin().from("calendar_connectors").upsert({
    user_id: userId, provider: "google", calendar_id: "primary", encrypted_oauth_refresh_token: encryptSecret(input.refreshToken),
    encrypted_oauth_access_token: encryptSecret(input.accessToken), oauth_access_token_expires_at: new Date(Date.now() + input.expiresInSeconds * 1000).toISOString(),
    oauth_granted_email: input.email, oauth_scopes: input.scope, status: "configured", connected_at: new Date().toISOString(), updated_at: new Date().toISOString()
  }, { onConflict: "user_id,provider" });
  if (error) throw new Error(error.message);
}
export async function getCalendarConnectorStatus(userId: string): Promise<CalendarConnectorStatus> {
  const { data, error } = await createSupabaseAdmin().from("calendar_connectors").select("oauth_granted_email,oauth_scopes,status,proposal_event_sync_enabled").eq("user_id", userId).eq("provider", "google").maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return { connected: false, reauthRequired: false, proposalEventSyncEnabled: true };
  return {
    connected: data.status === "configured",
    email: data.oauth_granted_email,
    reauthRequired: data.status === "needs_reauth" || !hasRequiredGoogleCalendarScopes(data.oauth_scopes),
    proposalEventSyncEnabled: data.proposal_event_sync_enabled ?? true
  };
}
export async function setGoogleCalendarProposalEventSync(userId: string, enabled: boolean): Promise<CalendarConnectorStatus> {
  const { data, error } = await createSupabaseAdmin()
    .from("calendar_connectors")
    .update({ proposal_event_sync_enabled: enabled, updated_at: new Date().toISOString() })
    .eq("user_id", userId)
    .eq("provider", "google")
    .select("oauth_granted_email,oauth_scopes,status,proposal_event_sync_enabled")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Connect Google Calendar before changing proposal event sync.");
  return {
    connected: data.status === "configured",
    email: data.oauth_granted_email,
    reauthRequired: data.status === "needs_reauth" || !hasRequiredGoogleCalendarScopes(data.oauth_scopes),
    proposalEventSyncEnabled: data.proposal_event_sync_enabled ?? true
  };
}
export async function disconnectGoogleCalendar(userId: string) {
  const db = createSupabaseAdmin();
  const { data, error } = await db.from("calendar_connectors").select("encrypted_oauth_refresh_token").eq("user_id", userId).eq("provider", "google").maybeSingle();
  if (error) throw new Error(error.message);
  if (data?.encrypted_oauth_refresh_token) { try { await revokeGmailOAuthToken(decryptSecret(data.encrypted_oauth_refresh_token)); } catch { /* local deletion still disconnects */ } }
  const { error: deleteError } = await db.from("calendar_connectors").delete().eq("user_id", userId).eq("provider", "google");
  if (deleteError) throw new Error(deleteError.message);
}
export async function getGoogleTasksAccessToken(userId: string) {
  const { data, error } = await createSupabaseAdmin().from("calendar_connectors").select("oauth_scopes,status").eq("user_id", userId).eq("provider", "google").maybeSingle();
  if (error) throw new Error(error.message);
  if (!data || data.status !== "configured" || !hasRequiredGoogleTasksScope(data.oauth_scopes)) return null;
  return getGoogleCalendarAccessToken(userId);
}
export async function getGoogleCalendarAccessToken(userId: string) {
  const db = createSupabaseAdmin();
  const { data, error } = await db.from("calendar_connectors").select("user_id,encrypted_oauth_refresh_token,encrypted_oauth_access_token,oauth_access_token_expires_at,oauth_granted_email,oauth_scopes,status").eq("user_id", userId).eq("provider", "google").maybeSingle();
  if (error) throw new Error(error.message);
  const row = data as Row | null;
  if (!row || row.status !== "configured" || !hasRequiredGoogleCalendarScopes(row.oauth_scopes)) return null;
  if (row.encrypted_oauth_access_token && row.oauth_access_token_expires_at && Date.parse(row.oauth_access_token_expires_at) - 60_000 > Date.now()) {
    try { return decryptSecret(row.encrypted_oauth_access_token); } catch { /* refresh below */ }
  }
  try {
    const refreshed = await refreshGmailAccessToken(decryptSecret(row.encrypted_oauth_refresh_token));
    const { error: updateError } = await db.from("calendar_connectors").update({ encrypted_oauth_access_token: encryptSecret(refreshed.accessToken), oauth_access_token_expires_at: new Date(Date.now() + refreshed.expiresInSeconds * 1000).toISOString(), updated_at: new Date().toISOString() }).eq("user_id", userId).eq("provider", "google");
    if (updateError) throw new Error(updateError.message);
    return refreshed.accessToken;
  } catch (error) {
    if (error instanceof GmailOAuthReauthRequiredError) { await db.from("calendar_connectors").update({ status: "needs_reauth", updated_at: new Date().toISOString() }).eq("user_id", userId).eq("provider", "google"); return null; }
    throw error;
  }
}
function hasRequiredGoogleTasksScope(scope: string | null | undefined) {
  return new Set((scope ?? "").split(/\s+/).filter(Boolean)).has(GOOGLE_TASKS_SCOPE);
}
function hasRequiredGoogleCalendarScopes(scope: string | null | undefined) {
  const grantedScopes = new Set((scope ?? "").split(/\s+/).filter(Boolean));
  return GOOGLE_CALENDAR_SCOPES.every((requiredScope) => grantedScopes.has(requiredScope));
}
