import { describe, expect, it, vi } from "vitest";
import { draftNoLongerOpen, flushRecipientEmails, saveComposition, sendComposition, type QueuedDraftFiles } from "./draft-composition";
import type { PendingEmailDraft } from "./types";

const draft = (fields: Partial<PendingEmailDraft> = {}) =>
  ({ id: "d1", state: "draft", toEmail: "a@example.com", subject: "Hi", suggestedReply: "Hello", updatedAt: "v1", attachments: [], ...fields }) as PendingEmailDraft;
const person = (email: string) => ({ email });
const attachment = (id: string) => ({ id, filename: `${id}.txt`, contentType: "text/plain", sizeBytes: 1 });

/** A queue that behaves like the editor's: files leave it in order, once uploaded. */
function queue(names: string[]) {
  const files = names.map(name => new File([name], name));
  const left = [...files];
  const queued: QueuedDraftFiles<File> = {
    async upload(save, entries = left.slice()) {
      for (const file of entries) {
        await save(file);
        left.splice(left.indexOf(file), 1);
      }
    },
  };
  return { files, left, queued };
}
function transport() {
  const calls: unknown[][] = [];
  let uploaded = 0;
  return {
    calls,
    mailDrafts: {
      upsertComposeDraft: vi.fn(async (id: string | undefined, body: Record<string, unknown>) => {
        calls.push(["upsertComposeDraft", id, body]);
        return { draft: draft({ highPriority: body.highPriority as boolean, updatedAt: "v2" }) };
      }),
      uploadDraftAttachment: vi.fn(async (id: string, file: File) => {
        calls.push(["uploadDraftAttachment", id, file.name]);
        return attachment(`a${++uploaded}`);
      }),
    },
  };
}

describe("flushRecipientEmails", () => {
  it("commits typed text in To always, and in Cc and Bcc only while they are shown", () => {
    const typed = (email: string) => () => [person(email)];
    expect(flushRecipientEmails({
      to: { value: [], flush: typed("to@example.com"), visible: false },
      cc: { value: [person("cc@example.com")], flush: typed("typed-cc@example.com"), visible: false },
      bcc: { value: [], flush: typed("bcc@example.com"), visible: true },
    })).toEqual({ toEmails: ["to@example.com"], ccEmails: ["cc@example.com"], bccEmails: ["bcc@example.com"] });
  });

  it("falls back to the field's list when its editor is not mounted", () => {
    expect(flushRecipientEmails({
      to: { value: [person("to@example.com")], flush: null },
      cc: { value: [person("cc@example.com")], flush: null, visible: true },
      bcc: { value: [], visible: true },
    })).toEqual({ toEmails: ["to@example.com"], ccEmails: ["cc@example.com"], bccEmails: [] });
  });
});

