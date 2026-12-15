type Env = Record<string, string | undefined>;
export type MailOAuthClient = { clientId: string; clientSecret?: string };
/**
 * The OAuth app used to sign in to Gmail or Outlook, or null when none is set
 * up. The hosted service is a confidential client with a secret for each
 * provider. The desktop app can't keep a secret: Microsoft registers it as a
 * public client and refuses a secret from one, so it signs in with PKCE alone.
 * Google's "Desktop app" clients still send their secret, which Google
 * documents as not confidential.
 */
export function mailOAuthClient(provider: "gmail" | "outlook", env: Env = process.env): MailOAuthClient | null {
  const google = provider === "gmail";
  const clientId = env[google ? "GOOGLE_CLIENT_ID" : "MICROSOFT_CLIENT_ID"]?.trim();
  if (!clientId) return null;
  if (!google && env.ALBARQUE_DESKTOP === "1") return { clientId };
  const clientSecret = env[google ? "GOOGLE_CLIENT_SECRET" : "MICROSOFT_CLIENT_SECRET"]?.trim();
  return clientSecret ? { clientId, clientSecret } : null;
}
/** Token request fields that identify the client. */
export function mailOAuthClientFields(client: MailOAuthClient): Record<string, string> {
  return client.clientSecret ? { client_id: client.clientId, client_secret: client.clientSecret } : { client_id: client.clientId };
}
