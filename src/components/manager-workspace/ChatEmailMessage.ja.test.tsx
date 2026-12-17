import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { expect, it, vi } from "vitest";
import messages from "../../../messages/ja.json";

const draft = { id: "11111111-1111-5111-8111-111111111111", accountId: "account", state: "draft", toEmails: ["office@example.com"], ccEmails: [], bccEmails: [], subject: "Hours", suggestedReply: "Hello", updatedAt: "v1" };
vi.mock("@/components/email/use-mail-accounts", () => ({ useMailAccounts: () => ({ loaded: true, error: false, enabled: true, primaryAccountId: "account", accounts: [{ id: "account", email: "owner@example.com", status: "connected", enabled: true }] }) }));
vi.mock("@/lib/api/email-drafts", () => ({ getStandaloneDraft: vi.fn(async () => null), upsertComposeDraft: vi.fn(async () => ({ draft })) }));
vi.mock("@/lib/mailbox-cache", () => ({ cacheMailboxDraft: vi.fn() }));
import { ChatEmailMessage } from "./ChatEmailMessage";

it("labels the draft fields in Japanese and tells a saved draft apart from the save button", async () => {
  render(<NextIntlClientProvider locale="ja" messages={messages}>
    <ChatEmailMessage ownerId="owner" sourceKey="message" body={"```email\nSubject: Hours\nTo: office@example.com\n\nHello\n```\n"} />
  </NextIntlClientProvider>);
  fireEvent.click(screen.getByRole("button", { name: "編集" }));
  await waitFor(() => expect(screen.getByRole("textbox", { name: "本文" })).toBeEnabled());
  expect(screen.getByRole("textbox", { name: "宛先" })).toHaveValue("office@example.com");
  expect(screen.getByRole("textbox", { name: "件名" })).toHaveValue("Hours");
  fireEvent.click(screen.getByRole("button", { name: "受信トレイの下書きに保存" }));
  expect(await screen.findByRole("button", { name: "受信トレイの下書きに保存しました" })).toBeDisabled();
});
