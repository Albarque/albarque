import type { EmailProvider } from "@/lib/types";
import { EmailServiceConfigError } from "./email-config";
import { getConnector } from "./email-connectors";
import { emailSendWorkflowError } from "./email-send-workflow";
import { EmailServiceConflictError, type EmailConnectorRow, type EmailSendClaimRow } from "./email-service-types";
import { assertLegacyMailEnabled } from "./legacy-mail-account-policy";
import { MailAccountReadOnlyError, connectorForAccount, loadMailAccount, mailAccountReadOnly } from "./mail-accounts";
import { OutboundSendFailure, type OutboundSender } from "./outbound-sender";
import { gmailConnectorSender, independentSmtpSender, legacySmtpSender, mailAccountSender, resendSender } from "./outbound-senders";
import type { createSupabaseAdmin } from "./supabase-admin";
type Db = ReturnType<typeof createSupabaseAdmin>;
/**
 * The provider a new draft records, from the first candidate that is set. Gmail is the default for a
 * draft with no account, connector or source message provider. The draft's provider later chooses the
 * legacy connector that sends it, so this default belongs to transport resolution.
 */
export function draftSendingProvider(...candidates: Array<EmailProvider | null | undefined>): EmailProvider {
  for (const candidate of candidates) if (candidate !== null && candidate !== undefined) return candidate;
  return "gmail";
}
export type ResolvedOutboundSender = {
  sender: OutboundSender;
  /** The sending identity, whose provider and address select the drafting preferences (signature, style). */
  identity: Pick<EmailConnectorRow, "provider" | "from_email">;
};
/**
 * Picks the one sender for a claimed draft and checks that its identity may still send.
 *
 * | Draft binding                                          | Sender            |
 * |--------------------------------------------------------|-------------------|
 * | independent SMTP identity                              | independent_smtp  |
 * | mailbox account, with multi-account mail on            | mail_account      |
 * | otherwise the legacy connector for the draft's provider:                   |
 * |   Gmail connector authorised with OAuth                | gmail_connector   |
 * |   OAuth refresh token, or SMTP username and password   | legacy_smtp       |
 * |   no credentials                                       | resend            |
 *
 * Throws an OutboundSendFailure (`not_sent`) when the identity cannot send; the caller records it
 * against the claim. One error is not wrapped and so not recorded: a legacy connector whose mailbox
 * account is disabled. That preserves the behaviour from before this seam existed.
 */
export async function resolveOutboundSender(
  input: { userId: string; draftId: string; claim: EmailSendClaimRow },
  db: Db,
): Promise<ResolvedOutboundSender> {
  const { userId, draftId, claim } = input;
  const multiAccount = process.env.ALBARQUE_MULTI_ACCOUNT_EMAIL === "true";
  const { data: binding, error: bindingError } = await db.from("email_drafts")
    .select("account_id,smtp_identity_id,smtp_profile_revision").eq("id", draftId).eq("user_id", userId).single();
  if (bindingError) {
    throw OutboundSendFailure.notSent(new Error("Account lookup failed."), new EmailServiceConflictError("Sending account could not be verified."));
  }
  const smtpIdentityId: string | null = binding?.smtp_identity_id ?? null;
  const accountId: string | null = binding?.account_id ?? null;

  let account: Awaited<ReturnType<typeof loadMailAccount>> | null = null;
  try {
    if (accountId && (smtpIdentityId || multiAccount)) account = await loadMailAccount(userId, accountId);
  } catch (error) {
    throw OutboundSendFailure.notSent(error);
  }
  if (account?.enabled === false) {
    throw OutboundSendFailure.notSent(new EmailServiceConflictError("Enable this email account before sending."));
  }
  if (account && !smtpIdentityId && mailAccountReadOnly(account)) {
    throw OutboundSendFailure.notSent(new EmailServiceConflictError(new MailAccountReadOnlyError().message));
  }
  if (account && account.provider !== claim.provider) {
    throw OutboundSendFailure.notSent(new Error("Account identity mismatch."), new EmailServiceConflictError("Sending identity changed. Review the draft."));
  }

  if (smtpIdentityId) {
    return {
      sender: independentSmtpSender({
        userId, identityId: smtpIdentityId, accountId, fromEmail: claim.from_email, profileRevision: binding?.smtp_profile_revision,
      }),
      identity: { provider: claim.provider, from_email: claim.from_email },
    };
  }

  let connector: EmailConnectorRow | null;
  try {
    connector = account ? await connectorForAccount(userId, account.id) : await getConnector(userId, claim.provider);
  } catch (error) {
    throw OutboundSendFailure.notSent(error, emailSendWorkflowError(error));
  }
  if (!connector) {
    throw OutboundSendFailure.notSent(new EmailServiceConfigError(
      `No configured ${claim.provider === "gmail" ? "Gmail" : "Outlook"} sender is available. Reconnect your email in Settings.`
    ));
  }
  if (account) return { sender: mailAccountSender({ userId, account, fromEmail: claim.from_email }), identity: connector };

  if (connector.from_email.toLowerCase() !== claim.from_email.toLowerCase()) {
    throw OutboundSendFailure.notSent(new EmailServiceConflictError("Sending identity changed. Review this draft with its original account."));
  }
  await assertLegacyMailEnabled(userId, String(connector.provider), db, connector.from_email);
  if (connector.provider === "gmail" && connector.auth_method === "oauth") return { sender: gmailConnectorSender(connector, db), identity: connector };
  const storedCredentials = connector.auth_method === "oauth"
    ? Boolean(connector.encrypted_oauth_refresh_token)
    : Boolean(connector.encrypted_smtp_username && connector.encrypted_smtp_password);
  return { sender: storedCredentials ? legacySmtpSender(connector, db) : resendSender(connector), identity: connector };
}
