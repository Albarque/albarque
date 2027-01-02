import { accountSendReceipt } from "@/lib/email-accounts";
import { validateRecipientAddresses } from "@/lib/email-draft-recipients";
import { EmailServiceConfigError } from "./email-config";
import { EmailServiceConflictError, EmailServiceDeliveryError, normalizeEmailList, type EmailConnectorRow, type EmailSendMethod } from "./email-service-types";
import { GMAIL_OAUTH_REAUTH_ERROR, GmailOAuthReauthRequiredError, refreshGmailAccessToken } from "./gmail-oauth";
import { GmailApiSendError, sendGmailApiMessage } from "./gmail-outbound";
import { authorizedSmtpSender, SmtpSubmissionRejected, submitIndependentMail } from "./independent-smtp";
import { MailAccountError, MailAccountReadOnlyError, claimMailAccount, releaseMailAccount, type StoredMailAccount } from "./mail-accounts";
import { createMailAdapter, MailSendNotSent, type MailSend } from "./mail-adapters";
import { OutboundSendFailure, type OutboundMessage, type OutboundSender, type OutboundSendHooks } from "./outbound-sender";
import { sendResendThreadedReply } from "./resend-outbound";
import { decryptSecret, encryptSecret } from "./secret-crypto";
import { sendThreadedReply } from "./smtp-relay";
import { createSupabaseAdmin } from "./supabase-admin";
type Db = ReturnType<typeof createSupabaseAdmin>;
/**
 * The sending adapters behind the outbound sender seam. Each one builds its own transport's envelope
 * and turns that transport's errors into an OutboundSendFailure.
 */

