import { describe, expect, it } from "vitest";
import { attachmentAlreadyRecorded } from "./email-attachment-identity";

const incoming = { providerAttachmentId: "att-1", filename: "report.pdf", contentId: null };

describe("attachmentAlreadyRecorded", () => {
  it("finds a stored row by the provider's attachment id", () => {
    expect(attachmentAlreadyRecorded([{ filename: "other.pdf", content_id: null, provider_attachment_id: "att-1" }], incoming)).toBe(true);
  });

  it("finds an earlier placeholder by filename and content id", () => {
    expect(attachmentAlreadyRecorded([{ filename: "report.pdf", content_id: null, provider_attachment_id: null }], incoming)).toBe(true);
  });

  it("treats a missing content id like null", () => {
    expect(attachmentAlreadyRecorded([{ filename: "report.pdf", provider_attachment_id: null }], incoming)).toBe(true);
  });

  it("does not match a different attachment", () => {
    expect(attachmentAlreadyRecorded([{ filename: "report.pdf", content_id: "cid-2", provider_attachment_id: "att-2" }], incoming)).toBe(false);
    expect(attachmentAlreadyRecorded([], incoming)).toBe(false);
  });

  it("never matches on an empty provider id", () => {
    expect(attachmentAlreadyRecorded(
      [{ filename: "x.pdf", content_id: null, provider_attachment_id: "" }],
      { providerAttachmentId: "", filename: "y.pdf", contentId: null },
    )).toBe(false);
  });
});
