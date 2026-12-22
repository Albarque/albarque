// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createMemoryTransport } from "@/lib/product-transport/memory";
import { onChange } from "@/lib/change-events";
import { ProductTransportProvider } from "@/lib/product-transport/context";
import type { ApprovalItem } from "@/lib/approval-inbox";
import type { ReviewPacketSummary, Workspace } from "@/lib/types";
import messages from "../../../messages/en.json";
import { ApprovalInbox } from "./ApprovalInbox";
import type { ManagerWorkspaceValue } from "./ManagerWorkspaceProvider";
import { ManagerWorkspaceContext } from "./manager-workspace-context";

vi.mock("next/navigation", () => ({ usePathname: () => "/proposals", useSearchParams: () => new URLSearchParams() }));
const dialogPrototype = HTMLDialogElement.prototype;
const originalShowModal = Object.getOwnPropertyDescriptor(dialogPrototype, "showModal");
beforeEach(() => {
  Object.defineProperty(dialogPrototype, "showModal", { configurable: true, value(this: HTMLDialogElement) { this.open = true; } });
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
  if (originalShowModal) Object.defineProperty(dialogPrototype, "showModal", originalShowModal);
  else Reflect.deleteProperty(dialogPrototype, "showModal");
});

const event = (id: string, updatedAt = "v1") => ({
  id, title: "Invitation: Design review", summary: "", reason: "From mail", status: "pending", updatedAt,
  mutations: [{ id: `mu-${id}`, kind: "create_calendar_item", title: "Design review", calendarItem: { title: "Design review", startsAt: "2026-12-18" } }],
  selectedMutationIds: [`mu-${id}`], dependencies: [], canApproveSelected: true,
} as unknown as ReviewPacketSummary);
const row = (packet: ReviewPacketSummary): ApprovalItem => ({
  kind: "proposal", id: packet.id, title: packet.title, reason: packet.reason, status: "pending", created_at: "c", updated_at: packet.updatedAt,
  queue_updated_at: null, item_type: "create_calendar_item", source_label: "Mail", group_key: packet.id, due_at: null, priority: "normal",
  view: "suggested", snoozed_until: null, dismissal_reason: null,
});

function inbox(packets: ReviewPacketSummary[], rows = packets.map(row)) {
  const memory = createMemoryTransport({ proposals: packets });
  const replacement = { id: "p-new", sourceId: "", status: "pending" };
  const approvalsApi = {
    listApprovals: vi.fn(async () => ({ items: rows, total: rows.length, counts: { suggested: rows.length, later: 0, history: 0, attention: rows.length }, nextCursor: null })),
    getApprovalDetail: vi.fn(async (_kind: string, id: string) => ({ item: rows.find(item => item.id === id), proposal: memory.proposalStore.get(id) })),
    reviseApproval: vi.fn(async (body: { clientTurnId: string }) => ({ workspace: { proposalBatches: [{ ...replacement, sourceId: body.clientTurnId }] } })),
  };
  const get = vi.fn(async () => ({ workspace: { contacts: [] } }));
  const transport = {
    ...memory,
    approvalsApi: { ...memory.approvalsApi, ...approvalsApi },
    workspaceOps: { ...memory.workspaceOps, workspace: { ...memory.workspaceOps.workspace, get } },
  } as unknown as typeof memory;
  const decide = vi.spyOn(transport.proposals, "decide");
  const manager = { userId: "owner-1", workspace: { contacts: [] } as unknown as Workspace, updateWorkspaceState: vi.fn() } as unknown as ManagerWorkspaceValue;
  render(<NextIntlClientProvider locale="en" messages={messages}>
    <ManagerWorkspaceContext.Provider value={manager}>
      <ProductTransportProvider transport={transport}><ApprovalInbox destination="work" followLinks={false} /></ProductTransportProvider>
    </ManagerWorkspaceContext.Provider>
  </NextIntlClientProvider>);
  return { memory, approvalsApi, decide, get };
}
async function openFirst() {
  fireEvent.click((await screen.findAllByRole("button", { name: /Invitation: Design review/ }))[0]);
}

it("rejects the other listed Proposals for the same calendar event with the one dismissed", async () => {
  const other = { ...event("p-other"), mutations: [{ id: "mu-other", kind: "create_note", title: "Notes" }] } as unknown as ReviewPacketSummary;
  const { memory, decide } = inbox([event("p1"), event("p2", "v2"), { ...event("p3"), mutations: [{ id: "mu-p3", kind: "create_calendar_item", title: "Design review", calendarItem: { title: "Design review", startsAt: "2026-12-19" } }] } as unknown as ReviewPacketSummary, other]);
  await openFirst();
  fireEvent.click(await screen.findByRole("button", { name: "Dismiss" }));
  await waitFor(() => expect(memory.proposalStore.get("p2")?.status).toBe("rejected"));
  expect(decide.mock.calls).toEqual([
    ["p1", { action: "reject_selected", selectedMutationIds: ["mu-p1"], expectedUpdatedAt: "v1", mutationOnly: true, destination: "work" }],
    ["p2", { action: "reject_selected", selectedMutationIds: ["mu-p2"], expectedUpdatedAt: "v2", mutationOnly: true, destination: "work" }],
  ]);
  expect(memory.proposalStore.list().map(packet => packet.status)).toEqual(["rejected", "rejected", "pending", "pending"]);
  await waitFor(() => expect(Object.keys(JSON.parse(window.localStorage.getItem("albarque:today-state:v1:owner-1")!).dismissed)).toEqual(["proposal:p1", "proposal:p2"]));
});

it("tells other views when a revision supersedes the Proposal", async () => {
  const reviewed = vi.fn();
  const stop = onChange("review", reviewed);
  const { memory, approvalsApi } = inbox([{ ...event("p1"), source: { type: "chat" } } as unknown as ReviewPacketSummary]);
  await openFirst();
  fireEvent.change(await screen.findByRole("textbox", { name: /revis/i }), { target: { value: "Make it Friday" } });
  fireEvent.click(screen.getByRole("button", { name: /to revise/ }));
  await waitFor(() => expect(memory.proposalStore.get("p1")?.status).toBe("superseded"));
  await waitFor(() => expect(reviewed).toHaveBeenCalled());
  stop();
  expect(approvalsApi.reviseApproval).toHaveBeenCalledOnce();
  // The notice reloads this list too, once.
  await waitFor(() => expect(approvalsApi.listApprovals).toHaveBeenCalledTimes(2));
  expect(window.localStorage.getItem("albarque:today-state:v1:owner-1")).toBeNull();
});
