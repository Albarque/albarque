// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import { onChange } from "@/lib/change-events";
import { ProductTransportProvider } from "@/lib/product-transport/context";
import { createMemoryTransport } from "@/lib/product-transport/memory";
import type { RelationshipTagSuggestion, ReviewPacketSummary, Workspace } from "@/lib/types";
import messages from "../../../messages/en.json";
import type { ManagerWorkspaceValue } from "../manager-workspace/ManagerWorkspaceProvider";
import { ManagerWorkspaceContext } from "../manager-workspace/manager-workspace-context";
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

it("confirms the one tag as a Proposal decision and tells tag lists; outside the workspace it records nothing in Today", async () => {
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

describe("inside the workspace", () => {
  const saved = { contacts: [{ id: "c1" }] } as unknown as Workspace;
  function chipInWorkspace(mutations: ReviewPacketSummary["mutations"] = proposal.mutations) {
    const memory = createMemoryTransport({ proposals: [{ ...proposal, mutations }] });
    const get = vi.fn(async () => ({ workspace: saved }));
    const transport = { ...memory, workspaceOps: { ...memory.workspaceOps, workspace: { ...memory.workspaceOps.workspace, get } } } as typeof memory;
    let workspace = {} as Workspace;
    const updateWorkspaceState = vi.fn((update: (current: Workspace) => Workspace) => { workspace = update(workspace); });
    const manager = { userId: "owner-1", updateWorkspaceState } as unknown as ManagerWorkspaceValue;
    const onResolved = vi.fn();
    render(<NextIntlClientProvider locale="en" messages={messages}>
      <ManagerWorkspaceContext.Provider value={manager}>
        <ProductTransportProvider transport={transport}><RelationshipTagSuggestionChip suggestion={suggestion} onResolved={onResolved} /></ProductTransportProvider>
      </ManagerWorkspaceContext.Provider>
    </NextIntlClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Review suggested tag Client" }));
    return { get, onResolved, workspace: () => workspace };
  }

  it("reloads the workspace after confirming a tag, as the review inbox does", async () => {
    const { get, onResolved, workspace } = chipInWorkspace();
    fireEvent.click(screen.getByRole("button", { name: "Confirm Client" }));
    await waitFor(() => expect(onResolved).toHaveBeenCalledOnce());
    expect(get).toHaveBeenCalledOnce();
    expect(workspace()).toBe(saved);
  });

  it("records the decided Proposal's outcome in the owner's Today, as the review inbox does", async () => {
    const only = [{ id: "mu-tag", kind: "add_relationship_tag" }] as ReviewPacketSummary["mutations"];
    const confirmed = chipInWorkspace(only);
    fireEvent.click(screen.getByRole("button", { name: "Confirm Client" }));
    await waitFor(() => expect(confirmed.onResolved).toHaveBeenCalledOnce());
    const today = () => JSON.parse(window.localStorage.getItem("albarque:today-state:v1:owner-1")!);
    expect(Object.keys(today().done)).toEqual(["proposal:p-tags"]);
    cleanup();
    window.localStorage.clear();
    const dismissed = chipInWorkspace(only);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss Client suggestion" }));
    await waitFor(() => expect(dismissed.onResolved).toHaveBeenCalledOnce());
    expect(Object.keys(today().dismissed)).toEqual(["proposal:p-tags"]);
  });

  it("records nothing in Today while the Proposal still holds other tags", async () => {
    const { onResolved } = chipInWorkspace();
    fireEvent.click(screen.getByRole("button", { name: "Confirm Client" }));
    await waitFor(() => expect(onResolved).toHaveBeenCalledOnce());
    expect(window.localStorage.length).toBe(0);
  });

  it("does not reload the workspace after dismissing a tag", async () => {
    const { get, onResolved } = chipInWorkspace();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss Client suggestion" }));
    await waitFor(() => expect(onResolved).toHaveBeenCalledOnce());
    expect(get).not.toHaveBeenCalled();
  });
});
