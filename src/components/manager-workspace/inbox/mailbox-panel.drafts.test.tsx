import { act, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import messages from "../../../../messages/en.json";
import { createMemoryTransport } from "@/lib/product-transport/memory";
import { ProductTransportProvider } from "@/lib/product-transport/context";
import { ApiError } from "@/lib/api/client";
import type { PendingEmailDraft } from "@/lib/types";

const toast = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/inbox", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/components/primitives/Toast", async original => ({ ...await original<object>(), useOptionalToast: () => ({ toast, dismiss: vi.fn() }) }));
vi.mock("../ManagerWorkspaceProvider", () => ({ useManagerWorkspace: () => ({ userId: "u1", workspace: { emailDraftingPreferences: {} }, patchWorkspaceSettings: vi.fn() }) }));
vi.mock("@/components/email/use-mail-accounts", () => ({ useMailAccounts: () => ({ loaded: true, error: false, enabled: false, primaryAccountId: null, accounts: [] }) }));
import { StandaloneMailboxPanel } from "./mailbox-panel";

/**
 * Characterizes how the compose window saves and sends a new email: the autosaved draft,
 * its attachments, the send and how an unconfirmed send is recovered by reading the draft back.
 */
const calls: unknown[][] = [];
function record(name: string, answer: (...args: never[]) => unknown) {
  const fn = Object.assign(vi.fn(async (...args: never[]) => { calls.push([name, ...args]); return fn.answer(...args); }), { answer });
  return fn;
}
function area(impl: Record<string, unknown>) {
  return new Proxy(impl, { get: (target, key) => key in target ? target[key as string] : vi.fn(async () => { throw new Error(`unexpected ${String(key)}`); }) });
}
function draft(fields: Partial<PendingEmailDraft>): PendingEmailDraft {
  return { id: "n1", ownerId: "u1", draftKind: "new", state: "draft", toEmail: "to@example.com", toEmails: ["to@example.com"], ccEmails: [], bccEmails: [], subject: "Plans", suggestedReply: "See you", updatedAt: "v1", attachments: [], ...fields } as PendingEmailDraft;
}
const file = new File(["hi"], "notes.txt", { type: "text/plain" });
const attachment = { id: "a1", filename: "notes.txt", contentType: "text/plain", sizeBytes: 2 };
let upsertComposeDraft: ReturnType<typeof record>;
let uploadDraftAttachment: ReturnType<typeof record>;
let sendEmailDraft: ReturnType<typeof record>;
let getStandaloneDraft: ReturnType<typeof record>;
let onClose: ReturnType<typeof vi.fn<() => void>>;

beforeEach(() => {
  calls.length = 0;
  toast.mockReset();
  sessionStorage.clear();
  upsertComposeDraft = record("upsertComposeDraft", (_id: never, body: { highPriority?: boolean }) => ({ draft: draft({ highPriority: body.highPriority }) }));
  uploadDraftAttachment = record("uploadDraftAttachment", () => attachment);
  sendEmailDraft = record("sendEmailDraft", () => ({ sentAt: "2026-01-01T00:00:00.000Z" }));
  getStandaloneDraft = record("getStandaloneDraft", () => null);
  onClose = vi.fn<() => void>();
});

