"use client";
import { useTranslations } from "next-intl";
import { formatRelativeDate } from "@/components/manager-desk/helpers";
import { EmailPlainText } from "@/components/email/EmailPlainText";
import { splitEmailThreadText } from "@/lib/email-thread-segments";
import type { EmailThreadItem, InboxMessageListItem } from "@/lib/types";
export function EmailThreadTimeline({ items }: { items: EmailThreadItem[] }) {
  const t = useTranslations("emailConversation");
  return (
    <div className="om-email-thread">
      {items.map((item) => {
        const outbound = item.kind !== "inbound";
        const textSegments = item.bodyHtml
          ? []
          : splitEmailThreadText(item.bodyText);
        const primaryText = textSegments[0]?.bodyText ?? item.bodyText;
        const quotedSegments = textSegments.slice(1);
        return (
          <article
            className={`om-email-thread-item ${outbound ? "om-email-thread-item-outbound" : ""}`}
            key={`${item.kind}-${item.id}`}
          >
            <div className="om-email-thread-head">
              <div className="om-email-thread-title">
                {emailThreadItemTitle(item)}
              </div>
              <div className="om-email-thread-meta">
                {formatRelativeDate(item.occurredAt)}
              </div>
            </div>
            <div className="om-email-thread-meta">
              {outbound
                ? `To ${item.toEmails.join(", ") || "Unknown"}`
                : `From ${item.fromEmail || item.fromLabel}`}
              {item.state ? ` · ${emailThreadStateLabel(item.state)}` : ""}
              {item.sendMethod ? ` · ${item.sendMethod.toUpperCase()}` : ""}
            </div>
            {/* Reviewed: bodyHtml comes from sanitizeEmailHtmlBody on the server. */}
            {/* nosemgrep: albarque-unsanitised-html */}
            {item.bodyHtml ? (
              <div
                className="om-email-thread-html"
                dangerouslySetInnerHTML={{ __html: item.bodyHtml }}
              />
            ) : (
              <>
                <EmailPlainText
                  className="om-email-thread-body"
                  text={primaryText}
                />
                {quotedSegments.length > 0 ? (
                  <div
                    className="om-email-quoted-thread"
                    aria-label={t("quotedHistory")}
                  >
                    {quotedSegments.map((segment) => (
                      <article
                        className="om-email-quoted-item"
                        key={segment.id}
                      >
                        <div className="om-email-quoted-head">
                          <div>
                            <strong>
                              {segment.fromLabel ||
                                segment.fromEmail ||
                                "Earlier sender"}
                            </strong>
                            {segment.fromEmail ? (
                              <small>{segment.fromEmail}</small>
                            ) : null}
                          </div>
                          <span>
                            {segment.occurredAt
                              ? formatRelativeDate(segment.occurredAt)
                              : "Earlier"}
                          </span>
                        </div>
                        {segment.headerText ? (
                          <div className="om-email-quoted-source">
                            {segment.headerText}
                          </div>
                        ) : null}
                        <EmailPlainText
                          className="om-email-thread-body om-email-quoted-body"
                          text={segment.bodyText}
                        />
                      </article>
                    ))}
                  </div>
                ) : null}
              </>
            )}
          </article>
        );
      })}
    </div>
  );
}
export { uniqueEmailAttachments } from "@/components/email/EmailAttachments";
function emailThreadItemTitle(item: EmailThreadItem) {
  if (item.kind === "inbound") return `From ${item.fromLabel || "sender"}`;
  if (item.kind === "draft")
    return item.draftKind === "forward" ? "Forward draft" : "Albarque draft";
  return item.draftKind === "forward"
    ? `Forwarded by ${item.fromLabel || item.fromEmail || "user"}`
    : `Sent by ${item.fromLabel || item.fromEmail || "user"}`;
}
function emailThreadStateLabel(state: NonNullable<EmailThreadItem["state"]>) {
  return state.replaceAll("_", " ");
}
export function buildFallbackEmailThread(
  message: InboxMessageListItem,
  bodyText: string,
): EmailThreadItem[] {
  return [
    {
      id: message.id,
      kind: "inbound",
      fromLabel: message.sender,
      fromEmail: message.fromEmail,
      toEmails: message.recipients,
      ccEmails: message.cc,
      bccEmails: message.bcc,
      subject: message.subject,
      bodyText,
      provider: message.provider,
      occurredAt: message.receivedAt,
    },
  ];
}
