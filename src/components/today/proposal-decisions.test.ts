import { afterEach, describe, expect, it, vi } from "vitest";
import { announceChange, onChange } from "@/lib/change-events";
import { createHttpTransport } from "@/lib/product-transport/http";
import { createMemoryTransport } from "@/lib/product-transport/memory";
import type { ReviewPacketSummary } from "@/lib/types";
import { calendarSiblings, decideProposal, decideProposals, listedCalendarSiblings, proposalDecisionBody, recordTodayProposalOutcome, rejectAllChanges, type DecidedProposal } from "./proposal-decisions";

afterEach(() => {
  window.localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const packet = (id: string, input: Partial<ReviewPacketSummary> = {}): ReviewPacketSummary => ({
  id, title: `Create note: ${id}`, summary: "", reason: "", status: "pending", updatedAt: "v1",
  mutations: [{ id: `${id}-a`, kind: "create_note" }, { id: `${id}-b`, kind: "create_note" }], ...input,
} as ReviewPacketSummary);
const event = (id: string, startsAt = "2026-12-18") => packet(id, {
  title: "Invitation: Design review", mutations: [{ id: `${id}-m`, kind: "create_calendar_item", calendarItem: { title: "Design review", startsAt } }] as never,
});

describe("the request a decision sends", () => {
  it("keeps each surface's fields in the order the route received them", () => {
    // Today's dismiss, as it was sent before.
    expect(JSON.stringify(proposalDecisionBody(rejectAllChanges(packet("p1")))))
      .toBe(JSON.stringify({ action: "reject_selected", selectedMutationIds: ["p1-a", "p1-b"], expectedUpdatedAt: "v1", mutationOnly: true }));
    // A relationship tag.
    expect(JSON.stringify(proposalDecisionBody({ action: "approve_selected", target: { id: "p1", updatedAt: "v1" }, selectedMutationIds: ["t1"], mutationOnly: true, destination: "relationships" })))
      .toBe(JSON.stringify({ action: "approve_selected", selectedMutationIds: ["t1"], expectedUpdatedAt: "v1", mutationOnly: true, destination: "relationships" }));
    // The review inbox's supersede.
    expect(JSON.stringify(proposalDecisionBody({ action: "supersede", target: { id: "p1", updatedAt: "v1" } })))
      .toBe(JSON.stringify({ action: "supersede", expectedUpdatedAt: "v1" }));
  });

  it("lets an edit's fields replace the selection but never the concurrency fields, as the review inbox did", () => {
    const item: Record<string, unknown> = { mutationId: "m1", title: "Renamed", selectedMutationIds: ["m1"] };
    const extra: Record<string, unknown> = { expectedUpdatedAt: "forged", destination: "elsewhere", mergeInto: "p2" };
    const review = (selected: string[] | undefined, mutations: number, approve: boolean, proposalId: string | undefined, destination: string | undefined) => ({
      before: JSON.stringify({
        action: approve ? "approve_selected" : "update_item", selectedMutationIds: selected, ...item, ...extra, expectedUpdatedAt: "v1", mutationOnly: mutations > 0,
        ...(approve && !mutations ? { expectedKnowledgeRevisions: { k1: 2 } } : {}), ...(proposalId ? {} : { destination }),
      }),
      after: JSON.stringify(proposalDecisionBody({
        action: approve ? "approve_selected" : "update_item", target: { id: "p1", updatedAt: "v1" }, selectedMutationIds: selected, fields: { ...item, ...extra }, mutationOnly: mutations > 0,
        ...(approve && !mutations ? { expectedKnowledgeRevisions: { k1: 2 } } : {}), ...(proposalId ? {} : { destination }),
      })),
    });
    for (const args of [[["m1"], 1, false, undefined, "knowledge"], [undefined, 0, true, "p1", "work"], [undefined, 0, true, undefined, undefined]] as const) {
      const { before, after } = review(args[0] as string[] | undefined, args[1], args[2], args[3], args[4]);
      expect(after).toBe(before);
    }
  });
});

describe("calendar siblings", () => {
  it("are the loaded Proposals for the same event; other Proposals stand alone", () => {
    const loaded = [event("a"), event("b"), event("c", "2026-12-19"), packet("d")];
    expect(calendarSiblings(loaded[0], loaded).map(item => item.id)).toEqual(["a", "b"]);
    expect(calendarSiblings(loaded[3], loaded).map(item => item.id)).toEqual(["d"]);
    expect(calendarSiblings(event("e"), loaded).map(item => item.id)).toEqual(["a", "b"]);
  });
});

describe("calendar siblings on a review list", () => {
  const row = (packet: ReviewPacketSummary, input: { status?: string; item_type?: string; kind?: "proposal" | "email_reply" } = {}) =>
    ({ kind: input.kind ?? "proposal", id: packet.id, item_type: input.item_type ?? packet.mutations[0].kind, status: input.status ?? "pending" });
  it("reads the open calendar rows and keeps those for the same event; a row that cannot be read is left out", async () => {
    const saved = [event("a"), event("b"), event("c", "2026-12-19"), packet("d"), event("e"), event("f"), event("g")];
    const read = vi.fn(async (id: string) => { if (id === "f") throw new Error("offline"); return saved.find(item => item.id === id); });
    const rows = [row(saved[0]), row(saved[1]), row(saved[2]), row(saved[3]), row(saved[4], { status: "rejected" }), row(saved[5]), row(saved[6], { kind: "email_reply" })];
    expect((await listedCalendarSiblings(saved[0], rows, read)).map(item => item.id)).toEqual(["b"]);
    expect(read.mock.calls.map(([id]) => id)).toEqual(["b", "c", "f"]);
    read.mockClear();
    expect(await listedCalendarSiblings(saved[3], rows, read)).toEqual([]);
    expect(read).not.toHaveBeenCalled();
  });
});

describe("deciding", () => {
  it("decides others alongside once the first is saved, following up once; a refused one is left out", async () => {
    const transport = createMemoryTransport({ proposals: [event("a"), event("b"), { ...event("c"), updatedAt: "v2" }] });
    const onDecided = vi.fn<(decided: DecidedProposal[]) => void>();
    const review = vi.fn();
    const stop = onChange("review", review);
    await decideProposal(transport.proposals, rejectAllChanges(event("a")), { onDecided, todayOwner: "owner-1", notifyReview: true }, [rejectAllChanges(event("b")), rejectAllChanges(event("c"))]);
    expect(onDecided.mock.calls.map(([decided]) => decided.map(({ proposal }) => proposal.id))).toEqual([["a", "b"]]);
    expect(Object.keys(JSON.parse(window.localStorage.getItem("albarque:today-state:v1:owner-1")!).dismissed)).toEqual(["proposal:a", "proposal:b"]);
    expect(review).toHaveBeenCalledOnce();
    const decide = vi.spyOn(transport.proposals, "decide");
    await expect(decideProposal(transport.proposals, rejectAllChanges(event("a")), { onDecided }, [rejectAllChanges({ ...event("c"), updatedAt: "v2" })])).rejects.toMatchObject({ status: 409 });
    stop();
    expect(decide).toHaveBeenCalledOnce();
    expect(transport.proposalStore.get("c")?.status).toBe("pending");
    expect(onDecided).toHaveBeenCalledOnce();
  });


  it("decides through the transport, then runs the caller's follow-ups in order", async () => {
    const transport = createMemoryTransport({ proposals: [packet("p1")], now: () => Date.parse("2026-12-16T09:00:00.000Z") });
    const steps: string[] = [];
    const stops = [
      onChange("todayState", () => steps.push("today state")),
      onChange("proposalResolved", event => steps.push(`resolved ${JSON.stringify((event as CustomEvent).detail)}`)),
      onChange("review", () => steps.push("review")),
    ];
    const decided = await decideProposal(transport.proposals, { action: "approve_selected", target: { id: "p1", updatedAt: "v1" }, selectedMutationIds: ["p1-a", "p1-b"], mutationOnly: true }, {
      onDecided: ([result]) => steps.push(`decided ${result.proposal.status}`),
      todayOwner: "owner-1",
      refreshWorkspace: async () => { steps.push("workspace"); },
      notifyReview: true,
    });
    stops.forEach(stop => stop());
    expect(decided.proposal.status).toBe("approved");
    expect(steps).toEqual([
      "decided approved", "today state",
      `resolved ${JSON.stringify({ ownerId: "owner-1", id: "p1", title: "Create note: p1", status: "approved", updatedAt: "2026-12-16T09:00:00.000Z" })}`,
      "workspace", "review",
    ]);
    expect(JSON.parse(window.localStorage.getItem("albarque:today-state:v1:owner-1")!).done["proposal:p1"])
      .toEqual({ key: "proposal:p1", card: "mail", title: "Create note: p1", completedAt: "2026-12-16T09:00:00.000Z" });
  });

  it("runs only the follow-ups asked for, and none when the decision is refused", async () => {
    const transport = createMemoryTransport({ proposals: [packet("p1"), packet("p2")] });
    const review = vi.fn();
    const stop = onChange("review", review);
    const onDecided = vi.fn();
    await decideProposal(transport.proposals, { action: "reject_selected", target: { id: "p1", updatedAt: "v1" }, selectedMutationIds: ["p1-a"], mutationOnly: true }, { onDecided });
    expect(transport.proposalStore.get("p1")?.mutations.map(mutation => mutation.id)).toEqual(["p1-b"]);
    await expect(decideProposal(transport.proposals, { action: "reject_selected", target: { id: "p2", updatedAt: "stale" } }, { onDecided, notifyReview: true }))
      .rejects.toMatchObject({ status: 409 });
    stop();
    expect(onDecided).toHaveBeenCalledTimes(1);
    expect(review).not.toHaveBeenCalled();
    expect(window.localStorage.length).toBe(0);
  });

  it("stops before telling review projections when the workspace could not be reloaded", async () => {
    const transport = createMemoryTransport({ proposals: [packet("p1")] });
    const review = vi.fn();
    const stop = onChange("review", review);
    await expect(decideProposal(transport.proposals, rejectAllChanges(packet("p1")), { refreshWorkspace: () => Promise.reject(new Error("offline")), notifyReview: true }))
      .rejects.toThrow("offline");
    stop();
    expect(review).not.toHaveBeenCalled();
  });

  it("decides several at once, follows up once for those decided, and none when all were refused", async () => {
    const transport = createMemoryTransport({ proposals: [event("a"), { ...event("b"), updatedAt: "v2" }] });
    const onDecided = vi.fn<(decided: DecidedProposal[]) => void>();
    const decided = await decideProposals(transport.proposals, [rejectAllChanges(event("a")), rejectAllChanges(event("b"))], { onDecided, todayOwner: "owner-1" });
    expect(decided.map(({ proposal }) => proposal.id)).toEqual(["a"]);
    expect(onDecided.mock.calls[0][0].map(({ proposal }) => proposal.id)).toEqual(["a"]);
    expect(Object.keys(JSON.parse(window.localStorage.getItem("albarque:today-state:v1:owner-1")!).dismissed)).toEqual(["proposal:a"]);
    expect(await decideProposals(transport.proposals, [rejectAllChanges(event("a"))], { onDecided })).toEqual([]);
    expect(onDecided).toHaveBeenCalledTimes(1);
  });

  it("sends the product's request through the HTTP transport", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ proposal: packet("p1", { status: "rejected" }) }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetch);
    await decideProposal(createHttpTransport("owner-1").proposals, rejectAllChanges(packet("p1")));
    const [[url, init]] = fetch.mock.calls as unknown as Array<[string, RequestInit]>;
    expect([url, init.method, init.body]).toEqual(["/api/proposals/p1", "PATCH", JSON.stringify({ action: "reject_selected", selectedMutationIds: ["p1-a", "p1-b"], expectedUpdatedAt: "v1", mutationOnly: true })]);
  });
});

