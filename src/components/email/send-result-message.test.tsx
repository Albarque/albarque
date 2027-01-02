import { act, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/primitives/Toast";
import { EMAIL_SEND_QUEUED_EVENT } from "@/lib/email-send-events";
import messages from "../../../messages/en.json";
import { EmailSendSafetyProvider } from "./EmailSendSafetyProvider";

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it.each([
  ["completed", messages.emailSend.sent],
  ["failed", messages.emailSend.failed],
])("says how a send ended once it leaves the queue: %s", async (state, text) => {
  vi.useFakeTimers();
  const at = new Date(Date.now() - 1000).toISOString();
  const send = { id: "send", draftId: "draft", subject: "Hello", sendAt: at, undoUntil: at, state: "pending" };
  // Like a browser, a request takes a moment and is dropped when its signal is aborted.
  vi.stubGlobal("fetch", (url: string, { signal }: RequestInit = {}) => new Promise((resolve, reject) => {
    signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
    setTimeout(() => resolve(Response.json(String(url).endsWith("/send") ? { send: { ...send, state } } : { enabled: true, undoSeconds: 10, sends: [] })), 50);
  }));
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <ToastProvider><EmailSendSafetyProvider userId="me">{null}</EmailSendSafetyProvider></ToastProvider>
    </NextIntlClientProvider>,
  );
  await act(() => vi.advanceTimersByTimeAsync(100));
  act(() => { window.dispatchEvent(new CustomEvent(EMAIL_SEND_QUEUED_EVENT, { detail: { ownerId: "me", send } })); });
  // Short steps, so the page updates between the list and the final state as it does in the app.
  for (let step = 0; step < 300; step++) await act(() => vi.advanceTimersByTimeAsync(20));
  expect(screen.getAllByText(text).length).toBeGreaterThan(0);
});
