import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { NotificationRuleSuggestion } from "./notification-rule-suggestion";

vi.mock("next-intl", () => ({ useLocale: () => "en" }));
vi.mock("@/lib/product-transport/context", () => ({ useProductTransport: () => ({ mailTriageRules: {} }) }));
vi.mock("@/components/email/category-manager-cache", () => ({ useCategoryManagerCache: () => ({ invalidate: vi.fn() }) }));
vi.mock("../EmailSourcePreviewSheet", () => ({
  EmailSourcePreviewSheet: ({ emailId }: { emailId: string }) => <p>Preview for {emailId}</p>,
}));

const dialogPrototype = HTMLDialogElement.prototype;
const originalShowModal = Object.getOwnPropertyDescriptor(dialogPrototype, "showModal");
afterEach(() => {
  if (originalShowModal) Object.defineProperty(dialogPrototype, "showModal", originalShowModal);
  else Reflect.deleteProperty(dialogPrototype, "showModal");
});

it("describes the rule effect and scope, and mounts the message before opening its preview", async () => {
  const modalContents: string[] = [];
  Object.defineProperty(dialogPrototype, "showModal", {
    configurable: true,
    value(this: HTMLDialogElement) {
      modalContents.push(this.textContent ?? "");
      this.open = true;
    },
  });
  render(<NotificationRuleSuggestion proposal={{
    mailbox: "Test inbox", sender: "sender@example.test", pattern: "Notice", groups: [],
    matches: [{ id: "sample-1", subject: "Sample email", receivedAt: "2026-12-17T09:00:00Z" }],
  }} />);

  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Review suggested rule" }));
  expect(screen.getByRole("dialog", { name: "Review suggested rule" })).toHaveAccessibleDescription(
    "Future mail only Route to FYI and skip AI triage. Warnings and requests follow normal triage.",
  );

  await user.click(screen.getByRole("button", { name: /^Sample email\b/ }));
  expect(modalContents[1]).toContain("Preview for sample-1");
});