describe("saveComposition", () => {
  it("writes, then sets the priority, then uploads each queued file in order", async () => {
    const { calls, mailDrafts } = transport();
    const { queued, left } = queue(["one.txt", "two.txt"]);
    const seen: string[] = [];
    const saved = await saveComposition(mailDrafts, {
      write: async () => { calls.push(["write"]); return draft(); },
      highPriority: true, priorityError: "No priority.", files: queued,
      onSaved: value => seen.push(`saved ${value.updatedAt} ${value.attachments.length}`),
      onAttached: value => seen.push(`attached ${value.attachments.map(item => item.id).join(",")}`),
    });
    expect(calls).toEqual([
      ["write"],
      ["upsertComposeDraft", "d1", { highPriority: true, expectedUpdatedAt: "v1" }],
      ["uploadDraftAttachment", "d1", "one.txt"],
      ["uploadDraftAttachment", "d1", "two.txt"],
    ]);
    expect(seen).toEqual(["saved v2 0", "attached a1", "attached a1,a2"]);
    expect(saved).toEqual(draft({ highPriority: true, updatedAt: "v2", attachments: [attachment("a1"), attachment("a2")] }));
    expect(left).toEqual([]);
  });

  it("leaves the priority alone when it already matches or the write stores it", async () => {
    const { calls, mailDrafts } = transport();
    await saveComposition(mailDrafts, { write: async () => draft({ highPriority: true }), highPriority: true, files: queue([]).queued });
    await saveComposition(mailDrafts, { write: async () => draft(), files: queue([]).queued });
    expect(calls).toEqual([]);
  });

  it("rejects with the priority message when the server does not confirm the priority", async () => {
    const { calls, mailDrafts } = transport();
    mailDrafts.upsertComposeDraft.mockImplementationOnce(async () => ({}) as never);
    await expect(saveComposition(mailDrafts, { write: async () => draft(), highPriority: true, priorityError: "No priority.", files: queue(["one.txt"]).queued }))
      .rejects.toThrow("No priority.");
    expect(calls).toEqual([]);
    expect(mailDrafts.uploadDraftAttachment).not.toHaveBeenCalled();
  });

  it("stops quietly when the write saves nothing", async () => {
    const { calls, mailDrafts } = transport();
    const onSaved = vi.fn();
    expect(await saveComposition(mailDrafts, { write: async () => null, highPriority: true, files: queue(["one.txt"]).queued, onSaved })).toBeNull();
    expect(calls).toEqual([]);
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("keeps a failed file queued and rejects, unless the caller takes upload failures", async () => {
    const { mailDrafts } = transport();
    mailDrafts.uploadDraftAttachment.mockRejectedValue(new Error("Too large."));
    const first = queue(["one.txt"]);
    await expect(saveComposition(mailDrafts, { write: async () => draft(), files: first.queued })).rejects.toThrow("Too large.");
    expect(first.left.map(file => file.name)).toEqual(["one.txt"]);
    const onUploadFailure = vi.fn();
    expect(await saveComposition(mailDrafts, { write: async () => draft(), files: queue(["one.txt"]).queued, onUploadFailure })).toBeNull();
    expect(onUploadFailure).toHaveBeenCalledWith(new Error("Too large."));
  });

  it("uploads only the given entries", async () => {
    const { calls, mailDrafts } = transport();
    const { queued, files } = queue(["one.txt", "two.txt"]);
    await saveComposition(mailDrafts, { write: async () => draft(), files: queued, entries: [files[1]] });
    expect(calls).toEqual([["uploadDraftAttachment", "d1", "two.txt"]]);
  });

  it("stops uploading once the editor that saved is closed", async () => {
    const { calls, mailDrafts } = transport();
    let open = true;
    mailDrafts.uploadDraftAttachment.mockImplementationOnce(async (id: string, file: File) => {
      calls.push(["uploadDraftAttachment", id, file.name]);
      open = false;
      return attachment("a1");
    });
    const onAttached = vi.fn();
    const onUploadFailure = vi.fn();
    expect(await saveComposition(mailDrafts, { write: async () => draft(), files: queue(["one.txt", "two.txt"]).queued, isOpen: () => open, onAttached, onUploadFailure })).toBeNull();
    expect(calls).toEqual([["uploadDraftAttachment", "d1", "one.txt"]]);
    expect(onAttached).not.toHaveBeenCalled();
    expect(onUploadFailure).toHaveBeenCalledWith(new Error(draftNoLongerOpen));
  });
});

describe("sendComposition", () => {
  it("leaves confirmation to the host: only false means the send was not confirmed", async () => {
    const send = vi.fn(async (_id: string, body: { note: string }) => body.note === "ok" ? undefined : false);
    expect(await sendComposition("d1", { note: "ok" }, { recovery: "host", send })).toEqual({ kind: "host", confirmed: true, result: undefined });
    expect(await sendComposition("d1", { note: "no" }, { recovery: "host", send })).toEqual({ kind: "host", confirmed: false, result: false });
    expect(send).toHaveBeenCalledWith("d1", { note: "ok" });
  });

  it("hands the host the draft as the caller saved it", async () => {
    const send = vi.fn(async () => undefined);
    const saved = draft({});
    await sendComposition("d1", { note: "ok" }, { recovery: "host", send }, { savedDraft: saved });
    expect(send).toHaveBeenCalledWith("d1", { note: "ok" }, { savedDraft: saved });
  });

  it("reads the draft back after a failed request when it confirms the send itself", async () => {
    const sendEmailDraft = vi.fn(async () => { throw new Error("Network down."); });
    const readDraft = vi.fn(async () => draft({ state: "sent", ownerId: "u1" }));
    const outcome = await sendComposition("d1", { expectedUpdatedAt: "v1" }, { recovery: "outcome", mailDrafts: { sendEmailDraft }, readDraft, ownerId: "u1", sendOptions: { resolveWhenQueued: true } });
    expect(sendEmailDraft).toHaveBeenCalledWith("d1", undefined, { expectedUpdatedAt: "v1" }, { resolveWhenQueued: true });
    expect(readDraft).toHaveBeenCalledWith("d1");
    expect(outcome).toEqual({ kind: "confirmed", draft: draft({ state: "sent", ownerId: "u1" }) });
  });
});
