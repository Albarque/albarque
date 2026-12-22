import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { ProductTransportProvider } from "@/lib/product-transport/context";
import type { PendingEmailDraft } from "@/lib/types";
import { useEmailWorkflow } from "./use-email-workflow";

/**
 * How the workspace's send treats a draft its caller has just saved: it sends that version
 * without saving it again when the saved draft already holds what the send would save.
 */
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** A forward draft on a fake server whose saves move its version, as the real one does. */
function fakeServer() {
  let version = 1;
  const stored: PendingEmailDraft = {
    id: "d2", ownerId: "u1", draftKind: "forward", state: "draft", provider: "gmail", fromEmail: "owner@example.com",
    toEmail: "fwd@example.com", toEmails: ["fwd@example.com"], ccEmails: [], bccEmails: [], replyMode: "sender_only",
    subject: "Fwd: Hello", summary: "", suggestedReply: "FYI\n\n---------- Forwarded message ----------", actionItems: [], attachments: [],
    receivedAt: "2026-12-01T00:00:00.000Z", updatedAt: "v1",
  };
  const current = () => ({ ...stored, updatedAt: `v${version}` });
  /** The card's forward save: refused when the draft moved past the version the card saved. */
  const saveForward = (expectedUpdatedAt?: string) => {
    if (expectedUpdatedAt && expectedUpdatedAt !== current().updatedAt) throw new Error("Forward draft changed. Refresh and review before saving.");
    version += 1;
    return current();
  };
  const patch = vi.fn(async (_id: string, body: { expectedUpdatedAt?: string }) => {
    if (body.expectedUpdatedAt && body.expectedUpdatedAt !== current().updatedAt) return json({ error: "Draft changed. Refresh and review before saving." }, 409);
    version += 1;
    return json({ ok: true, draft: current() });
  });
  // The send request fails, and the read-back shows the draft was not sent.
  const sendEmailDraft = vi.fn(async () => { throw new Error("Network error."); });
  const getEmailDraftSnapshot = vi.fn(async () => current());
  const list = vi.fn(async () => json({}));
  const transport = {
    desk: { emailSetup: { drafts: { patch, list }, connectors: { list }, messages: { list }, summaries: { list } } },
    mailDrafts: { sendEmailDraft, getEmailDraftSnapshot },
  };
  return { transport, saveForward, patch, sendEmailDraft, current };
}

function renderWorkflow(transport: unknown) {
  const core = {
    loadedWorkspace: { emailDrafts: [], emailMessages: [] },
    workspace: null,
    hydrated: { current: false },
    hydrationRevision: 0,
    updateWorkspaceState: vi.fn(),
  };
  const wrapper = ({ children }: { children: ReactNode }) => <ProductTransportProvider transport={transport as never}>{children}</ProductTransportProvider>;
  return renderHook(() => useEmailWorkflow(core as never, "u1"), { wrapper }).result;
}

function sendBody(saved: PendingEmailDraft) {
  return { toEmails: saved.toEmails!, ccEmails: saved.ccEmails!, bccEmails: saved.bccEmails!, replyMode: saved.replyMode!, suggestedReply: saved.suggestedReply, expectedUpdatedAt: saved.updatedAt };
}

describe("sendPendingEmailDraft after the caller's own save", () => {
  it("sends the saved version without saving it again, so a retry from that version is accepted", async () => {
    const server = fakeServer();
    const workflow = renderWorkflow(server.transport);
    const saved = server.saveForward();
    let confirmed: boolean | undefined;
    await act(async () => { confirmed = await workflow.current.sendPendingEmailDraft(saved.id, sendBody(saved), { savedDraft: saved }); });
    expect(confirmed).toBe(false);
    expect(server.patch).not.toHaveBeenCalled();
    expect(server.sendEmailDraft).toHaveBeenCalledWith("d2", "Could not send draft.", { expectedUpdatedAt: saved.updatedAt }, { resolveWhenQueued: true });
    // The card's retry saves over the version it saved.
    expect(() => server.saveForward(saved.updatedAt)).not.toThrow();
  });

  it("saves again when the saved draft does not hold what the send would save", async () => {
    const server = fakeServer();
    const workflow = renderWorkflow(server.transport);
    const saved = server.saveForward();
    await act(async () => { await workflow.current.sendPendingEmailDraft(saved.id, { ...sendBody(saved), ccEmails: ["cc@example.com"] }, { savedDraft: saved }); });
    expect(server.patch).toHaveBeenCalledWith("d2", expect.objectContaining({ ccEmails: ["cc@example.com"], expectedUpdatedAt: saved.updatedAt }));
    expect(server.sendEmailDraft).toHaveBeenCalledWith("d2", "Could not send draft.", { expectedUpdatedAt: server.current().updatedAt }, { resolveWhenQueued: true });
  });

  it("saves again when the caller passes no saved draft, as before", async () => {
    const server = fakeServer();
    const workflow = renderWorkflow(server.transport);
    const saved = server.saveForward();
    await act(async () => { await workflow.current.sendPendingEmailDraft(saved.id, sendBody(saved)); });
    expect(server.patch).toHaveBeenCalledTimes(1);
    // The second save moved the version, so a retry from the card's saved version is refused.
    expect(() => server.saveForward(saved.updatedAt)).toThrow("Forward draft changed. Refresh and review before saving.");
  });
});
