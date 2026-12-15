import { getResendFromEmail } from "./email-config";
import { createResendClient } from "./resend-inbound";
export type ResendThreadedReplyInput = {
  fromEmail: string;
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
};
export async function sendResendThreadedReply({
  fromEmail,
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
}: ResendThreadedReplyInput) {
  const isThreadedReply = Boolean(inReplyTo || references.length > 0);
  const response = await createResendClient().emails.send({
    from: getResendFromEmail(),
    to,
    ...(cc.length > 0 ? { cc } : {}),
    ...(bcc.length > 0 ? { bcc } : {}),
    replyTo: fromEmail,
    subject: isThreadedReply && !subject.toLowerCase().startsWith("re:") ? `Re: ${subject}` : subject,
    text,
    ...(html ? { html } : {}),
    ...(attachments.length > 0 ? {
      attachments: attachments.map((attachment) => ({
        filename: attachment.filename,
        content: attachment.content,
        content_type: attachment.contentType,
        ...(attachment.contentId ? { contentId: attachment.contentId } : {})
      }))
    } : {}),
    headers: { ...buildThreadingHeaders(inReplyTo, references), ...(highPriority ? { Importance: "high", "X-Priority": "1", "X-MSMail-Priority": "High" } : {}) }
  });

  if (response.error || !response.data) {
    throw new Error(response.error?.message ?? "Unable to send email through Resend.");
  }

  return response.data.id;
}
function buildThreadingHeaders(inReplyTo: string, references: string[]) {
  const headers: Record<string, string> = {};
  const cleanReferences = references.filter(Boolean);

  if (inReplyTo) {
    headers["In-Reply-To"] = inReplyTo;
  }

  if (cleanReferences.length > 0) {
    headers.References = cleanReferences.join(" ");
  }

  return headers;
}
