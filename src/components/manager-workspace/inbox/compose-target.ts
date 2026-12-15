import type { EmailConversationMessage } from "@/lib/types";
/** A saved email in the open conversation that a reply or forward targets. */
export type ComposeTarget = {
  id: string;
  fromLabel: string;
  fromEmail: string;
  toEmails: string[];
  ccEmails: string[];
  bccEmails: string[];
  subject: string;
  occurredAt: string;
  bodyText: string;
  bodyHtml?: string;
};
export function composeTargetFrom(message: EmailConversationMessage): ComposeTarget {
  return {
    id: message.id,
    fromLabel: message.fromLabel || message.fromEmail,
    fromEmail: message.fromEmail,
    toEmails: message.toEmails,
    ccEmails: message.ccEmails ?? [],
    bccEmails: message.bccEmails ?? [],
    subject: message.subject,
    occurredAt: message.occurredAt,
    bodyText: message.bodyText,
    ...(message.bodyHtml ? { bodyHtml: message.bodyHtml } : {}),
  };
}
export function composeTargetDate(target: Pick<ComposeTarget, "occurredAt">, locale?: string) {
  const stamp = Date.parse(target.occurredAt);
  return Number.isFinite(stamp)
    ? new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(stamp)
    : "";
}
const MAX_QUOTED_LINES = 40;
/** Reply body that quotes one excerpt with a standard attribution line. */
export function quotedReplyText(
  quote: Pick<EmailConversationMessage, "fromLabel" | "fromEmail" | "occurredAt" | "dateLabel" | "bodyText">,
  locale?: string,
) {
  const when = composeTargetDate(quote, locale) || quote.dateLabel || "";
  const who = quote.fromLabel || quote.fromEmail || "";
  const lines = quote.bodyText.replace(/\r\n?/g, "\n").trim().split("\n");
  const kept = lines.slice(0, MAX_QUOTED_LINES).map((line) => (line ? `> ${line}` : ">"));
  if (lines.length > MAX_QUOTED_LINES) kept.push("> …");
  const attribution = [when ? `On ${when}` : "", who ? `${who} wrote:` : "wrote:"].filter(Boolean).join(", ");
  return `\n\n${attribution}\n${kept.join("\n")}`;
}
/** Plain-text preview of the email a forward will include. */
export function forwardTargetPreview(target: ComposeTarget) {
  const from = target.fromLabel && target.fromLabel !== target.fromEmail
    ? `${target.fromLabel} <${target.fromEmail}>`
    : target.fromEmail;
  return [
    "From: " + from,
    "To: " + (target.toEmails.join(", ") || "Unknown"),
    ...(target.ccEmails.length ? ["Cc: " + target.ccEmails.join(", ")] : []),
    "Subject: " + (target.subject || "(no subject)"),
    "",
    target.bodyText.trim(),
  ].join("\n");
}