function renderCompose() {
  const transport = createMemoryTransport({ overrides: {
    mailDrafts: area({ getComposeContext: vi.fn(async () => ({})), upsertComposeDraft, uploadDraftAttachment, sendEmailDraft, getStandaloneDraft }) as never,
  } });
  return render(<NextIntlClientProvider locale="en" messages={messages}><ProductTransportProvider transport={transport}>
    <StandaloneMailboxPanel initialMode="compose" onClose={onClose} onDraftSaved={vi.fn()} />
  </ProductTransportProvider></NextIntlClientProvider>);
}
function write() {
  fireEvent.change(screen.getByRole("combobox", { name: "To" }), { target: { value: "to@example.com" } });
  fireEvent.change(screen.getByRole("textbox", { name: "Subject" }), { target: { value: "Plans" } });
  fireEvent.change(screen.getByPlaceholderText("Write your message…"), { target: { value: "See you" } });
}
async function attach() {
  await act(async () => { fireEvent.change(document.querySelector<HTMLInputElement>("input[type=file]")!, { target: { files: [file] } }); });
}
async function press(name: string) {
  await act(async () => { fireEvent.click(screen.getByRole("button", { name })); });
}
const saved = { toEmails: ["to@example.com"], ccEmails: [], bccEmails: [], subject: "Plans", body: "See you", composeSignature: expect.any(Object), highPriority: false, clientDraftId: expect.any(String), expectedOwnerId: "u1" };

describe("new email", () => {
  it("saves the flushed recipients, sends with the saved version and closes", async () => {
    renderCompose();
    write();
    await press("Send");
    expect(calls).toEqual([
      ["upsertComposeDraft", undefined, saved],
      ["sendEmailDraft", "n1", undefined, { expectedUpdatedAt: "v1" }, { resolveWhenQueued: true }],
    ]);
    expect(toast).toHaveBeenCalledWith({ tone: "success", body: "Email sent." });
    expect(onClose).toHaveBeenCalled();
  });

  it("saves before uploading an attached file, then sends without saving again", async () => {
    renderCompose();
    write();
    await attach();
    expect(calls).toEqual([["upsertComposeDraft", undefined, saved], ["uploadDraftAttachment", "n1", file]]);
    await press("Send");
    expect(calls.map(call => call[0])).toEqual(["upsertComposeDraft", "uploadDraftAttachment", "sendEmailDraft"]);
  });

  it("keeps the file queued and shows the error when its upload fails after the save", async () => {
    uploadDraftAttachment.answer = async () => { throw new Error("Upload refused."); };
    renderCompose();
    write();
    await attach();
    expect(calls.map(call => call[0])).toEqual(["upsertComposeDraft", "uploadDraftAttachment"]);
    expect(screen.getByText("Upload refused.")).toBeInTheDocument();
    expect(screen.getByText("notes.txt")).toBeInTheDocument();
    await press("Send");
    expect(calls.map(call => call[0])).toEqual(["upsertComposeDraft", "uploadDraftAttachment", "uploadDraftAttachment"]);
  });

  it("reads the draft back when the send fails and shows the error when the send is not confirmed", async () => {
    sendEmailDraft.answer = async () => { throw new Error("Network down."); };
    getStandaloneDraft.answer = async () => draft({ state: "delivery_unknown" });
    renderCompose();
    write();
    await press("Send");
    expect(calls.map(call => call[0])).toEqual(["upsertComposeDraft", "sendEmailDraft", "getStandaloneDraft"]);
    expect(getStandaloneDraft).toHaveBeenCalledWith("n1");
    expect(screen.getByText("Network down.")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("treats a failed request as sent when reading the draft back confirms it", async () => {
    sendEmailDraft.answer = async () => { throw new Error("Network down."); };
    getStandaloneDraft.answer = async () => draft({ state: "sent" });
    renderCompose();
    write();
    await press("Send");
    expect(toast).toHaveBeenCalledWith({ tone: "success", body: "Email sent." });
    expect(onClose).toHaveBeenCalled();
  });

  it("does not send when the save of a high priority draft conflicts", async () => {
    upsertComposeDraft.answer = async () => { throw new ApiError(409, "This draft changed elsewhere."); };
    renderCompose();
    write();
    fireEvent.click(screen.getByRole("checkbox", { name: "High priority" }));
    await press("Send");
    expect(calls).toEqual([["upsertComposeDraft", undefined, { ...saved, highPriority: true }], ["getStandaloneDraft", expect.any(String)]]);
    expect(sendEmailDraft).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});
