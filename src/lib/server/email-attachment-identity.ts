import type { EmailAttachmentRow } from "./email-service-types";

type StoredAttachment = Pick<EmailAttachmentRow, "filename" | "content_id" | "provider_attachment_id"> &
  Partial<Pick<EmailAttachmentRow, "content_sha256">>;

/** An incoming attachment, as inbound admission identifies it against stored rows. */
export type IncomingAttachmentIdentity = {
  providerAttachmentId: string | null;
  filename: string;
  contentId: string | null;
  /** The verified hash of stored bytes; null or absent when no content was stored. */
  contentSha256?: string | null;
};

/** The provider gave both the same attachment id. An empty id never matches. */
function sameProviderAttachment(existing: StoredAttachment, attachment: IncomingAttachmentIdentity) {
  return Boolean(attachment.providerAttachmentId) && existing.provider_attachment_id === attachment.providerAttachmentId;
}

/** Both carry the same filename and MIME Content-ID; a missing content id counts as null. */
export function sameAttachmentName(existing: StoredAttachment, attachment: IncomingAttachmentIdentity) {
  return existing.filename === attachment.filename && (existing.content_id ?? null) === attachment.contentId;
}

/** Both hold the same verified bytes. */
function sameAttachmentContent(existing: StoredAttachment, attachment: IncomingAttachmentIdentity) {
  return Boolean(attachment.contentSha256) && existing.content_sha256 === attachment.contentSha256;
}

/**
 * Stored rows that are this attachment by what it holds: the same verified bytes or the same
 * provider id. Inbound admission uses this to carry a clean filename between copies.
 */
export function rowsWithSameContent<Row extends StoredAttachment>(rows: Row[], attachment: IncomingAttachmentIdentity) {
  return rows.filter((existing) => sameAttachmentContent(existing, attachment) || sameProviderAttachment(existing, attachment));
}

/**
 * Whether a stored row records this attachment as it was delivered: the same provider id, or
 * the same filename and content id. Inbound admission uses this to find a message's existing
 * record of a part (a placeholder to replace, or a row that makes a new one unnecessary).
 */
export function recordsSameAttachment(existing: StoredAttachment, attachment: IncomingAttachmentIdentity) {
  return sameProviderAttachment(existing, attachment) || sameAttachmentName(existing, attachment);
}

/** Whether a message already has a row for this attachment, with or without stored content. */
export function attachmentAlreadyRecorded(existingRows: StoredAttachment[], attachment: IncomingAttachmentIdentity) {
  return existingRows.some((existing) => recordsSameAttachment(existing, attachment));
}

/**
 * The unique key a new attachment row is written under. Gmail can give a replayed byte stream a
 * fresh attachment id, so a verified content hash is the primary identity whenever bytes are
 * stored; then the provider id; then the filename and content id.
 */
export function attachmentRowIdentity(row: { content_sha256: string | null; provider_attachment_id: string | null }) {
  if (row.content_sha256) return "content" as const;
  return row.provider_attachment_id ? "provider" as const : "name" as const;
}
export type AttachmentRowIdentity = ReturnType<typeof attachmentRowIdentity>;
