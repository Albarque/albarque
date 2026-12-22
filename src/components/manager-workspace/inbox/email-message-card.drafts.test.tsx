import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import messages from "../../../../messages/en.json";
import { createMemoryTransport, memoryInboxMessage } from "@/lib/product-transport/memory";
import { ProductTransportProvider } from "@/lib/product-transport/context";
import { ApiError } from "@/lib/api/client";
import type { PendingEmailDraft } from "@/lib/types";

const toast = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/inbox", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/components/primitives/Toast", async original => ({ ...await original<object>(), useOptionalToast: () => ({ toast, dismiss: vi.fn() }) }));
import { EmailMessageCard } from "./email-message-card";

/**
 * Characterizes how the Inbox card saves and sends a reply or a forward: the requests,
 * their order, what the card says and which fields it clears afterwards.
 */
const signature = { closingPhrase: "", signatureName: "", signatureText: "" };
/** What the card resolves from empty drafting preferences. */
const composedSignature = { closingPhrase: "", signatureName: "" };
const calls: unknown[][] = [];
/** A recorded transport call; a test replaces `.answer` to change what it returns. */
function record(name: string, answer: (...args: never[]) => unknown) {
  const fn = Object.assign(vi.fn(async (...args: never[]) => { calls.push([name, ...args]); return fn.answer(...args); }), { answer });
  return fn;
}
function area(impl: Record<string, unknown>) {
  return new Proxy(impl, { get: (target, key) => key in target ? target[key as string] : vi.fn(async () => { throw new Error(`unexpected ${String(key)}`); }) });
}
function draft(fields: Partial<PendingEmailDraft>): PendingEmailDraft {
  return { id: "d1", state: "draft", toEmail: "sender@example.com", toEmails: ["sender@example.com"], subject: "Re: Hello", suggestedReply: "Thanks", updatedAt: "v1", attachments: [], ...fields } as PendingEmailDraft;
}
const file = new File(["hi"], "notes.txt", { type: "text/plain" });
const attachment = { id: "a1", filename: "notes.txt", contentType: "text/plain", sizeBytes: 2 };

let saveManualDraft: ReturnType<typeof record>;
let saveForwardDraft: ReturnType<typeof record>;
let upsertComposeDraft: ReturnType<typeof record>;
let uploadDraftAttachment: ReturnType<typeof record>;
let onSendDraft: ReturnType<typeof record>;
let onManualDraftSaved: ReturnType<typeof vi.fn<(draft: PendingEmailDraft) => void>>;

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  calls.length = 0;
  toast.mockReset();
  saveManualDraft = record("saveManualDraft", () => ({ draft: draft({}) }));
  saveForwardDraft = record("saveForwardDraft", () => draft({ id: "d2", draftKind: "forward", toEmails: ["fwd@example.com"], replyMode: "custom" } as Partial<PendingEmailDraft>));
  upsertComposeDraft = record("upsertComposeDraft", (id: never, body: { highPriority: boolean }) => ({ draft: draft({ id, highPriority: body.highPriority, updatedAt: "v2" }) }));
  uploadDraftAttachment = record("uploadDraftAttachment", () => attachment);
  onSendDraft = record("onSendDraft", () => true);
  onManualDraftSaved = vi.fn<(draft: PendingEmailDraft) => void>();
});

