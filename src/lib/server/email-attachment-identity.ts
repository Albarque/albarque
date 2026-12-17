import type { EmailAttachmentRow } from "./email-service-types";

/** Whether a message already has a row for this attachment, with or without stored content. */
export function attachmentAlreadyRecorded(
  existingRows: Array<Pick<EmailAttachmentRow, "filename" | "content_id" | "provider_attachment_id">>,
  attachment: { providerAttachmentId: string | null; filename: string; contentId: string | null },
) {
  return existingRows.some(
    (existing) =>
      (Boolean(attachment.providerAttachmentId) && existing.provider_attachment_id === attachment.providerAttachmentId) ||
      (existing.filename === attachment.filename && (existing.content_id ?? null) === attachment.contentId),
  );
}
