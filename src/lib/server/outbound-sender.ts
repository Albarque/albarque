import type { EmailSendMethod } from "./email-service-types";
import { EmailServiceDeliveryError } from "./email-service-types";
/**
 * The outbound sender seam: one interface in front of every way Albarque can send a claimed draft.
 *
 * The send workflow owns claiming, attempts, receipts and what happens after a send. A sender owns
 * one transport: it builds that transport's envelope, talks to the provider and classifies what
 * went wrong. `resolveOutboundSender` picks exactly one sender for a claim.
 */
export type OutboundTransport =
  /** The draft's connected mailbox account, through its MailAdapter (Gmail API, Graph or IMAP/SMTP). */
  | "mail_account"
  /** A legacy `email_connectors` Gmail connector authorised with OAuth, through the Gmail API. */
  | "gmail_connector"
  /** A verified independent SMTP identity and its outgoing server. */
  | "independent_smtp"
  /** A legacy connector with stored SMTP credentials (or an OAuth token for a non-Gmail connector). */
  | "legacy_smtp"
  /** A legacy connector without credentials: Albarque's own Resend sender, replying to the connector address. */
  | "resend";
export type OutboundAttachment = { filename: string; content: Buffer; contentType?: string; contentId?: string };
/** The message a sender delivers. Every field is final: senders never change content, only its envelope. */
export type OutboundMessage = {
  kind: "reply" | "forward" | "new" | "calendar_reply";
  /** The claimed To list as stored. The workflow has validated it; each sender normalises it for its transport. */
  to: string[];
  /** Cc and Bcc after reply-mode filtering. */
  cc: string[];
  bcc: string[];
  subject: string;
  text: string;
  html: string;
  highPriority: boolean;
  attachments: OutboundAttachment[];
  /** The Message-ID and References of the message being answered. Each sender decides how to thread with them. */
  original: { messageId: string | null; references: string[] | null };
  /** An iTIP REPLY. Only a sender with `sendsCalendarReplies` accepts one. */
  icalEvent?: { method: "REPLY"; filename?: string; content: string };
};
export type OutboundReceipt = {
  /** The id stored on the attempt: the provider's message id, or an account-scoped receipt for mailbox accounts. */
  providerMessageId: string;
  /** Only for independent SMTP: what was submitted, stored with the receipt instead of a sent-review capture. */
  submission?: Record<string, unknown>;
};
export type OutboundSendHooks = {
  /** Runs once, before the sender contacts the provider. A throw is a definite failure; nothing was sent. */
  beforeContact(): Promise<void>;
  /**
   * Called by a sender that stores the message with the provider before sending it (Outlook), with the
   * receipt id the message will have. A throw cancels the send as a definite failure.
   */
  onPrepared?(providerMessageId: string): Promise<void>;
};
/**
 * The Send attempt outcome (CONTEXT.md). `not_sent` means the provider certainly did not send the
 * message, so the attempt can be failed and the draft sent again. `unknown` means it may have been
 * sent: the attempt must stay unresolved until sync or the user confirms it.
 */
export type SendAttemptOutcome = "sent" | "not_sent" | "unknown";
export class OutboundSendFailure extends Error {
  /** True only when nothing was sent and sending the same draft again may succeed without changes. */
  readonly retryable: boolean;

  constructor(
    /** Why the send did not complete: never `sent`. */
    readonly delivery: Exclude<SendAttemptOutcome, "sent">,
    /** The error recorded on the attempt (redacted before storage). */
    readonly recordedError: unknown,
    /** The error the workflow throws to its caller. */
    readonly userError: Error,
    /** A receipt id the provider may already hold, for an `unknown` failure. */
    readonly providerMessageId?: string,
  ) {
    super(userError.message);
    this.name = "OutboundSendFailure";
    this.retryable = delivery === "not_sent" && userError instanceof EmailServiceDeliveryError && userError.retryable;
  }

  /** Nothing was sent. Without a separate user error, the recorded error is also the one thrown. */
  static notSent(recordedError: unknown, userError: Error = recordedError instanceof Error ? recordedError : new Error(String(recordedError))) {
    return new OutboundSendFailure("not_sent", recordedError, userError);
  }

  static unknown(recordedError: unknown, userError: Error, providerMessageId?: string) {
    return new OutboundSendFailure("unknown", recordedError, userError, providerMessageId);
  }
}
export interface OutboundSender {
  readonly transport: OutboundTransport;
  /** The send method recorded on the attempt. */
  readonly sendMethod: EmailSendMethod;
  /** The mailbox account the message belongs to, or null when it has none. */
  readonly accountId: string | null;
  /** Whether the sender can carry an iTIP calendar reply. */
  readonly sendsCalendarReplies: boolean;
  /**
   * Sends the message once. Resolves with a receipt when the provider accepted it. Rejects only with an
   * OutboundSendFailure, which says whether anything may have been sent.
   */
  send(message: OutboundMessage, hooks: OutboundSendHooks): Promise<OutboundReceipt>;
}
