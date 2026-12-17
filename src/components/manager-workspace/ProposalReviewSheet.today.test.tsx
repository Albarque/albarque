// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { AssistantIdentityProvider } from "../primitives/assistant-identity";
import { ProposalReviewSheet } from "./ProposalReviewSheet";
import en from "../../../messages/en.json";
import type { ReviewPacketSummary } from "@/lib/types";

it("names a proposed organization above its collapsed evidence in Today", () => {
  const packet = {
    id: "proposal", title: "Example Office", reason: "Useful contact", summary: "", status: "pending",
    createdAt: "2026-12-17", updatedAt: "2026-12-17", source: { type: "email" }, sources: [], dependencies: [],
    mutations: [{ id: "org", kind: "create_contact", contact: { label: "Example Office", entityType: "organization" } }],
    selectedMutationIds: ["org"], canApproveSelected: true,
  } as unknown as ReviewPacketSummary;
  render(<NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
    <AssistantIdentityProvider name="Alba">
      <ProposalReviewSheet today embedded fullEvidence contextual packet={packet} focusedConversationKey={null}
        busy={false} editingMutationId={null} editingTitle="" onClose={vi.fn()} onOpenEmail={vi.fn()}
        onEditMutation={vi.fn()} onEditingTitleChange={vi.fn()} onPatch={vi.fn()} onRevise={vi.fn()} />
    </AssistantIdentityProvider>
  </NextIntlClientProvider>);

  const title = screen.getByRole("heading", { name: "Example Office" });
  expect(title.parentElement).toHaveTextContent("Create relationship");
  const evidence = screen.getByText("Source evidence").closest("details")!;
  expect(evidence).not.toHaveAttribute("open");
  expect(title.compareDocumentPosition(evidence) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});