/** The hand-written recorder as it was before it used the lifecycle's record, to compare stored bytes. */
function recordBefore(result: { ownerId: string; id: string; title: string; status: string; updatedAt: string }) {
  if (!["approved", "rejected"].includes(result.status)) return;
  const storageKey = `albarque:today-state:v1:${result.ownerId}`;
  let state;
  try {
    const value = JSON.parse(window.localStorage.getItem(storageKey) ?? "null");
    state = value?.done && value?.dismissed && value?.cards ? value : undefined;
  } catch { state = undefined; }
  state ??= { done: {}, dismissed: {}, cards: {} };
  const key = "proposal:" + result.id;
  const next = result.status === "approved" ? { ...state, done: { ...state.done, [key]: { key, card: "mail", title: result.title, completedAt: result.updatedAt } } }
    : { ...state, dismissed: { ...state.dismissed, [key]: { key, card: "mail", title: result.title, dismissedAt: result.updatedAt } } };
  try { window.localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* as before */ }
  announceChange("todayState", storageKey);
  announceChange("proposalResolved", result);
}
describe("recording a Proposal's outcome in Today", () => {
  const key = "albarque:today-state:v1:owner-1";
  const stored = [
    null,
    "not json",
    JSON.stringify({ done: {}, dismissed: {} }),
    JSON.stringify({ done: { "task:t1": true, "proposal:p1": true }, dismissed: { "email:m1": { key: "email:m1", card: "mail", title: "Hi", dismissedAt: "a" } }, cards: { mail: { day: "d", ids: ["proposal:p1"], unseen: [] } }, pinned: { "proposal:p1": true } }),
    // Saved earlier with the same facts in another order, and with an extra field.
    JSON.stringify({ done: { "proposal:p1": { title: "Old", card: "mail", key: "proposal:p1", completedAt: "t" } }, dismissed: { "proposal:p1": { dismissedAt: "t", title: "Create note: p1", key: "proposal:p1", card: "mail", emailId: "m9" } }, cards: {} }),
  ];
  const outcomes = ["approved", "rejected", "partially_approved", "superseded"].map(status => ({ ownerId: "owner-1", id: "p1", title: "Create note: p1", status, updatedAt: "2026-12-16T09:00:00.000Z" }));
  it("stores the same bytes and announces the same changes as the hand-written recorder did", () => {
    for (const saved of stored) for (const outcome of outcomes) {
      const run = (record: typeof recordBefore) => {
        window.localStorage.clear();
        if (saved !== null) window.localStorage.setItem(key, saved);
        const events: string[] = [];
        const stops = [onChange("todayState", e => events.push(`state ${(e as CustomEvent).detail}`)), onChange("proposalResolved", e => events.push(`resolved ${JSON.stringify((e as CustomEvent).detail)}`))];
        record(outcome);
        stops.forEach(stop => stop());
        return { stored: window.localStorage.getItem(key), events };
      };
      expect(run(recordTodayProposalOutcome)).toEqual(run(recordBefore));
    }
  });
  it("still announces the outcome when local storage refuses the write", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("full"); });
    const events: string[] = [];
    const stop = onChange("proposalResolved", () => events.push("resolved"));
    recordTodayProposalOutcome(outcomes[1]);
    stop();
    expect(events).toEqual(["resolved"]);
  });
});