/** Runs the workflow's pre-contact step; its failure is definite, reported through `userError`. */
async function beforeContact(hooks: OutboundSendHooks, userError?: (error: unknown) => Error) {
  try {
    await hooks.beforeContact();
  } catch (error) {
    throw OutboundSendFailure.notSent(error, userError?.(error));
  }
}
/** Mailbox accounts and independent SMTP thread every message with the original headers as stored. */
function accountEnvelope(message: OutboundMessage): MailSend {
  return {
    highPriority: message.highPriority,
    to: validateRecipientAddresses(message.to, "To"),
    cc: message.cc,
    bcc: message.bcc,
    subject: message.subject,
    text: message.text,
    html: message.html,
    attachments: message.attachments,
    inReplyTo: message.original.messageId ?? undefined,
    references: message.original.references ?? [],
  };
}
/** The From name: the account's own, else the name on the user's profile, else none. Never blocks a send. */
async function accountFromName(userId: string, account: StoredMailAccount) {
  if (account.display_name?.trim()) return account.display_name.trim();
  try {
    const { data } = await createSupabaseAdmin().from("profiles").select("display_name").eq("user_id", userId).maybeSingle();
    return typeof data?.display_name === "string" && data.display_name.trim() ? data.display_name.trim() : null;
  } catch {
    return null;
  }
}
/** A lease lasts 90 seconds, so a wait this long outlives whatever held the mailbox when the send began. */
const MAILBOX_WAIT_MS = 95_000;
const MAILBOX_POLL_MS = 500;
/** Takes the mailbox for a send, waiting while a sync or another change holds it. */
async function claimMailboxForSend(userId: string, accountId: string) {
  const deadline = Date.now() + MAILBOX_WAIT_MS;
  for (;;) {
    try {
      return await claimMailAccount(userId, accountId, { forSend: true });
    } catch (error) {
      if (!(error instanceof MailAccountError && error.code === "MAIL_ACCOUNT_LEASE_UNAVAILABLE")) throw error;
      if (Date.now() >= deadline) throw new MailAccountError("This email account is still busy, so nothing was sent. Try again in a moment.", 409);
      await new Promise(resolve => setTimeout(resolve, MAILBOX_POLL_MS));
    }
  }
}
/** The draft's connected mailbox account, sent through its MailAdapter while holding the mailbox lease. */
export function mailAccountSender(input: { userId: string; account: StoredMailAccount; fromEmail: string }): OutboundSender {
  const { userId, account, fromEmail } = input;
  return {
    transport: "mail_account",
    sendMethod: "smtp",
    accountId: account.id,
    sendsCalendarReplies: true,
    async send(message, hooks) {
      // Wait first: the attempt is marked sending only once the mailbox is ours, so closing the app
      // during the wait cannot leave a message that was never sent looking as if it might have been.
      let leased: Awaited<ReturnType<typeof claimMailAccount>>;
      try {
        leased = await claimMailboxForSend(userId, account.id);
      } catch (error) {
        throw OutboundSendFailure.notSent(error);
      }
      let adapter: Awaited<ReturnType<typeof createMailAdapter>> | undefined;
      let contacted = false;
      let prepared = "";
      try {
        await hooks.beforeContact();
        adapter = await createMailAdapter(leased.account, fromEmail);
        contacted = true;
        const fromName = await accountFromName(userId, leased.account);
        const result = await adapter.send(
          { ...accountEnvelope(message), fromName, ...(message.icalEvent ? { icalEvent: message.icalEvent } : {}) },
          async preparedId => {
            prepared = accountSendReceipt(account.id, preparedId);
            await hooks.onPrepared?.(prepared);
          },
        );
        // Graph's 202 is the same acceptance Gmail's send returns, so it counts as sent. Only a timeout,
        // network error or 5xx on the send request leaves the outcome unknown for sync to confirm.
        return { providerMessageId: accountSendReceipt(account.id, result.id) };
      } catch (error) {
        if (!contacted) throw OutboundSendFailure.notSent(error);
        if (error instanceof MailSendNotSent) {
          throw OutboundSendFailure.notSent(error, new EmailServiceDeliveryError(error.providerStatus === 401 || error.providerStatus === 403
            ? "Outlook refused to send this message, so nothing was sent. Reconnect the account in Settings, then try again."
            : "Outlook did not accept this message, so nothing was sent. Try again.", true));
        }
        if (error instanceof MailAccountReadOnlyError) {
          throw OutboundSendFailure.notSent(error, new EmailServiceConflictError(error.message));
        }
        throw OutboundSendFailure.unknown(error, new EmailServiceDeliveryError("Delivery could not be confirmed. Check Sent before sending again.", false), prepared);
      } finally {
        await adapter?.close().catch(() => console.error("[email-send] provider connection cleanup failed."));
        await releaseMailAccount(leased.account, leased.leaseId).catch(() => console.error("[email-send] mailbox lease cleanup failed; the lease will expire."));
      }
    },
  };
}
/** A verified independent SMTP identity. The submitted message is kept as the receipt's snapshot. */
export function independentSmtpSender(input: {
  userId: string;
  identityId: string;
  accountId: string | null;
  fromEmail: string;
  profileRevision?: string;
}): OutboundSender {
  const { userId, identityId, accountId, fromEmail, profileRevision } = input;
  return {
    transport: "independent_smtp",
    sendMethod: "smtp",
    accountId,
    sendsCalendarReplies: false,
    async send(message, hooks) {
      await beforeContact(hooks);
      let smtp: Awaited<ReturnType<typeof authorizedSmtpSender>>;
      try {
        smtp = await authorizedSmtpSender(userId, identityId, accountId, fromEmail, profileRevision);
      } catch (error) {
        throw OutboundSendFailure.notSent(error);
      }
      try {
        const envelope = accountEnvelope(message);
        const result = await submitIndependentMail(smtp, envelope);
        return {
          providerMessageId: accountId ? accountSendReceipt(accountId, result.id) : result.id,
          submission: {
            messageId: result.id, from: { name: smtp.identity.display_name, address: smtp.identity.email }, replyTo: smtp.identity.reply_to ?? null,
            to: envelope.to, cc: envelope.cc, bcc: envelope.bcc, inReplyTo: envelope.inReplyTo ?? null, references: envelope.references,
            text: envelope.text, html: envelope.html,
          },
        };
      } catch (error) {
        if (error instanceof SmtpSubmissionRejected) throw OutboundSendFailure.notSent(error, new EmailServiceDeliveryError(error.message, false));
        throw OutboundSendFailure.unknown(
          new Error("SMTP submission could not be confirmed."),
          new EmailServiceDeliveryError("SMTP submission could not be confirmed. Check the outgoing server before sending again.", false),
          "",
        );
      }
    },
  };
}
/** Legacy transports leave a forward or new message unthreaded and add the parent to References. */
function legacyThreading(message: OutboundMessage) {
  const unthreaded = message.kind === "forward" || message.kind === "new";
  const { messageId, references } = message.original;
  return {
    unthreaded,
    messageId,
    references: unthreaded ? [] : [...(references ?? []), messageId].filter((reference): reference is string => Boolean(reference)),
  };
}
/** One recipient is passed as a string, several as a list. */
function legacyTo(message: OutboundMessage) {
  const to = normalizeEmailList(message.to);
  return to.length <= 1 ? to[0] ?? "" : to;
}
/** A legacy connector transport. Every failure, before or during the send, counts as nothing sent. */
function legacySender(
  transport: "gmail_connector" | "legacy_smtp" | "resend",
  sendMethod: EmailSendMethod,
  connector: EmailConnectorRow,
  deliver: (message: OutboundMessage) => Promise<string>,
): OutboundSender {
  return {
    transport,
    sendMethod,
    accountId: null,
    sendsCalendarReplies: false,
    async send(message, hooks) {
      try {
        await hooks.beforeContact();
        return { providerMessageId: await deliver(message) };
      } catch (error) {
        throw OutboundSendFailure.notSent(error, legacyDeliveryError(error, connector, sendMethod));
      }
    },
  };
}
/**
 * A legacy Gmail connector authorised with OAuth, through the Gmail API. The attempt records "smtp" only
 * when a refresh token is stored; a connector holding just an access token records "resend".
 */
