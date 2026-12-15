import type { MailSender } from "./email-senders";
type Identity = {
  id: string;
  account_id: string | null;
  profile_id: string;
  email: string;
  display_name: string;
  enabled: boolean;
  ownership_verified_at: string | null;
  preferred: boolean;
  accepted_revision: string | null;
};
type Profile = { id: string; enabled: boolean; verified_at: string | null; revision: string };
type Option = MailSender & { smtpIdentityId?: string; smtpPreferred?: boolean };
/** Effective readiness for the selected profile revision, independent of mailbox ownership. */
export function smtpSenderReadiness(
  identity: Pick<Identity, "enabled" | "ownership_verified_at" | "accepted_revision">,
  profile: Pick<Profile, "enabled" | "verified_at" | "revision"> | undefined,
) {
  const accepted = !!profile?.verified_at && identity.accepted_revision === profile.revision;
  const status = !profile?.enabled ? "server_disabled"
    : !profile.verified_at ? "server_unverified"
    : !identity.ownership_verified_at ? "address_unconfirmed"
    : !accepted ? "provider_pending"
    : identity.enabled ? "ready" : "disabled";
  return { status, accepted };
}
export function mergeSmtpSenderOptions(
  accountId: string | null, native: MailSender[], identities: readonly Identity[], profiles: readonly Profile[],
): Option[] {
  const options = new Map<string, Option>(native.map(sender => [sender.email.toLowerCase(), sender]));
  const byId = new Map(profiles.map(profile => [profile.id, profile]));
  for (const identity of identities) {
    if (identity.account_id !== accountId) continue;
    const email = identity.email.toLowerCase();
    if (!identity.preferred && options.get(email)?.verified) continue;
    const profile = byId.get(identity.profile_id);
    options.set(email, {
      email, displayName: identity.display_name, isPrimary: false, isDefault: false,
      smtpIdentityId: identity.id, smtpPreferred: identity.preferred,
      verified: smtpSenderReadiness(identity, profile).status === "ready",
    });
  }
  return [...options.values()];
}
export type ReplySenderSuggestion = {
  fromEmail: string | null;
  senders: string[];
  smtpIdentityId?: string;
  smtpIdentityIds?: Record<string,string>;
  warning?: string;
};
export function suggestReplySender(
  primary: string, options: Option[], recipientHints: string[], aliasDiscoveryFailed = false,
): ReplySenderSuggestion {
  const available = options.filter(option => option.verified);
  const result = {
    senders: available.map(option => option.email),
    smtpIdentityIds: Object.fromEntries(available.flatMap(option =>
      option.smtpIdentityId ? [[option.email.toLowerCase(), option.smtpIdentityId]] : [])),
  };
  const recipients = new Set(recipientHints.map(email => email.toLowerCase()));
  // Forwarders often add the primary delivery address alongside the original branded recipient.
  const matches = options.filter(option => !option.isPrimary && recipients.has(option.email.toLowerCase()));
  if (matches.length > 1) return { ...result, fromEmail: null, warning: "Multiple sender addresses match. Choose a sender." };
  const chosen = matches[0] ?? options.find(option => option.email.toLowerCase() === primary.toLowerCase());
  // A missing Gmail alias list cannot prove that an SMTP address is the only transport.
  // Keep verified SMTP choices available for explicit selection during a Gmail outage.
  if (aliasDiscoveryFailed && chosen?.smtpIdentityId && !chosen.smtpPreferred) {
    return { ...result, fromEmail: null, warning: "Gmail aliases could not be verified. Choose a sender and transport." };
  }
  if (!chosen?.verified || (aliasDiscoveryFailed && !matches.length)) {
    return { ...result, fromEmail: null, warning: "Could not verify the reply identity. Choose a sender." };
  }
  return { ...result, fromEmail: chosen.email, ...(chosen.smtpIdentityId && {smtpIdentityId: chosen.smtpIdentityId}) };
}
