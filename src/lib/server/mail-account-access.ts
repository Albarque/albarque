import { decryptSecret } from "./secret-crypto";
type ReadOnlyCredentials = { readOnly?: boolean; scopes?: string };
/**
 * An Outlook account connected with Mail.Read only. The choice is kept with the
 * encrypted credentials, so it needs no schema change and survives a reconnect
 * that keeps it. A grant without Mail.Send counts too, whatever was chosen.
 */
export function mailAccountReadOnly(account: { transport: string; encrypted_credentials?: string | null }) {
  if (account.transport !== "graph" || !account.encrypted_credentials) return false;
  try {
    return credentialsReadOnly(JSON.parse(decryptSecret(account.encrypted_credentials)) as ReadOnlyCredentials);
  } catch {
    return false;
  }
}
export function credentialsReadOnly(credentials: ReadOnlyCredentials) {
  if (credentials.readOnly === true) return true;
  return typeof credentials.scopes === "string" && credentials.scopes.trim() !== "" && !/(^|[\s/])Mail\.Send(\.Shared)?(\s|$)/i.test(credentials.scopes);
}