function renderCard(message = memoryInboxMessage({ id: "m1", accountEmail: "owner@example.com", subject: "Hello", recipients: ["owner@example.com"] })) {
  const transport = createMemoryTransport({ overrides: {
    mailDrafts: area({ getComposeContext: vi.fn(async () => ({ recipients: [] })), upsertComposeDraft, uploadDraftAttachment }) as never,
    mailMessages: area({ saveManualDraft, saveForwardDraft }) as never,
  } });
  const card = (message: ReturnType<typeof memoryInboxMessage>) => <NextIntlClientProvider locale="en" messages={messages}><ProductTransportProvider transport={transport}>
    <EmailMessageCard userId="u1" message={message} availableLabels={[]} forwardSignature={signature} draftingPreferences={{} as never}
      replyExcludedEmails={["owner@example.com"]}
      onSaveForwardSignature={vi.fn()} onCommand={vi.fn()} onDraft={vi.fn()} onReviseDraft={vi.fn()} onDraftChange={vi.fn()} onDraftReplyModeChange={vi.fn()}
      onRejectDraft={vi.fn()} onSaveDraft={vi.fn()} onSendDraft={onSendDraft as never} onManualDraftSaved={onManualDraftSaved} onTriageChange={vi.fn()} />
  </ProductTransportProvider></NextIntlClientProvider>;
  const view = render(card(message));
  return { ...view, show: (next: ReturnType<typeof memoryInboxMessage>) => view.rerender(card(next)) };
}
function attach() {
  const input = document.querySelector<HTMLInputElement>("input[type=file]")!;
  fireEvent.change(input, { target: { files: [file] } });
}
async function press(name: string) {
  await act(async () => { fireEvent.click(screen.getByRole("button", { name })); });
}
function openReply(text = "Thanks") {
  fireEvent.click(screen.getByRole("button", { name: "Reply" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Manual reply for Hello" }), { target: { value: text } });
}
function openForward(to = "fwd@example.com") {
  openReply("FYI");
  fireEvent.click(screen.getByRole("radio", { name: "Forward" }));
  // Typed but not committed: saving flushes it into the To field.
  fireEvent.change(screen.getByRole("combobox", { name: "Forward to" }), { target: { value: to } });
}
const replyRecipients = { toEmails: ["sender@example.com"], ccEmails: [], bccEmails: [], replyMode: "sender_only" };

describe("reply", () => {
  it("saves the reply, then uploads queued files, and hands the draft to the Inbox", async () => {
    renderCard();
    openReply();
    attach();
    await press("Save draft");
    expect(calls.map(call => call[0])).toEqual(["saveManualDraft", "uploadDraftAttachment"]);
    expect(saveManualDraft).toHaveBeenCalledWith("m1", { suggestedReply: "Thanks", subject: "Re: Hello", expectedFromEmail: "owner@example.com", ...replyRecipients, composeSignature: composedSignature });
    expect(uploadDraftAttachment).toHaveBeenCalledWith("d1", file);
    expect(onManualDraftSaved).toHaveBeenCalledWith(draft({ attachments: [attachment] }));
    expect(toast).toHaveBeenCalledWith({ tone: "success", body: "Draft saved.", durationMs: 4000 });
    expect(screen.queryByRole("button", { name: "Save draft" })).toBeNull();
  });

  it("sends with the flushed Cc and the high priority setting, in one protocol", async () => {
    renderCard();
    openReply();
    fireEvent.click(screen.getByRole("checkbox", { name: "High priority" }));
    fireEvent.click(screen.getByRole("button", { name: "Cc" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Cc" }), { target: { value: "cc@example.com" } });
    attach();
    await press("Send");
    const recipients = { toEmails: ["sender@example.com"], ccEmails: ["cc@example.com"], bccEmails: [], replyMode: "custom" };
    expect(calls).toEqual([
      ["saveManualDraft", "m1", { suggestedReply: "Thanks", subject: "Re: Hello", expectedFromEmail: "owner@example.com", ...recipients, composeSignature: composedSignature }],
      ["upsertComposeDraft", "d1", { highPriority: true, expectedUpdatedAt: "v1" }],
      ["uploadDraftAttachment", "d1", file],
      // The card hands over the draft as it saved it, so the host can send it without saving it again.
      ["onSendDraft", "d1", { ...recipients, suggestedReply: "Thanks", expectedUpdatedAt: "v2" }, { savedDraft: expect.objectContaining({ id: "d1", updatedAt: "v2", highPriority: true, attachments: [attachment] }) }],
    ]);
    expect(onManualDraftSaved).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
  });

  it("keeps the composer and the unsent file when an upload fails after the save", async () => {
    uploadDraftAttachment.answer = (async () => { throw new Error("Upload refused."); });
    renderCard();
    openReply();
    attach();
    await press("Send");
    expect(calls.map(call => call[0])).toEqual(["saveManualDraft", "uploadDraftAttachment"]);
    expect(onSendDraft).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Upload refused.");
    expect(screen.getByText("notes.txt")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
  });

  it("keeps the composer open when the host does not confirm the send", async () => {
    onSendDraft.answer = (async () => false);
    renderCard();
    openReply();
    await press("Send");
    expect(calls.map(call => call[0])).toEqual(["saveManualDraft", "onSendDraft"]);
    expect(screen.getByRole("alert")).toHaveTextContent("Your reply was saved, but sending was not confirmed. Review the draft before trying again.");
    expect(screen.getByRole("textbox", { name: "Manual reply for Hello" })).toHaveValue("Thanks");
  });

  it("stops before uploading or sending when the priority write conflicts", async () => {
    upsertComposeDraft.answer = (async () => { throw new ApiError(409, "This draft changed elsewhere."); });
    renderCard();
    openReply();
    fireEvent.click(screen.getByRole("checkbox", { name: "High priority" }));
    attach();
    await press("Send");
    expect(calls.map(call => call[0])).toEqual(["saveManualDraft", "upsertComposeDraft"]);
    expect(screen.getByRole("alert")).toHaveTextContent("This draft changed elsewhere.");
  });

  it("reports a priority write the server did not confirm", async () => {
    upsertComposeDraft.answer = (async () => ({}));
    renderCard();
    openReply();
    fireEvent.click(screen.getByRole("checkbox", { name: "High priority" }));
    await press("Save draft");
    expect(screen.getByRole("alert")).toHaveTextContent("Could not save the priority setting.");
    expect(onManualDraftSaved).not.toHaveBeenCalled();
  });
});

describe("another message", () => {
  it("starts the reply afresh, with the priority setting cleared", async () => {
    const { show } = renderCard();
    openReply();
    fireEvent.click(screen.getByRole("checkbox", { name: "High priority" }));
    fireEvent.click(screen.getByRole("button", { name: "Cc" }));
    attach();
    show(memoryInboxMessage({ id: "m2", accountEmail: "owner@example.com", subject: "Other", fromEmail: "other@example.com", sender: "Other Sender", recipients: ["owner@example.com"] }));
    expect(screen.queryByRole("button", { name: "Save draft" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Reply" }));
    expect(screen.getByRole("button", { name: "Remove Other Sender" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cc" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("checkbox", { name: "High priority" })).not.toBeChecked();
    expect(screen.queryByText("notes.txt")).toBeNull();
  });
});

describe("forward", () => {
  it("saves the forward with the flushed To field, uploads files and reports the saved draft", async () => {
    renderCard();
    openForward();
    attach();
    await press("Save draft");
    expect(calls).toEqual([
      ["saveForwardDraft", "m1", { toEmails: ["fwd@example.com"], ccEmails: [], bccEmails: [], note: "FYI", composeSignature: composedSignature }],
      ["uploadDraftAttachment", "d2", file],
    ]);
    expect(onManualDraftSaved).toHaveBeenCalledWith(expect.objectContaining({ id: "d2", attachments: [attachment] }));
    expect(toast).toHaveBeenCalledWith({ tone: "success", body: "Draft saved.", durationMs: 4000 });
    expect(screen.queryByRole("button", { name: "Save draft" })).toBeNull();
  });

  it("saves, sets priority, uploads, reports the draft and then sends it", async () => {
    renderCard();
    openForward();
    fireEvent.click(screen.getByRole("checkbox", { name: "High priority" }));
    attach();
    await press("Send");
    expect(calls).toEqual([
      ["saveForwardDraft", "m1", { toEmails: ["fwd@example.com"], ccEmails: [], bccEmails: [], note: "FYI", composeSignature: composedSignature }],
      ["upsertComposeDraft", "d2", { highPriority: true, expectedUpdatedAt: "v1" }],
      ["uploadDraftAttachment", "d2", file],
      ["onSendDraft", "d2", { toEmails: ["sender@example.com"], ccEmails: [], bccEmails: [], replyMode: "sender_only", suggestedReply: "Thanks", expectedUpdatedAt: "v2" }, { savedDraft: expect.objectContaining({ id: "d2", updatedAt: "v2", attachments: [attachment] }) }],
    ]);
    expect(onManualDraftSaved).toHaveBeenCalledWith(expect.objectContaining({ id: "d2", highPriority: true }));
    expect(toast).toHaveBeenCalledWith({ tone: "success", body: "Forward sent.", durationMs: 4000 });
  });

  it("keeps the forward open when an upload fails after the save", async () => {
    uploadDraftAttachment.answer = (async () => { throw new Error("Upload refused."); });
    renderCard();
    openForward();
    attach();
    await press("Send");
    expect(calls.map(call => call[0])).toEqual(["saveForwardDraft", "uploadDraftAttachment"]);
    expect(onManualDraftSaved).not.toHaveBeenCalled();
    expect(onSendDraft).not.toHaveBeenCalled();
    expect(screen.getByText("Upload refused.")).toBeInTheDocument();
    expect(screen.getByText("notes.txt")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
  });

  it("keeps the forward open with its fields when the host does not confirm the send", async () => {
    onSendDraft.answer = (async () => false);
    renderCard();
    openForward();
    fireEvent.click(screen.getByRole("checkbox", { name: "High priority" }));
    await press("Send");
    expect(calls.map(call => call[0])).toEqual(["saveForwardDraft", "upsertComposeDraft", "onSendDraft"]);
    expect(onManualDraftSaved).toHaveBeenCalled();
    expect(screen.getByText("Your forward was saved, but sending was not confirmed. Review the draft before trying again.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove fwd@example.com" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "High priority" })).toBeChecked();
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
    expect(toast).not.toHaveBeenCalled();
    // A retry saves over the same version, so a forward that did go out is not saved and sent again.
    calls.length = 0;
    await press("Send");
    expect(calls[0]).toEqual(["saveForwardDraft", "m1", { toEmails: ["fwd@example.com"], ccEmails: [], bccEmails: [], note: "FYI", composeSignature: composedSignature, expectedUpdatedAt: "v2" }]);
  });

  it("stops before uploading when the priority write is not confirmed", async () => {
    upsertComposeDraft.answer = (async () => ({}));
    renderCard();
    openForward();
    fireEvent.click(screen.getByRole("checkbox", { name: "High priority" }));
    attach();
    await press("Save draft");
    expect(calls.map(call => call[0])).toEqual(["saveForwardDraft", "upsertComposeDraft"]);
    expect(screen.getByText("Could not save the priority setting.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Save draft" })).toBeEnabled());
  });
});
