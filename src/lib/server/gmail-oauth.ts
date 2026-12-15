import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { EmailServiceConfigError, requireGoogleOAuthEnv, type EmailServerEnv } from "./email-config";
import { getAlbarqueAppOrigin, isProductionHost, normalizeHostname } from "@/lib/host-routing";
export const GMAIL_OAUTH_SCOPE = "openid email https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.modify";
const GMAIL_OAUTH_SCOPES = ["openid", "email", "https://www.googleapis.com/auth/gmail.send", "https://www.googleapis.com/auth/gmail.readonly", "https://www.googleapis.com/auth/gmail.modify"];
const GMAIL_OAUTH_CALLBACK_PATH = "/api/email/connectors/gmail/oauth/callback";
export const GMAIL_OAUTH_STATE_COOKIE = "om_gmail_oauth_state";
export const CALENDAR_OAUTH_STATE_COOKIE = "om_calendar_oauth_state";
export const PHOTOS_OAUTH_STATE_COOKIE = "om_photos_oauth_state";
export const GMAIL_OAUTH_REAUTH_ERROR = "gmail_oauth_reauth_required";
const GMAIL_OAUTH_READ_SCOPE_REAUTH_ERROR = "gmail_oauth_read_scope_reauth_required";
const GOOGLE_AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const GOOGLE_USERINFO_URL = "https://www.googleapis.com/oauth2/v2/userinfo";
const STATE_VERSION = "v1";
const STATE_MAX_AGE_MS = 10 * 60 * 1000;
export class GmailOAuthStateError extends Error {
  constructor(message = "Gmail OAuth state is invalid or expired.") {
    super(message);
    this.name = "GmailOAuthStateError";
  }
}
export class GmailOAuthExchangeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GmailOAuthExchangeError";
  }
}
export class GmailOAuthReauthRequiredError extends Error {
  constructor(message = "Gmail access was revoked. Reconnect your Google account.") {
    super(message);
    this.name = "GmailOAuthReauthRequiredError";
  }
}
export type GoogleOAuthPurpose = "email" | "calendar" | "photos";
/** Where a Google Photos sign-in returns: an extension page, such as /extensions/diary. */
export const PHOTOS_RETURN_PATH = /^\/extensions\/[a-z0-9-]{1,64}$/;
export type GmailOAuthStatePayload = {
  userId: string;
  purpose: GoogleOAuthPurpose;
  returnToSetup?: true;
  returnTo?: string;
  nonce: string;
  issuedAt: number;
};
export type GmailOAuthTokens = {
  accessToken: string;
  refreshToken: string;
  expiresInSeconds: number;
  scope: string;
};
export function createGmailOAuthState(userId: string, env: EmailServerEnv = process.env): string {
  return createGoogleOAuthState(userId, "email", env);
}
export function createGoogleOAuthState(
  userId: string,
  purpose: GoogleOAuthPurpose,
  env: EmailServerEnv = process.env,
  returnToSetup = false,
  returnTo?: string
): string {
  const payload: GmailOAuthStatePayload = {
    userId,
    purpose,
    ...(returnToSetup ? { returnToSetup: true } : {}),
    ...(returnTo && PHOTOS_RETURN_PATH.test(returnTo) ? { returnTo } : {}),
    nonce: randomUUID(),
    issuedAt: Date.now()
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return STATE_VERSION + "." + encoded + "." + signStatePayload(encoded, env);
}
export function verifyGmailOAuthState(state: string, env: EmailServerEnv = process.env): GmailOAuthStatePayload {
  const [version, encoded, signature] = state.split(".");

  if (version !== STATE_VERSION || !encoded || !signature) {
    throw new GmailOAuthStateError();
  }

  const expected = signStatePayload(encoded, env);
  const providedBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);

  if (providedBuffer.length !== expectedBuffer.length || !timingSafeEqual(providedBuffer, expectedBuffer)) {
    throw new GmailOAuthStateError();
  }

  let payload: GmailOAuthStatePayload;
  try {
    payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as GmailOAuthStatePayload;
  } catch {
    throw new GmailOAuthStateError();
  }

  if (
    !payload.userId ||
    !payload.nonce ||
    typeof payload.issuedAt !== "number" ||
    (payload.purpose !== "email" && payload.purpose !== "calendar" && payload.purpose !== "photos") ||
    (payload.returnTo !== undefined && !PHOTOS_RETURN_PATH.test(payload.returnTo))
  ) {
    throw new GmailOAuthStateError();
  }

  if (Date.now() - payload.issuedAt > STATE_MAX_AGE_MS) {
    throw new GmailOAuthStateError();
  }

  return payload;
}
export function gmailOAuthRedirectUri(origin: string) {
  return `${canonicalOAuthOrigin(origin)}${GMAIL_OAUTH_CALLBACK_PATH}`;
}
// Every production alias (apex, www, app) serves one deployment against one
// registered OAuth client, so the callback must always use the single canonical
// app origin. Preview and local hosts keep their own origin so their
// self-registered callbacks continue to work.
function canonicalOAuthOrigin(origin: string) {
  const trimmed = origin.replace(/\/+$/, "");
  try {
    const hostname = new URL(trimmed).hostname;
    if (isProductionHost(normalizeHostname(hostname))) return getAlbarqueAppOrigin();
  } catch {
    // Keep the origin as-is when it cannot be parsed.
  }
  return trimmed;
}
// State contains a fresh nonce. Derive an independent per-request verifier with
// the installation's secret, so neither the redirect nor a browser cookie carries it.
function googleCodeVerifier(state: string, env: EmailServerEnv) {
  return createHmac("sha256", readStateSigningKey(env)).update("google-pkce-v1\0").update(state).digest("base64url");
}
export function googleCodeChallenge(state: string, env: EmailServerEnv = process.env) {
  return createHash("sha256").update(googleCodeVerifier(state, env)).digest("base64url");
}
export function buildGmailOAuthAuthorizeUrl({
  clientId,
  redirectUri,
  state
}: {
  clientId: string;
  redirectUri: string;
  state: string;
}, env: EmailServerEnv = process.env) {
  const url = new URL(GOOGLE_AUTHORIZE_URL);
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", GMAIL_OAUTH_SCOPE);
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("code_challenge", googleCodeChallenge(state, env));
  return url.toString();
}
export async function exchangeGmailOAuthCode(
  { code, redirectUri, state }: { code: string; redirectUri: string; state: string },
  env: EmailServerEnv = process.env
): Promise<GmailOAuthTokens> {
  const { clientId, clientSecret } = requireGoogleOAuthEnv(env);
  const body = new URLSearchParams({
    code,
    code_verifier: googleCodeVerifier(state, env),
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: redirectUri,
    grant_type: "authorization_code"
  });
  const payload = await postGoogleTokenRequest(body);

  if (typeof payload.refresh_token !== "string" || !payload.refresh_token) {
    throw new GmailOAuthExchangeError("Google did not return a refresh token. Revoke Albarque access in your Google account and try again.");
  }

  return {
    accessToken: requireStringField(payload.access_token, "access_token"),
    refreshToken: payload.refresh_token,
    expiresInSeconds: typeof payload.expires_in === "number" ? payload.expires_in : 3600,
    scope: typeof payload.scope === "string" ? payload.scope : GMAIL_OAUTH_SCOPE
  };
}
export async function refreshGmailAccessToken(
  refreshToken: string,
  env: EmailServerEnv = process.env
): Promise<{ accessToken: string; expiresInSeconds: number }> {
  const { clientId, clientSecret } = requireGoogleOAuthEnv(env);
  const body = new URLSearchParams({
    refresh_token: refreshToken,
    client_id: clientId,
    client_secret: clientSecret,
    grant_type: "refresh_token"
  });

  let payload: Record<string, unknown>;
  try {
    payload = await postGoogleTokenRequest(body);
  } catch (error) {
    if (error instanceof GmailOAuthExchangeError && /invalid_grant/.test(error.message)) {
      throw new GmailOAuthReauthRequiredError();
    }
    throw error;
  }

  return {
    accessToken: requireStringField(payload.access_token, "access_token"),
    expiresInSeconds: typeof payload.expires_in === "number" ? payload.expires_in : 3600
  };
}
export async function fetchGmailProfileEmail(accessToken: string): Promise<string> {
  const response = await fetch(GOOGLE_USERINFO_URL, {
    headers: { authorization: `Bearer ${accessToken}` }
  });

  if (!response.ok) {
    throw new GmailOAuthExchangeError(`Could not read the Google account profile (HTTP ${response.status}).`);
  }

  const payload = (await response.json()) as { email?: unknown };

  if (typeof payload.email !== "string" || !payload.email) {
    throw new GmailOAuthExchangeError("Google did not return an email address for the authorized account.");
  }

  return payload.email;
}
export async function revokeGmailOAuthToken(token: string): Promise<void> {
  const response = await fetch(GOOGLE_REVOKE_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token })
  });

  if (!response.ok) {
    throw new GmailOAuthExchangeError(`Google token revocation failed (HTTP ${response.status}).`);
  }
}
async function postGoogleTokenRequest(body: URLSearchParams): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body
    });
  } catch (error) {
    throw new GmailOAuthExchangeError(`Could not reach Google OAuth: ${error instanceof Error ? error.message : String(error)}`);
  }

  const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;

  if (!response.ok) {
    const errorCode = typeof payload.error === "string" ? payload.error : `http_${response.status}`;
    const description = typeof payload.error_description === "string" ? payload.error_description : "Google OAuth request failed.";
    throw new GmailOAuthExchangeError(`${errorCode}: ${description}`);
  }

  return payload;
}
function requireStringField(value: unknown, field: string): string {
  if (typeof value !== "string" || !value) {
    throw new GmailOAuthExchangeError(`Google OAuth response is missing ${field}.`);
  }
  return value;
}
function signStatePayload(encodedPayload: string, env: EmailServerEnv) {
  return createHmac("sha256", readStateSigningKey(env)).update(encodedPayload).digest("base64url");
}
function readStateSigningKey(env: EmailServerEnv) {
  const raw = env.ALBARQUE_ENCRYPTION_KEY?.trim();

  if (!raw) {
    throw new EmailServiceConfigError("ALBARQUE_ENCRYPTION_KEY is required for Gmail OAuth state signing.");
  }

  return raw;
}
