import nodemailer, { type Transporter } from "nodemailer";
import type * as SMTPPool from "nodemailer/lib/smtp-pool";
import { createHash } from "node:crypto";
import { normalizeEmailAppPassword } from "@/lib/email-app-password";
import type { EmailProvider } from "@/lib/types";
export type SmtpCredentialInput = {
  provider: EmailProvider;
  fromEmail: string;
  smtpUsername: string;
  smtpPassword: string;
};
export type StoredSmtpCredentials = {
  provider: EmailProvider;
  fromEmail: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUsername: string;
  smtpPassword: string;
  oauthAccessToken?: string;
};
const SMTP_TRANSPORT_TTL_MS = 5 * 60 * 1000;
type SmtpPoolTransporter = Transporter<SMTPPool.SentMessageInfo, SMTPPool.Options>;
const smtpTransportPool = new Map<string, { transporter: SmtpPoolTransporter; expiresAt: number }>();
export function defaultsForProvider(provider: EmailProvider) {
  if (provider === "outlook") {
    return {
      smtpHost: "smtp-mail.outlook.com",
      smtpPort: 587,
      smtpSecure: false
    };
  }

  if(provider !== "gmail")throw new Error("Use the account adapter for this email provider.");
  return {
    smtpHost: "smtp.gmail.com",
    smtpPort: 465,
    smtpSecure: true
  };
}
export function normalizeSmtpInput(input: SmtpCredentialInput): StoredSmtpCredentials {
  const defaults = defaultsForProvider(input.provider);

  return {
    provider: input.provider,
    fromEmail: input.fromEmail.trim(),
    smtpHost: defaults.smtpHost,
    smtpPort: defaults.smtpPort,
    smtpSecure: defaults.smtpSecure,
    smtpUsername: input.smtpUsername.trim(),
    smtpPassword: normalizeEmailAppPassword(input.smtpPassword)
  };
}
export async function verifySmtpCredentials(credentials: StoredSmtpCredentials) {
  const transporter = createTransporter(credentials);
  await transporter.verify();
}
export async function sendThreadedReply({
  credentials,
  to,
  cc = [],
  bcc = [],
  subject,
  text,
  html,
  highPriority = false,
  attachments = [],
  inReplyTo,
  references
}: {
  credentials: StoredSmtpCredentials;
  to: string | string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  text: string;
  html?: string;
  highPriority?: boolean;
  attachments?: Array<{ filename: string; content: Buffer; contentType?: string; contentId?: string }>;
  inReplyTo: string;
  references: string[];
}) {
  const transporter = getPooledTransporter(credentials);
  const isThreadedReply = Boolean(inReplyTo || references.length > 0);
  const resolvedSubject =
    isThreadedReply && !subject.toLowerCase().startsWith("re:") ? `Re: ${subject}` : subject;
  const result = await transporter.sendMail({
    from: credentials.fromEmail,
    to,
    ...(cc.length > 0 ? { cc } : {}),
    ...(bcc.length > 0 ? { bcc } : {}),
    subject: resolvedSubject,
    text,
    ...(highPriority ? { priority: "high" as const } : {}),
    ...(html ? { html } : {}),
    ...(attachments.length > 0 ? {
      attachments: attachments.map((attachment) => ({
        filename: attachment.filename,
        content: attachment.content,
        contentType: attachment.contentType,
        ...(attachment.contentId ? { cid: attachment.contentId } : {})
      }))
    } : {}),
    ...(inReplyTo ? { inReplyTo } : {}),
    ...(references.length > 0 ? { references } : {})
  });

  return result.messageId;
}
function createTransporter(credentials: StoredSmtpCredentials) {
  const options: SMTPPool.Options = {
    pool: true,
    maxConnections: 1,
    maxMessages: 10,
    host: credentials.smtpHost,
    port: credentials.smtpPort,
    secure: credentials.smtpSecure,
    requireTLS: !credentials.smtpSecure,
    auth: credentials.oauthAccessToken
      ? {
          type: "OAuth2",
          user: credentials.smtpUsername,
          accessToken: credentials.oauthAccessToken
        }
      : {
          user: credentials.smtpUsername,
          pass: credentials.smtpPassword
        }
  };

  return nodemailer.createTransport(options);
}
function getPooledTransporter(credentials: StoredSmtpCredentials) {
  const key = smtpTransportKey(credentials);
  const cached = smtpTransportPool.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.transporter;
  if (cached) closeTransport(cached.transporter);
  const transporter = createTransporter(credentials);
  smtpTransportPool.set(key, { transporter, expiresAt: Date.now() + SMTP_TRANSPORT_TTL_MS });
  return transporter;
}
function smtpTransportKey(credentials: StoredSmtpCredentials) {
  return createHash("sha256")
    .update(JSON.stringify(credentials))
    .digest("hex");
}
function closeTransport(transporter: SmtpPoolTransporter) {
  (transporter as { close?: () => void }).close?.();
}
