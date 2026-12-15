import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createSupabaseAdmin } from "./supabase-admin";
import { encryptSecret, decryptSecret } from "./secret-crypto";
import { requireMailAccounts, saveMailAccount, type MailAccountConnectPreferences, type MailCredentials } from "./mail-accounts";
export const MAIL_ADDRESS_COOKIE = "om_mail_address";
export const MAIL_ADDRESS_PATH = "/api/email/accounts/oauth/address";
export const MAIL_ADDRESS_TTL = 600;
type Continuation = {
  userId: string;
  subject: string;
  credentials: MailCredentials;
  accountId?: string;
  preferences?: MailAccountConnectPreferences;
  expiresAt: number;
};
export class MailAddressError extends Error {
  constructor(readonly code: "expired" | "invalid_address" | "verification_failed" | "unavailable") {
    super("Unable to finish connecting this mailbox.");
  }
}
function idFor(token: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new MailAddressError("expired");
  return createHash("sha256").update(token).digest("hex");
}
export async function createMailOAuthContinuation(input: Omit<Continuation, "expiresAt">) {
  const db = createSupabaseAdmin();
  const { error: cleanupError } = await db.from("email_oauth_continuations").delete().lt("expires_at", new Date().toISOString());
  if (cleanupError) throw new MailAddressError("unavailable");
  const token = randomBytes(32).toString("base64url");
  const expiresAt = Date.now() + MAIL_ADDRESS_TTL * 1000;
  const { error } = await db.from("email_oauth_continuations").insert({
    id: idFor(token), user_id: input.userId,
    encrypted_payload: encryptSecret(JSON.stringify({ ...input, expiresAt })),
    expires_at: new Date(expiresAt).toISOString(),
  });
  if (error) throw new MailAddressError("unavailable");
  return token;
}
export async function mailOAuthContinuationPending(userId: string, token: string) {
  if (!token) return false;
  let id: string;
  try { id = idFor(token); } catch { return false; }
  const db = createSupabaseAdmin();
  await db.from("email_oauth_continuations").delete().lt("expires_at", new Date().toISOString());
  const { data, error } = await db.from("email_oauth_continuations").select("id")
    .eq("id", id).eq("user_id", userId).gt("expires_at", new Date().toISOString()).lt("attempts", 5).maybeSingle();
  if (error) throw new MailAddressError("unavailable");
  return Boolean(data);
}
export async function cancelMailOAuthContinuation(userId: string, token: string) {
  if (!token) return;
  const db = createSupabaseAdmin(), id = idFor(token);
  const { data, error } = await db.from("email_oauth_continuations")
    .delete().eq("id", id).eq("user_id", userId).is("lease_id", null).select("id");
  if (error) throw new MailAddressError("unavailable");
  if (!data?.length) {
    const remaining = await db.from("email_oauth_continuations").select("id")
      .eq("id", id).eq("user_id", userId).maybeSingle();
    if (remaining.error || remaining.data) throw new MailAddressError("unavailable");
  }
}
export async function finishMailOAuthContinuation(userId: string, token: string, email: string) {
  requireMailAccounts("outlook");
  email = email.trim();
  if (email.length > 254 || !/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(email))
    throw new MailAddressError("invalid_address");
  const id = idFor(token), lease = randomUUID(), db = createSupabaseAdmin();
  const { data, error } = await db.rpc("om_claim_email_oauth_continuation", { p_user_id: userId, p_id: id, p_lease_id: lease });
  if (error) throw new MailAddressError("unavailable");
  if (!data?.[0]) throw new MailAddressError("expired");
  try {
    let pending: Continuation;
    try { pending = JSON.parse(decryptSecret(data[0].encrypted_payload)); }
    catch { throw new MailAddressError("expired"); }
    if (pending.userId !== userId || typeof pending.expiresAt !== "number" || !Number.isFinite(pending.expiresAt) || pending.expiresAt <= Date.now() || !pending.credentials || pending.credentials.subject !== pending.subject || !pending.subject || !pending.credentials.accessToken || !pending.credentials.refreshToken)
      throw new MailAddressError("expired");
    const response = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(email)}?$select=id`, {
      headers: { authorization: `Bearer ${pending.credentials.accessToken}` }, signal: AbortSignal.timeout(20000),
    }).catch(() => { throw new MailAddressError("verification_failed"); });
    const profile = response.ok ? await response.json().catch(() => null) : null;
    if (profile?.id !== pending.subject) throw new MailAddressError("verification_failed");
    // Consume the current, unexpired lease before saving. An older in-flight
    // request must never save after another request has reclaimed its session.
    const { data: consumed, error: consumedError } = await db.from("email_oauth_continuations").delete()
      .eq("id", id).eq("user_id", userId).eq("lease_id", lease)
      .gt("expires_at", new Date().toISOString()).gt("lease_until", new Date().toISOString()).select("id");
    if (consumedError) throw new MailAddressError("unavailable");
    if (consumed?.length !== 1) throw new MailAddressError("expired");
    return await saveMailAccount(userId, "outlook", email, pending.credentials, pending.accountId, pending.preferences);
  } finally {
    await db.from("email_oauth_continuations").update({ lease_id: null, lease_until: null })
      .eq("id", id).eq("user_id", userId).eq("lease_id", lease);
  }
}