export function gmailConnectorSender(connector: EmailConnectorRow, db: Db): OutboundSender {
  return legacySender("gmail_connector", connector.encrypted_oauth_refresh_token ? "smtp" : "resend", connector, async message => {
    const thread = legacyThreading(message);
    return sendGmailApiMessage({
      accessToken: await validGmailAccessToken(connector, db),
      from: connector.from_email,
      to: legacyTo(message),
      cc: message.cc,
      bcc: message.bcc,
      subject: message.subject,
      text: message.text,
      highPriority: message.highPriority,
      html: message.html,
      attachments: message.attachments,
      inReplyTo: thread.unthreaded ? undefined : thread.messageId ?? undefined,
      references: thread.references,
    });
  });
}
/** A legacy connector with stored SMTP credentials, or an OAuth refresh token used as an SMTP token. */
export function legacySmtpSender(connector: EmailConnectorRow, db: Db): OutboundSender {
  return legacySender("legacy_smtp", "smtp", connector, async message => {
    const thread = legacyThreading(message);
    const base = {
      provider: connector.provider,
      fromEmail: connector.from_email,
      smtpHost: connector.smtp_host,
      smtpPort: connector.smtp_port,
      smtpSecure: connector.smtp_secure,
    };
    const credentials = connector.auth_method === "oauth"
      ? { ...base, smtpUsername: connector.oauth_granted_email ?? connector.from_email, smtpPassword: "", oauthAccessToken: await validGmailAccessToken(connector, db) }
      : { ...base, smtpUsername: decryptSecret(connector.encrypted_smtp_username ?? ""), smtpPassword: decryptSecret(connector.encrypted_smtp_password ?? "") };
    return sendThreadedReply({
      credentials,
      to: legacyTo(message),
      cc: message.cc,
      bcc: message.bcc,
      subject: message.subject,
      text: message.text,
      highPriority: message.highPriority,
      html: message.html,
      attachments: message.attachments,
      inReplyTo: thread.unthreaded ? "" : thread.messageId ?? "",
      references: thread.references,
    });
  });
}
/** A legacy connector without credentials: Albarque's Resend sender, with the connector address as Reply-To. */
export function resendSender(connector: EmailConnectorRow): OutboundSender {
  return legacySender("resend", "resend", connector, async message => {
    const thread = legacyThreading(message);
    return sendResendThreadedReply({
      fromEmail: connector.from_email,
      to: legacyTo(message),
      cc: message.cc,
      bcc: message.bcc,
      subject: message.subject,
      text: message.text,
      highPriority: message.highPriority,
      html: message.html,
      attachments: message.attachments,
      inReplyTo: thread.unthreaded ? "" : thread.messageId ?? "",
      references: thread.references,
    });
  });
}
const GMAIL_ACCESS_TOKEN_EXPIRY_BUFFER_MS = 60_000;
/** The connector's cached Gmail access token, refreshed and stored again when it is about to expire. */
async function validGmailAccessToken(connector: EmailConnectorRow, db: Db): Promise<string> {
  if (connector.encrypted_oauth_access_token && connector.oauth_access_token_expires_at) {
    const expiresAt = Date.parse(connector.oauth_access_token_expires_at);
    if (Number.isFinite(expiresAt) && expiresAt - GMAIL_ACCESS_TOKEN_EXPIRY_BUFFER_MS > Date.now()) {
      try {
        return decryptSecret(connector.encrypted_oauth_access_token);
      } catch {
        // Fall through to refresh when the cached token cannot be decrypted.
      }
    }
  }

  if (!connector.encrypted_oauth_refresh_token) {
    throw new GmailOAuthReauthRequiredError();
  }

  const refreshToken = decryptSecret(connector.encrypted_oauth_refresh_token);

  try {
    const refreshed = await refreshGmailAccessToken(refreshToken);
    const { error } = await db
      .from("email_connectors")
      .update({
        encrypted_oauth_access_token: encryptSecret(refreshed.accessToken),
        oauth_access_token_expires_at: new Date(Date.now() + refreshed.expiresInSeconds * 1000).toISOString(),
        updated_at: new Date().toISOString()
      })
      .eq("user_id", connector.user_id)
      .eq("provider", "gmail");

    if (error) {
      console.error("[email-service] failed to persist refreshed gmail access token:", error.message);
    }

    return refreshed.accessToken;
  } catch (error) {
    if (error instanceof GmailOAuthReauthRequiredError) {
      const { error: updateError } = await db
        .from("email_connectors")
        .update({
          status: "verification_failed",
          last_error: GMAIL_OAUTH_REAUTH_ERROR,
          updated_at: new Date().toISOString()
        })
        .eq("user_id", connector.user_id)
        .eq("provider", "gmail");

      if (updateError) {
        console.error("[email-service] failed to mark gmail connector for reauth:", updateError.message);
      }
    }
    throw error;
  }
}
/** What the user is told when a legacy connector could not send. */
function legacyDeliveryError(error: unknown, connector: EmailConnectorRow, sendMethod: EmailSendMethod) {
  if (error instanceof EmailServiceConfigError) return error;

  if (error instanceof GmailOAuthReauthRequiredError) {
    return new EmailServiceConfigError("Gmail access was revoked. Reconnect Gmail with Google; no app password is required.");
  }

  const message = error instanceof Error ? error.message : String(error);
  const providerName = connector.provider === "gmail" ? "Gmail" : "Outlook";

  if (/\b(eauth|invalid login|authentication failed|app password|535)\b/i.test(message)) {
    if (connector.provider === "gmail" && connector.auth_method === "oauth") {
      return new EmailServiceConfigError(
        "Gmail rejected the Google authorization. Reconnect Gmail with Google; no app password is required."
      );
    }
    return new EmailServiceConfigError(
      `${providerName} rejected the saved sign-in. Reconnect your email in Settings and use a new app password.`
    );
  }

  if (error instanceof GmailApiSendError && (error.status === 401 || error.status === 403)) {
    return new EmailServiceConfigError("Gmail needs permission to send email. Reconnect Gmail with Google; no app password is required.");
  }

  if (sendMethod === "resend" && /\b(domain|sender).*(not verified|verify)|not verified.*\b(domain|sender)\b/i.test(message)) {
    return new EmailServiceConfigError(
      "The email delivery domain is not verified. Ask your workspace administrator to verify the sending domain."
    );
  }

  if (sendMethod === "resend" && /\b(api key|unauthorized|forbidden|restricted).*(resend|api|key)|\b(resend|api)\b.*\b(401|403)\b/i.test(message)) {
    return new EmailServiceConfigError(
      "The email delivery service is not configured correctly. Ask your workspace administrator to check the sender settings."
    );
  }

  if (/\b(timeout|timed out|econnreset|econnrefused|ehostunreach|enotfound|network)\b/i.test(message)) {
    return new EmailServiceDeliveryError("Email delivery is temporarily unavailable. Please try again in a moment.");
  }

  return new EmailServiceDeliveryError(
    "Email could not be sent. Please try again, or reconnect your email in Settings if the problem continues."
  );
}
