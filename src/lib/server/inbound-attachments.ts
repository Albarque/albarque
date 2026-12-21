import { createHash } from "crypto";
import { decodeMimeAttachmentHeaderFilename, isDegradedAttachmentFilename, resolveAttachmentFilename } from "@/lib/email-attachments";
import type { EmailAttachmentSummary } from "@/lib/types";
import {
  attachmentAlreadyRecorded,
  attachmentRowIdentity,
  recordsSameAttachment,
  rowsWithSameContent,
  type AttachmentRowIdentity,
} from "./email-attachment-identity";
import { normalizeEmailContentId } from "./email-service-types";
import type { InboundAttachmentStore, NewAttachmentRow } from "./inbound-admission-store";

const ATTACHMENT_WORK_BUDGET_MS = 10_000;
const NO_STORED_CONTENT = { storagePath: null, contentSha256: null };
type StoredContent = { storagePath: string | null; contentSha256: string | null };

function attachmentFilename(attachment: EmailAttachmentSummary) {
  return resolveAttachmentFilename(
    attachment.filename,
    decodeMimeAttachmentHeaderFilename(attachment.disposition, ["filename", "name"]),
  );
}

/** The attachment list stored on the message row: resolved filenames, no download URLs. */
export function sanitizedAttachmentSummaries(attachments: EmailAttachmentSummary[]) {
  return attachments.map(({ downloadUrl: _downloadUrl, ...attachment }) => ({
    ...attachment,
    filename: attachmentFilename(attachment),
  }));
}

/**
 * Records a message's attachments: stores their bytes once per content hash, repairs degraded
 * filenames from other copies, replaces content-less placeholders once content is stored, and
 * writes one row per attachment under its identity. Past the time budget each attachment is
 * still recorded, without content, so a message never silently loses one.
 */
export async function recordInboundAttachments(
  store: InboundAttachmentStore,
  userId: string,
  messageId: string,
  attachments: EmailAttachmentSummary[],
  bytesByAttachmentId?: Map<string, Buffer>,
) {
  if (!Array.isArray(attachments) || attachments.length === 0) return;
  const deadline = Date.now() + ATTACHMENT_WORK_BUDGET_MS;
  const signal = AbortSignal.timeout(ATTACHMENT_WORK_BUDGET_MS);
  const expired = () => signal.aborted || Date.now() >= deadline;
  const existingRows = await store.listForMessage(userId, messageId);

  // Seed only from stored rows for this owner and message. Cache failed attempts
  // as well, so repeated parts cannot multiply writes during a storage failure.
  const storedPathsByHash = new Map<string, string | null>();
  for (const row of existingRows) {
    if (row.content_sha256 && row.storage_path) storedPathsByHash.set(row.content_sha256, row.storage_path);
  }
  const storage = store.openContentStorage(signal);
  const rows: NewAttachmentRow[] = [];
  let withoutContent = 0;
  for (const attachment of attachments) {
    const overBudget = expired();
    let filename = attachmentFilename(attachment);
    const contentType = attachment.contentType || "application/octet-stream";
    const bytes = attachment.id ? bytesByAttachmentId?.get(attachment.id) : undefined;
    const storedContent: StoredContent = overBudget ? NO_STORED_CONTENT : await storeAttachmentContent({
      store, storage, userId, messageId, contentType, downloadUrl: attachment.downloadUrl, bytes, storedPathsByHash, signal, expired,
    });
    const contentId = normalizeEmailContentId(attachment.contentId) ?? null;
    const providerAttachmentId = attachment.id ?? null;
    const identity = { providerAttachmentId, filename, contentId, contentSha256: storedContent.contentSha256 };

    const sameContent = rowsWithSameContent(existingRows, identity);
    // Already recorded; never replace a stored row with an empty one.
    if (overBudget && attachmentAlreadyRecorded(existingRows, identity)) continue;
    if (isDegradedAttachmentFilename(filename)) {
      filename = await cleanFilename(store, userId, sameContent, storedContent.contentSha256) ?? filename;
    } else {
      for (const existing of sameContent) {
        const isStalePlaceholder = Boolean(storedContent.storagePath && !existing.storage_path);
        if (!isStalePlaceholder && isDegradedAttachmentFilename(existing.filename)) {
          await store.rename(userId, existing.id, filename);
          existing.filename = filename;
        }
      }
    }
    // Placeholder and identity checks below use the final filename.
    const recorded = { providerAttachmentId, filename, contentId };
    if (storedContent.storagePath) {
      const placeholders = existingRows.filter((existing) => !existing.storage_path && recordsSameAttachment(existing, recorded));
      if (placeholders.length > 0) await store.delete(userId, placeholders.map((placeholder) => placeholder.id));
    } else if (attachmentAlreadyRecorded(existingRows, recorded)) {
      // Without content, never write over a row that already records this attachment: a stored
      // row with the same provider id or name keeps its content, and a placeholder is enough.
      continue;
    }

    if (overBudget) withoutContent += 1;
    rows.push({
      user_id: userId,
      message_id: messageId,
      filename,
      content_type: contentType,
      size_bytes: typeof attachment.size === "number" ? attachment.size : null,
      disposition: attachment.disposition ?? null,
      content_id: contentId,
      provider_attachment_id: providerAttachmentId,
      storage_bucket: "email-attachments",
      storage_path: storedContent.storagePath,
      content_sha256: storedContent.contentSha256,
    });
  }
  if (withoutContent > 0) {
    console.warn(
      `[email-service] attachment time budget ran out; ${withoutContent} attachment(s) recorded without stored content`,
    );
  }
  const identities: AttachmentRowIdentity[] = ["content", "provider", "name"];
  const failures = await Promise.all(identities.map((identity) => {
    const group = rows.filter((row) => attachmentRowIdentity(row) === identity);
    return group.length > 0 ? store.upsert(group, identity) : Promise.resolve(null);
  }));
  for (const failure of failures) {
    if (failure) {
      console.error("[email-service] email attachment metadata persistence failed:", failure.message);
    }
  }
}

