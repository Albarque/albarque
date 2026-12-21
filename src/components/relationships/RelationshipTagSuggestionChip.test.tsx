// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, it, vi } from "vitest";
import { onChange } from "@/lib/change-events";
import { ProductTransportProvider } from "@/lib/product-transport/context";
import { createMemoryTransport } from "@/lib/product-transport/memory";
import type { RelationshipTagSuggestion, ReviewPacketSummary } from "@/lib/types";
import messages from "../../../messages/en.json";
import { RelationshipTagSuggestionChip } from "./RelationshipTagSuggestionChip";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});
const suggestion: RelationshipTagSuggestion = { id: "mu-tag", proposalId: "p-tags", contactId: "c1", tagId: "tag-1", tagLabel: "Client", reason: "Works with you", evidence: [], updatedAt: "v1" };
const proposal = { id: "p-tags", title: "Tag Ana", summary: "", reason: "", status: "pending", updatedAt: "v1", mutations: [{ id: "mu-tag", kind: "add_relationship_tag" }, { id: "mu-other", kind: "add_relationship_tag" }] } as ReviewPacketSummary;

function chip(updatedAt = "v1") {
  const transport = createMemoryTransport({ proposals: [{ ...proposal, updatedAt }] });
  const onResolved = vi.fn();
  render(<NextIntlClientProvider locale="en" messages={messages}>
    <ProductTransportProvider transport={transport}><RelationshipTagSuggestionChip suggestion={suggestion} onResolved={onResolved} /></ProductTransportProvider>
  </NextIntlClientProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Review suggested tag Client" }));
  return { transport, onResolved };
}

it("confirms the one tag as a Proposal decision, tells tag lists, and records nothing in Today", async () => {
  const reviewed = vi.fn();
  const stop = onChange("review", reviewed);
  const { transport, onResolved } = chip();
  fireEvent.click(screen.getByRole("button", { name: "Confirm Client" }));
  await waitFor(() => expect(onResolved).toHaveBeenCalledOnce());
  stop();
  expect(transport.mailbox.requests).toEqual([{ area: "proposals", operation: "decide", args: ["p-tags", {
    action: "approve_selected", selectedMutationIds: ["mu-tag"], expectedUpdatedAt: "v1", mutationOnly: true, destination: "relationships",
  }] }]);
  expect(reviewed).toHaveBeenCalledOnce();
  expect(window.localStorage.length).toBe(0);
  expect(screen.getByRole("button", { name: "Review suggested tag Client" })).toBeTruthy();
});

it("shows the refusal when the Proposal changed since", async () => {
  const { onResolved } = chip("v2");
  fireEvent.click(screen.getByRole("button", { name: "Dismiss Client suggestion" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("This proposal changed. Reopen it and try again.");
  expect(onResolved).not.toHaveBeenCalled();
});
