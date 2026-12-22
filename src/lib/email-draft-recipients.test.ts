import { describe, expect, it } from "vitest";
import { savedDraftHolds } from "./email-draft-recipients";
import type { PendingEmailDraft } from "./types";

const saved = {
  id: "d1", state: "draft", toEmail: "to@example.com", toEmails: ["to@example.com"], ccEmails: ["cc@example.com"], bccEmails: [],
  replyMode: "custom", suggestedReply: "Thanks", smtpIdentityId: "s1", updatedAt: "v2", attachments: [],
} as unknown as PendingEmailDraft;
const patch = { suggestedReply: "Thanks", toEmails: ["to@example.com"], ccEmails: ["cc@example.com"], bccEmails: [], replyMode: "custom", expectedUpdatedAt: "v2" };

describe("savedDraftHolds", () => {
  it("holds when the saved draft has the text, recipients and mode the save would write, at that version", () => {
    expect(savedDraftHolds(saved, patch)).toBe(true);
    expect(savedDraftHolds(saved, { ...patch, toEmails: [" TO@example.com "], smtpIdentityId: "s1" })).toBe(true);
    expect(savedDraftHolds({ ...saved, toEmails: undefined }, patch)).toBe(true);
  });

  it("does not hold when anything the save would write differs", () => {
    expect(savedDraftHolds(saved, { ...patch, expectedUpdatedAt: "v1" })).toBe(false);
    expect(savedDraftHolds(saved, { ...patch, expectedUpdatedAt: undefined })).toBe(false);
    expect(savedDraftHolds(saved, { ...patch, suggestedReply: "Thanks!" })).toBe(false);
    expect(savedDraftHolds(saved, { ...patch, ccEmails: [] })).toBe(false);
    expect(savedDraftHolds(saved, { ...patch, bccEmails: ["owner@example.com"] })).toBe(false);
    expect(savedDraftHolds(saved, { ...patch, toEmails: ["other@example.com", "to@example.com"] })).toBe(false);
    expect(savedDraftHolds(saved, { ...patch, replyMode: "reply_all" })).toBe(false);
    expect(savedDraftHolds(saved, { ...patch, smtpIdentityId: "s2" })).toBe(false);
    expect(savedDraftHolds({ ...saved, state: "failed" }, patch)).toBe(false);
  });

  it("does not hold for a field it cannot compare or an address that does not validate", () => {
    expect(savedDraftHolds(saved, { ...patch, subject: "Re: Hello" })).toBe(false);
    expect(savedDraftHolds(saved, { ...patch, ccEmails: ["not an address"] })).toBe(false);
  });
});
