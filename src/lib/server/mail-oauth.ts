import { getAlbarqueAppOrigin } from "@/lib/host-routing";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { encryptSecret, decryptSecret } from "./secret-crypto";
import { GMAIL_OAUTH_SCOPE } from "./gmail-oauth";
import { MailAccountError, requireMailAccounts, saveMailAccount } from "./mail-accounts";
import type { MailProvider } from "@/lib/email-accounts";
import type { MailAccountConnectPreferences } from "./mail-accounts";
export type MailOAuthPreferences = MailAccountConnectPreferences & { readOnly?: boolean };
import { createMailOAuthContinuation } from "./mail-oauth-continuation";
import { mailOAuthClient, mailOAuthClientFields } from "./mail-oauth-client";
const CALLBACK = "/api/email/accounts/oauth/callback";
function validMailAddress(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(value.trim())
  );
}
type State = {
  userId: string;
  provider: "gmail" | "outlook";
  nonce: string;
  verifier: string;
  issuedAt: number;
  origin: string;
  accountId?: string;
  preferences?: MailOAuthPreferences;
};
export class MailOAuthError extends MailAccountError {
  constructor(
    readonly outcome:
      | "configuration_required"
      | "disabled"
      | "cancelled"
      | "admin_consent_required"
      | "session_expired"
      | "authorization_failed"
      | "identity_failed"
      | "address_required"
      | "account_save_failed"
      | "offline_access_required",
    status = 400,
  ) {
    super(
      outcome === "session_expired"
        ? "OAuth session expired."
        : "Email authorization could not be completed.",
      status,
    );
  }
}
export class MailOAuthAddressRequired extends MailOAuthError {
  constructor(readonly continuation: string) { super("address_required"); }
}
function config(provider: "gmail" | "outlook") {
  const google = provider === "gmail";
  const client = mailOAuthClient(provider);
  if (!client) throw new MailOAuthError("configuration_required", 503);
  return {
    google,
    client,
    authorize: google
      ? "https://accounts.google.com/o/oauth2/v2/auth"
      : "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    token: google
      ? "https://oauth2.googleapis.com/token"
      : "https://login.microsoftonline.com/common/oauth2/v2.0/token",
  };
}
function canonicalOrigin(requestOrigin: string) {
  const origin = new URL(getAlbarqueAppOrigin()).origin;
  if (
    requestOrigin !== origin &&
    !(
      process.env.NODE_ENV !== "production" &&
      /^http:\/\/localhost(:[0-9]+)?$/.test(requestOrigin)
    )
  )
    throw new MailAccountError("Use the configured application origin.");
  return requestOrigin;
}
export function beginMailOAuth(
  userId: string,
  provider: MailProvider,
  requestOrigin: string,
  accountId?: string,
  preferences?: MailOAuthPreferences,
) {
  try {
    requireMailAccounts(provider);
  } catch {
    throw new MailOAuthError("disabled", 503);
  }
  if (provider !== "gmail" && provider !== "outlook")
    throw new MailAccountError("This provider uses an authorization code.");
  const cfg = config(provider),
    origin = canonicalOrigin(requestOrigin);
  const state: State = {
    userId,
    provider,
    origin,
    accountId,
    preferences,
    nonce: randomBytes(32).toString("base64url"),
    verifier: randomBytes(48).toString("base64url"),
    issuedAt: Date.now(),
  };
  const url = new URL(cfg.authorize);
  url.search = new URLSearchParams({
    client_id: cfg.client.clientId,
    response_type: "code",
    redirect_uri: origin + CALLBACK,
    state: state.nonce,
    code_challenge: createHash("sha256")
      .update(state.verifier)
      .digest("base64url"),
    code_challenge_method: "S256",
    scope: cfg.google
      ? GMAIL_OAUTH_SCOPE
      : preferences?.readOnly
        ? "openid email offline_access User.Read Mail.Read"
        : "openid email offline_access User.Read Mail.ReadWrite Mail.Send",
    ...(cfg.google
      ? { access_type: "offline", prompt: "consent select_account" }
      : { prompt: "select_account" }),
  }).toString();
  return { url: url.toString(), cookie: encryptSecret(JSON.stringify(state)) };
}
export async function completeMailOAuth(
  userId: string,
  cookie: string,
  nonce: string,
  code: string,
  providerError?: { error: string; codes: string },
) {
  let state: State;
  try {
    state = JSON.parse(decryptSecret(cookie));
  } catch {
    throw new MailOAuthError("session_expired");
  }
  const a = Buffer.from(state.nonce ?? ""),
    b = Buffer.from(nonce);
  if (
    state.userId !== userId ||
    a.length !== b.length ||
    !timingSafeEqual(a, b) ||
    Date.now() - state.issuedAt > 600000 ||
    state.issuedAt > Date.now()
  )
    throw new MailOAuthError("session_expired");
  if (providerError) {
    // State was checked above; classify only Microsoft's documented admin-consent code.
    if (
      state.provider === "outlook" &&
      /(?:^|[\s,\[\]])90094(?:$|[\s,\[\]])/.test(providerError.codes)
    )
      throw new MailOAuthError("admin_consent_required");
    if (providerError.error === "access_denied")
      throw new MailOAuthError("cancelled");
    throw new MailOAuthError("authorization_failed");
  }
  requireMailAccounts(state.provider);
  const cfg = config(state.provider);
  const response = await fetch(cfg.token, {
    method: "POST",
    body: new URLSearchParams({
      ...mailOAuthClientFields(cfg.client),
      grant_type: "authorization_code",
      code,
      code_verifier: state.verifier,
      redirect_uri: state.origin + CALLBACK,
    }),
    signal: AbortSignal.timeout(20000),
  }).catch(() => {
    throw new MailOAuthError("authorization_failed");
  });
  if (!response.ok) {
    const failure = await response.json().catch(() => null);
    // Inspect only allowlisted fields. Never return or log provider descriptions.
    if (
      failure?.error === "invalid_client" ||
      failure?.error === "unauthorized_client"
    )
      throw new MailOAuthError("configuration_required", 503);
    if (!cfg.google) {
      if (
        Array.isArray(failure?.error_codes) &&
        failure.error_codes.includes(90094)
      )
        throw new MailOAuthError("admin_consent_required");
    }
    throw new MailOAuthError("authorization_failed");
  }
  const tokens = await response.json().catch(() => {
    throw new MailOAuthError("authorization_failed");
  });
  if (typeof tokens?.access_token !== "string" || !tokens.access_token)
    throw new MailOAuthError("authorization_failed");
  if (typeof tokens.refresh_token !== "string" || !tokens.refresh_token)
    throw new MailOAuthError("offline_access_required");
  const failIdentity = (): never => {
    throw new MailOAuthError("identity_failed");
  };
  const profileResponse = await fetch(
    cfg.google
      ? "https://www.googleapis.com/oauth2/v3/userinfo"
      : "https://graph.microsoft.com/v1.0/me?$select=id,mail,userPrincipalName,proxyAddresses,displayName",
    {
      headers: { authorization: `Bearer ${tokens.access_token}` },
      signal: AbortSignal.timeout(20000),
    },
  ).catch(() => failIdentity());
  if (!profileResponse.ok)
    failIdentity();
  const profile = await profileResponse
    .json()
    .catch(() => failIdentity());
  const credentials = {
    accessToken: tokens.access_token, refreshToken: tokens.refresh_token,
    expiresAt: Date.now() + tokens.expires_in * 1000,
    scopes: tokens.scope, subject: profile.sub ?? profile.id,
    // Kept with the credentials: sending is refused for this account until it reconnects with Mail.Send.
    ...(!cfg.google && state.preferences?.readOnly === true ? { readOnly: true } : {}),
  };
  let email = cfg.google
    ? profile?.email
    : [profile?.mail, profile?.userPrincipalName].find(validMailAddress);
  if (!cfg.google) {
    // Keep the stable Graph identity for account binding, including reconnects.
    if (typeof profile?.id !== "string" || !profile.id)
      failIdentity();
    if (!validMailAddress(email) && Array.isArray(profile.proxyAddresses)) {
      // Graph marks the mailbox's primary SMTP address with an uppercase prefix.
      // Never promote a secondary alias or choose between ambiguous primaries.
      const primary = profile.proxyAddresses.filter(
        (value: unknown): value is string =>
          typeof value === "string" && value.startsWith("SMTP:"),
      );
      if (primary.length === 1 && validMailAddress(primary[0].slice(5)))
        email = primary[0].slice(5).trim();
    }
    if (!validMailAddress(email)) {
      // Personal accounts can expose a phone identifier in Graph's mail/UPN.
      // Resolve email from Microsoft's authenticated UserInfo endpoint using the same opaque token.
      const infoResponse = await fetch(
        "https://graph.microsoft.com/oidc/userinfo",
        {
          headers: { authorization: `Bearer ${tokens.access_token}` },
          signal: AbortSignal.timeout(20000),
        },
      ).catch(() => failIdentity());
      if (!infoResponse.ok)
        failIdentity();
      const info = await infoResponse
        .json()
        .catch(() =>
          failIdentity(),
        );
      if (typeof info?.sub !== "string" || !info.sub)
        failIdentity();
      if (!validMailAddress(info?.email)) {
        const continuation = await createMailOAuthContinuation({
          userId, subject: profile.id, credentials, accountId: state.accountId, preferences: state.preferences,
        }).catch(() => { throw new MailOAuthError("account_save_failed"); });
        throw new MailOAuthAddressRequired(continuation);
      }
      email = info.email;
    }
  }
  if (
    !validMailAddress(email) ||
    (cfg.google && profile.email_verified !== true)
  )
    throw new MailOAuthError("identity_failed");
  email = email.trim();
  return saveMailAccount(
    userId,
    state.provider,
    email,
    credentials,
    state.accountId,
    state.preferences,
    // The provider's name for the person becomes the From name of a new account.
    ...(typeof profile?.name === "string" ? [profile.name] : typeof profile?.displayName === "string" ? [profile.displayName] : []),
  ).catch(() => {
    throw new MailOAuthError("account_save_failed");
  });
}
