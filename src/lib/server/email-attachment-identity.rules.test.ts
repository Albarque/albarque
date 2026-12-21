import { describe, expect, it } from "vitest";
import { attachmentRowIdentity, recordsSameAttachment, rowsWithSameContent } from "./email-attachment-identity";

const stored = (overrides: Record<string, string | null>) => ({
  filename: "report.pdf", content_id: null, provider_attachment_id: null, content_sha256: null, ...overrides,
});
const incoming = { providerAttachmentId: "att-1", filename: "report.pdf", contentId: null, contentSha256: "hash-1" };

describe("rowsWithSameContent", () => {
  it("matches the same verified bytes or the same provider id, never the name alone", () => {
    const byHash = stored({ content_sha256: "hash-1", filename: "other.pdf" });
    const byProvider = stored({ provider_attachment_id: "att-1", filename: "other.pdf" });
    const byName = stored({});
    expect(rowsWithSameContent([byHash, byProvider, byName], incoming)).toEqual([byHash, byProvider]);
  });

  it("never matches on a missing hash or an empty provider id", () => {
    expect(rowsWithSameContent([stored({ content_sha256: null, provider_attachment_id: "" })], { ...incoming, providerAttachmentId: "", contentSha256: null })).toEqual([]);
  });
});

describe("recordsSameAttachment", () => {
  it("matches the same provider id or the same filename and content id, never the bytes alone", () => {
    expect(recordsSameAttachment(stored({ provider_attachment_id: "att-1", filename: "x" }), incoming)).toBe(true);
    expect(recordsSameAttachment(stored({}), incoming)).toBe(true);
    expect(recordsSameAttachment(stored({ filename: "x", content_sha256: "hash-1" }), incoming)).toBe(false);
  });
});

describe("attachmentRowIdentity", () => {
  it("prefers the content hash, then the provider id, then the name", () => {
    expect(attachmentRowIdentity({ content_sha256: "h", provider_attachment_id: "a" })).toBe("content");
    expect(attachmentRowIdentity({ content_sha256: null, provider_attachment_id: "a" })).toBe("provider");
    expect(attachmentRowIdentity({ content_sha256: null, provider_attachment_id: "" })).toBe("name");
    expect(attachmentRowIdentity({ content_sha256: null, provider_attachment_id: null })).toBe("name");
  });
});
