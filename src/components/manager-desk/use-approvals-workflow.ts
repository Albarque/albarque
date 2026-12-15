"use client";
import { useState } from "react";
import { approveMutationCommand, queueMutations, rejectMutationCommand, updateNoteTrustCommand } from "@/lib/workspace-mutations";
import type { ProposedWorkspaceMutation, TrustState } from "@/lib/types";
import { describeMutation } from "./shared";
import type { WorkspaceCore } from "./use-workspace-core";
import type { AgentWorkflow } from "./use-agent-workflow";
/**
 * Owns the approvals domain: approving/rejecting/revising proposed workspace
 * mutations and moderating note trust. reviseMutation goes back through the
 * agent workflow's callAgent to ask for replacement proposals.
 */
export function useApprovalsWorkflow(core: WorkspaceCore, agent: AgentWorkflow) {
  const [revisionDrafts, setRevisionDrafts] = useState<Record<string, string>>({});

  async function approveMutation(mutation: ProposedWorkspaceMutation) {
    try {
      await core.persistWorkspaceMutation(approveMutationCommand(mutation.id));
    } catch (error) {
      core.setAgentStatus(error instanceof Error ? error.message : String(error));
    }
  }

  async function rejectMutation(mutationId: string) {
    core.setWorkspace((current) =>
      current
        ? {
            ...current,
            pendingMutations: current.pendingMutations.filter((mutation) => mutation.id !== mutationId)
          }
        : current
    );
    try {
      await core.persistWorkspaceMutation(rejectMutationCommand(mutationId));
    } catch (error) {
      core.setAgentStatus(error instanceof Error ? error.message : String(error));
    }
  }

  async function reviseMutation(mutation: ProposedWorkspaceMutation) {
    const feedback = revisionDrafts[mutation.id]?.trim();

    if (!feedback || core.agentBusy) {
      return;
    }

    core.setAgentBusy(true);
    core.setAgentStatus("Asking Alba to revise that approval request...");

    try {
      const answer = await agent.callAgent(
        [
          "Revise this Approval Request instead of approving it.",
          "Return one or more replacement proposed workspace mutations that satisfy the revision feedback.",
          "Do not apply the original request.",
          "",
          `Original request kind: ${mutation.kind}`,
          `Original request summary: ${describeMutation(mutation)}`,
          `Revision feedback: ${feedback}`
        ].join("\n"),
        "chat"
      );

      if (answer.proposedMutations.length === 0) {
        core.setAgentStatus("Alba did not return a replacement approval request. The original request is still pending.");
        return;
      }

      if (answer.workspace) {
        core.replaceWorkspace(answer.workspace);
      } else {
        core.setWorkspace((current) => (current ? queueMutations(current, answer.proposedMutations) : current));
      }

      await core.persistWorkspaceMutation(rejectMutationCommand(mutation.id));
      setRevisionDrafts((current) => {
        const { [mutation.id]: _discarded, ...rest } = current;
        return rest;
      });
      core.setAgentStatus("Approval request revised.");
    } catch (error) {
      core.setAgentStatus(error instanceof Error ? error.message : "Revision failed. The original request is still pending.");
    } finally {
      core.setAgentBusy(false);
    }
  }

  async function updateNoteTrust(noteId: string, trustState: Extract<TrustState, "approved" | "rejected" | "archived">) {
    try {
      await core.persistWorkspaceMutation(updateNoteTrustCommand(noteId, trustState));
    } catch (error) {
      core.setAgentStatus(error instanceof Error ? error.message : String(error));
    }
  }

  return {
    revisionDrafts,
    setRevisionDrafts,
    approveMutation,
    rejectMutation,
    reviseMutation,
    updateNoteTrust
  };
}
