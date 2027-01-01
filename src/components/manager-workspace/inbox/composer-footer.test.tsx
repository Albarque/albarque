import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import en from "@/messages/en.json";
import { normalizeEmailDraftingPreferences } from "@/lib/email-drafting-preferences";
import type { InboxMessageListItem } from "@/lib/types";
import { EmailMessageCard } from "./email-message-card";

const api = vi.hoisted(() => ({ detail: vi.fn(), save: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/api/email-messages", () => ({
  getEmailMessageBody: vi.fn().mockResolvedValue(undefined),
  getEmailMessageDetail: api.detail,
  saveManualDraft: api.save,
}));
vi.mock("@/components/email/EmailConversationReader", () => ({ EmailConversationReader: () => null }));
vi.mock("./reply-presentation-editor", () => ({ ReplyPresentationEditor: () => null }));

const message: InboxMessageListItem = {
  id: "footer", fromEmail: "teacher@example.com", sender: "Teacher", recipients: ["owner@example.com"],
  subject: "Reply needed", preview: "Can you reply?", attachments: [], receivedAt: "2026-10-26T00:00:00Z",
  workflowState: "suggestions", replyState: "none", workState: "none", recommendedAction: "reply",
  urgencyReasons: [], managerSentence: "", linkedRecordCount: 0, cardPreview: "", cardContentFlags: [],
  verificationMatched: false,
  triage: {
    queue: "needs_reply", priority: "medium", disposition: "inbox", flags: [], reason: "", summary: "",
    suggestedAction: "", labels: [], suggestedLabels: [], dismissedLabels: [], source: "system",
    userLockedFields: [], version: 1,
  },
};
const onDraft = vi.fn();

function renderCard() {
  render(
    <NextIntlClientProvider locale="en" messages={en}>
      <EmailMessageCard userId="footer" message={message} availableLabels={[]}
        forwardSignature={{ closingPhrase: "Best", signatureName: "Owner" }}
        draftingPreferences={normalizeEmailDraftingPreferences({})}
        onSaveForwardSignature={vi.fn()} onCommand={vi.fn()} onDraft={onDraft} onReviseDraft={vi.fn()}
        onDraftChange={vi.fn()} onDraftReplyModeChange={vi.fn()} onRejectDraft={vi.fn()} onSaveDraft={vi.fn()}
        onSendDraft={vi.fn().mockResolvedValue(true)} onManualDraftSaved={vi.fn()} onTriageChange={vi.fn()} />
    </NextIntlClientProvider>,
  );
}
function footerOf(composer: HTMLElement) {
  return composer.querySelector<HTMLElement>(".om-composer-footer")!;
}
/** The names in the footer, in reading order. */
function controls(footer: HTMLElement) {
  return [...footer.querySelectorAll("button, label")].map((control) => control.textContent?.trim());
}

beforeEach(() => {
  vi.clearAllMocks();
  api.detail.mockResolvedValue({ ...message, bodyText: message.preview, thread: [] });
});

it("drafts an empty reply and revises a written one from the same place", async () => {
  renderCard();
  fireEvent.click(screen.getByRole("button", { name: "Reply" }));
  const footer = footerOf(screen.getByRole("group", { name: "Reply composer" }));
  const editor = await screen.findByLabelText("Manual reply for Reply needed");
  const rest = ["High priority", "Cancel", "Save draft", "Send"];

  expect(controls(footer)).toEqual(["Draft with Alba", ...rest]);
  expect(within(footer).getByRole("button", { name: "Draft with Alba" })).toBeEnabled();
  expect(within(footer).getByRole("button", { name: "Send" })).toBeDisabled();

  fireEvent.change(editor, { target: { value: "Tuesday works." } });
  expect(controls(footer)).toEqual(["Revise with Alba", ...rest]);
  expect(within(footer).getByRole("button", { name: "Revise with Alba" })).toBeEnabled();
  expect(within(footer).getByRole("button", { name: "Send" })).toBeEnabled();

  fireEvent.change(editor, { target: { value: "  " } });
  expect(controls(footer)).toEqual(["Draft with Alba", ...rest]);
});

it("offers Revise in the footer once Alba has drafted the reply", async () => {
  let finish!: (value: unknown) => void;
  onDraft.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
  renderCard();
  fireEvent.click(screen.getByRole("button", { name: "Reply" }));
  const footer = footerOf(screen.getByRole("group", { name: "Reply composer" }));
  fireEvent.click(within(footer).getByRole("button", { name: "Draft with Alba" }));
  expect(controls(footer)).toEqual(["High priority", "Cancel", "Save draft", "Send"]);

  finish({ ok: true, draft: { id: "draft", suggestedReply: "Tuesday works.", summary: "", updatedAt: "2026-10-26T01:00:00Z" } });
  await waitFor(() => expect(within(footer).getByRole("button", { name: "Revise with Alba" })).toBeEnabled());
});

it("keeps Cancel, Save draft and Send in one group in reply and forward", () => {
  renderCard();
  for (const [action, composer] of [["Reply", "Reply composer"], ["Forward", "Forward composer"]] as const) {
    fireEvent.click(screen.getByText(action));
    const footer = footerOf(screen.getByRole("group", { name: composer }));
    const delivery = footer.querySelector<HTMLElement>(":scope > .om-composer-delivery")!;
    expect(controls(delivery)).toEqual(["Cancel", "Save draft", "Send"]);
    expect(footer.lastElementChild).toBe(delivery);
    fireEvent.click(within(delivery).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("group", { name: composer })).not.toBeInTheDocument();
  }
});
