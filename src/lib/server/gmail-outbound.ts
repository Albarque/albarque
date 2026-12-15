import nodemailer from "nodemailer";
const GMAIL_SEND_URL = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
export class GmailApiSendError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`Gmail API could not send the message (HTTP ${status}).`);
    this.name = "GmailApiSendError";
    this.status = status;
  }
}
export async function sendGmailApiMessage({
  accessToken,
  from,
  to,
  cc = [],
  bcc = [],
  subject,
  text,
  html,
  highPriority = false,
  attachments = [],
  inReplyTo,
  references,
  icalEvent
}: {
  accessToken: string;
  from: string | { name: string; address: string };
  to: string | string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  text: string;
  html?: string;
  highPriority?: boolean;
  attachments?: Array<{ filename: string; content: Buffer; contentType?: string; contentId?: string }>;
  inReplyTo?: string;
  references?: string[];
  icalEvent?: { method: "REPLY"; filename?: string; content: string };
}): Promise<string> {
  const transport = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: "windows" });
  const message = await transport.sendMail({
    from,
    to,
    ...(cc.length > 0 ? { cc } : {}),
    ...(bcc.length > 0 ? { bcc } : {}),
    subject,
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
    ...(icalEvent ? { icalEvent } : {}),
    ...(references && references.length > 0 ? { references } : {})
  });
  const raw = (message.message as Buffer).toString("base64url");
  const response = await fetch(GMAIL_SEND_URL, {
    method: "POST",
    headers: {
      authorization: `Bearer ${accessToken}`,
      "content-type": "application/json"
    },
    body: JSON.stringify({ raw })
  });

  if (!response.ok) throw new GmailApiSendError(response.status);

  const payload = (await response.json().catch(() => ({}))) as { id?: unknown };
  if (typeof payload.id !== "string" || !payload.id) {
    throw new Error("Gmail API accepted the request without a message id.");
  }
  return payload.id;
}
