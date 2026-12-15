"use client";
import { lazy, Suspense } from "react";
import { useLocale } from "next-intl";
import { localizedCopy } from "@/lib/preferences";
import { sentMailStatus } from "@/lib/email-delivery-status";
import { splitForwardDraft } from "@/lib/email-forward-draft-body";
import { SentConversationStatus } from "@/components/email/SentConversationStatus";
import { MailboxDate } from "./mailbox-date";
import { EmailDeliveryStatus } from "@/components/email/EmailDeliveryStatus";
import type { PendingEmailDraft } from "@/lib/types";
import { formatAttachmentSize } from "./inbox-format";
export { RecipientInput, toComposeRecipients, mergeComposeRecipients } from "./recipient-input";
export type { ComposeRecipient } from "./recipient-input";
const FormattedBody = lazy(() => import("./email-format-preview"));
function MailboxSentStatus({ message }: { message: PendingEmailDraft }) {
  const status = sentMailStatus(message, useLocale());
  return <p role="status" className="email-status"><strong>{status.label}</strong>{` · ${status.detail}`}</p>;
}
export function SentMessageDetail({ message, userId }: { message: PendingEmailDraft; userId?: string }) {
  const forward = message.draftKind === "forward" ? splitForwardDraft(message.suggestedReply) : null;
  const plainBody = <div>{message.suggestedReply}</div>;
  const locale = useLocale();
  const lc = (en: string, zh: string, ja: string) => localizedCopy(locale, en, zh, ja);
  const noSubject = lc("(no subject)", "（无主题）", "（件名なし）");
  return (
    <section
      className="om-sent-message-detail"
      aria-label={lc(`Sent message: ${message.subject || noSubject}`, `已发送邮件：${message.subject || noSubject}`, `送信済みメール: ${message.subject || noSubject}`)}
    >
      <div className="om-sent-message-summary">
        <h3>{message.subject || noSubject}</h3>
        <dl>
          <div>
            <dt>{lc("From", "发件人", "差出人")}</dt>
            <dd>
              {message.fromName || message.senderEmail || message.fromEmail}
            </dd>
          </div>
          <div>
            <dt>{lc("To", "收件人", "宛先")}</dt>
            <dd>
              {(message.toEmails ?? [message.toEmail])
                .filter(Boolean)
                .join(", ") || lc("No recipient", "无收件人", "宛先なし")}
            </dd>
          </div>
          {message.ccEmails?.length ? (
            <div>
              <dt>Cc</dt>
              <dd>{message.ccEmails.join(", ")}</dd>
            </div>
          ) : null}
          {message.bccEmails?.length ? (
            <div>
              <dt>Bcc</dt>
              <dd>{message.bccEmails.join(", ")}</dd>
            </div>
          ) : null}
          {message.highPriority ? <div><dt>{lc("Importance", "重要性", "重要度")}</dt><dd>{lc("High", "高", "高")}</dd></div> : null}
          <div>
            <dt>{lc("Delivery", "投递状态", "配信状況")}</dt>
            <dd>
              {message.origin === "mailbox" ? <MailboxSentStatus message={message} /> : <EmailDeliveryStatus state={message.state} />}
              {message.sendMethod
                ? ` · ${message.sendMethod.toUpperCase()}`
                : ""}
            </dd>
          </div>
          <div>
            <dt>{lc("Sent", "发送时间", "送信日時")}</dt>
            <dd><MailboxDate item={message} mailbox="sent" full /></dd>
          </div>
        </dl>
      </div>
      {userId && message.origin !== "mailbox" && ["sent","delivered"].includes(message.state) && <SentConversationStatus key={`${userId}:${message.id}`} draftId={message.id} />}
      <div className="om-sent-message-body">
        {message.draftKind === "forward" && !forward ? plainBody : (
          <Suspense fallback={plainBody}>
            <FormattedBody text={forward?.note ?? message.suggestedReply} />
            {forward ? <div>{forward.original}</div> : null}
          </Suspense>
        )}
      </div>
      {message.attachments.length ? (
        <div className="om-sent-message-attachments" aria-label={lc("Attachments", "附件", "添付ファイル")}>
          <strong>{lc("Attachments", "附件", "添付ファイル")}</strong>
          <ul>
            {message.attachments.map((attachment) => (
              <li key={attachment.id}>
                {attachment.filename}
                {attachment.size !== undefined
                  ? ` (${formatAttachmentSize(attachment.size)})`
                  : ""}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
