"use client";
import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import type { EmailAttachmentSummary } from "@/lib/types";
import { uniqueEmailAttachments } from "@/lib/email-attachments";
import { isInlineImageType } from "@/lib/email-inline-types";
export { uniqueEmailAttachments };
export type RenderAttachmentDownload = (messageId: string, attachment: EmailAttachmentSummary, label?: string) => ReactNode;
export function EmailAttachmentGallery({
  messageId,
  attachments,
  renderAttachmentDownload,
}: {
  messageId: string;
  attachments: EmailAttachmentSummary[];
  renderAttachmentDownload?: RenderAttachmentDownload;
}) {
  const t = useTranslations("emailConversation");
  const images = attachments.filter((attachment) => isInlineImageType(attachment.contentType));
  if (images.length === 0) return null;
  return (
    <section
      className="om-email-attachment-gallery"
      aria-label={t("imageAttachments")}
    >
      {images.map((attachment) => {
        const inlineUrl = `/api/email/messages/${messageId}/attachments/${attachment.id}?disposition=inline`;
        return (
          <figure key={attachment.id} className="om-email-attachment-preview">
            <a
              href={inlineUrl}
              target="_blank"
              rel="noreferrer"
              aria-label={t("viewAttachment", { filename: attachment.filename })}
            >
              {/* Authenticated attachment URLs are signed at request time and must not be fetched by an image optimizer. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={inlineUrl} alt="" loading="lazy" />
            </a>
            <figcaption>
              <span>{attachment.filename}</span>
              {renderAttachmentDownload ? renderAttachmentDownload(messageId, attachment, t("downloadAttachment")) : <a
                href={`/api/email/messages/${messageId}/attachments/${attachment.id}`}
                download={attachment.filename}
                target="_blank"
                rel="noreferrer"
              >
                {t("downloadAttachment")}
              </a>}
            </figcaption>
          </figure>
        );
      })}
    </section>
  );
}