/** A clean filename for a degraded one: from a matching row of this message, else from the owner's same bytes. */
async function cleanFilename(
  store: InboundAttachmentStore,
  userId: string,
  sameContent: Array<{ filename: string }>,
  contentSha256: string | null,
) {
  const cleanExisting = sameContent.find((existing) => !isDegradedAttachmentFilename(existing.filename));
  if (cleanExisting) return cleanExisting.filename;
  if (!contentSha256) return undefined;
  const cleanMatch = (await store.filenamesWithContent(userId, contentSha256)).find(
    (row) => !isDegradedAttachmentFilename(row.filename),
  );
  return cleanMatch?.filename || undefined;
}

async function storeAttachmentContent({
  store,
  storage,
  userId,
  messageId,
  contentType,
  downloadUrl,
  bytes,
  storedPathsByHash,
  signal,
  expired,
}: {
  store: InboundAttachmentStore;
  storage: ReturnType<InboundAttachmentStore["openContentStorage"]>;
  userId: string;
  messageId: string;
  contentType: string;
  downloadUrl?: string;
  bytes?: Buffer;
  storedPathsByHash: Map<string, string | null>;
  signal: AbortSignal;
  expired: () => boolean;
}): Promise<StoredContent> {
  try {
    let buffer: Buffer | undefined = bytes;
    if (!buffer && downloadUrl) buffer = await store.download(downloadUrl, signal);
    if (!buffer || expired()) return NO_STORED_CONTENT;
    const contentSha256 = createHash("sha256").update(buffer).digest("hex");
    // The fingerprint is intentionally independent of Gmail's mutable
    // attachment id and filename, which may both differ across replayed API
    // deliveries of the same message bytes.
    const path = `${userId}/${messageId}/${contentSha256}`;
    const storedPath = storedPathsByHash.get(contentSha256);
    if (storedPath !== undefined) {
      return storedPath ? { storagePath: storedPath, contentSha256 } : NO_STORED_CONTENT;
    }
    if (expired()) return NO_STORED_CONTENT;
    storedPathsByHash.set(contentSha256, null);
    const failure = await storage.upload(path, buffer, contentType);
    if (failure) {
      console.error("[email-service] email attachment content persistence failed:", failure.message);
      return NO_STORED_CONTENT;
    }
    storedPathsByHash.set(contentSha256, path);
    return { storagePath: path, contentSha256 };
  } catch (error) {
    console.error(
      "[email-service] email attachment content persistence failed:",
      error instanceof Error ? error.message : "unknown error"
    );
    return NO_STORED_CONTENT;
  }
}
