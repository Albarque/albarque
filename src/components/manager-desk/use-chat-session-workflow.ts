"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import { useEffect } from "react";
import type { Workspace } from "@/lib/types";
import { ensureContinuousChatSession } from "./shared";
import type { WorkspaceCore } from "./use-workspace-core";
/**
 * Owns the continuous chat session lifecycle: rotating (compacting) the
 * session and polling /api/manager/context for rotation metadata.
 */
export function useChatSessionWorkflow(core: WorkspaceCore) {
  const { desk } = useProductTransport();
  useEffect(() => {
    if (core.hydrationRevision > 0 && core.workspace?.onboardingComplete) {
      void loadChatSessionState();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [core.hydrationRevision, core.workspace?.onboardingComplete]);

  async function persistContinuousChatSession(target: Workspace, saved: Workspace) {
    const session = target.sessions.find((s) => s.kind === "continuous_chat");
    // A chat session made here only now is saved with the first chat message; before that the
    // server has no row to update.
    if (!session || !saved.sessions.some((s) => s.id === session.id)) return;
    try {
      await desk.workspace.patchSessions({
          sessionId: session.id,
          patch: {
            lastRotatedAt: session.lastRotatedAt ?? null,
            messageCount: session.messageCount ?? null,
            doctorWarnings: session.doctorWarnings ?? []
          }
        });
    } catch {
      // Quiet: persistence is best-effort. The next /api/agent round-trip
      // (after a chat message) will reconcile the workspace including this
      // session via the full sessionToRow path.
    }
  }

  async function rotateChatSession() {
    core.setAgentBusy(true);
    core.setAgentStatus("Refreshing recent chat context...");
    try {
      const res = await desk.workspace.context.rotate();
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? "Could not rotate the chat session.");
      }
      const data = (await res.json()) as { lastRotatedAt: string; messageCount: number };
      const base = core.loadedWorkspace;
      if (!base) {
        core.setAgentStatus("Recent context refreshed. Saved history and memory are preserved.");
        return;
      }
      const updated: Workspace = {
        ...base,
        sessions: ensureContinuousChatSession(base.sessions, {
          lastRotatedAt: data.lastRotatedAt,
          messageCount: data.messageCount,
          doctorWarnings: []
        })
      };
      core.updateWorkspaceState(current => ({ ...current, sessions: ensureContinuousChatSession(current.sessions, {
        lastRotatedAt: data.lastRotatedAt, messageCount: data.messageCount, doctorWarnings: [],
      }) }));
      await persistContinuousChatSession(updated, base);
      core.setAgentStatus("Recent context refreshed. Saved history and memory are preserved.");
    } catch (error) {
      core.setAgentStatus(error instanceof Error ? error.message : String(error));
    } finally {
      core.setAgentBusy(false);
    }
  }

  async function loadChatSessionState() { /* No assistant sessions in this edition. */ }

  return {
    rotateChatSession,
    loadChatSessionState
  };
}
