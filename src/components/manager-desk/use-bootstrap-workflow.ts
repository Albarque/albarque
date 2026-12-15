"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import type { FormEvent } from "react";
import { applyMutation } from "@/lib/workspace-mutations";
import type { Workspace } from "@/lib/types";
import type { WorkspaceCore } from "./use-workspace-core";
import type { AgentWorkflow } from "./use-agent-workflow";
/**
 * Owns onboarding bootstrap: saving the display name, snapshotting bootstrap
 * answers into the workspace, and running the bootstrap_profile agent call
 * (both the full setup and the basic setup variant).
 */
export function useBootstrapWorkflow(core: WorkspaceCore, agent: AgentWorkflow) {
  const { workspaceOps } = useProductTransport();
  const { desk } = useProductTransport();
  const {
    tBootstrapStatus,
    setAgentBusy,
    setAgentStatus,
    loadedWorkspace,
    userDisplayName,
    savedProfileDisplayName,
    bootstrapAnswers,
    bootstrapStep,
    setWorkspace,
    replaceWorkspace
  } = core;

  async function runBootstrap({
    startingStatus,
    successStatus,
    manual = false
  }: {
    startingStatus: string;
    successStatus: string;
    manual?: boolean;
  }) {
    setAgentBusy(true);
    setAgentStatus(startingStatus);

    try {
      if (!loadedWorkspace) {
        throw new Error("Workspace is not loaded.");
      }

      const trimmedDisplayName = userDisplayName.trim();
      if (trimmedDisplayName && trimmedDisplayName !== savedProfileDisplayName.current) {
        try {
          const response = await desk.profile.save({ displayName: trimmedDisplayName });
          if (response.ok) {
            savedProfileDisplayName.current = trimmedDisplayName;
          }
        } catch {
          // Best-effort: bootstrap continues even if the display name save fails.
        }
      }

      const nextWorkspace = {
        ...loadedWorkspace,
        bootstrapAnswers,
        bootstrapStep
      };
      setWorkspace(nextWorkspace);
      if (manual || !(await workspaceOps.workspace.capabilities()).ai?.available) {
        await core.patchWorkspaceSettings({ bootstrapAnswers, bootstrapStep }, { replace: false });
        const response = await desk.workspace.manualSetup();
        const payload = await response.json();
        if (!response.ok || !payload.workspace) throw new Error(payload.error ?? "Could not complete manual setup.");
        replaceWorkspace(payload.workspace);
        setAgentStatus(tBootstrapStatus("basicCreated"));
        return true;
      }
      const answer = await agent.callAgent(
        "Create the initial AGENTS.md with my personal details and chosen manager name and style. Help across work and everyday life; my profile does not limit the scope of help.",
        "bootstrap_profile"
      );

      if (answer.workspace) {
        replaceWorkspace(answer.workspace);
      } else {
        setWorkspace((current) => {
          if (!current) {
            return current;
          }

          if (answer.setupRequired) {
            return {
              ...current,
              bootstrapAnswers,
              bootstrapStep,
              onboardingComplete: false
            };
          }

          const baseWorkspace: Workspace = {
            ...current,
            pendingMutations: [...current.pendingMutations, ...answer.proposedMutations],
            bootstrapAnswers,
            bootstrapStep,
            onboardingComplete: true,
            chatMessages: [
              ...current.chatMessages,
              {
                id: `assistant-bootstrap-${Date.now()}`,
                role: "assistant",
                body: answer.reply,
                citations: answer.citations
              }
            ]
          };

          return answer.proposedMutations.reduce<Workspace>(
            (nextWorkspace, mutation) => applyMutation(nextWorkspace, mutation),
            baseWorkspace
          );
        });
      }
      setAgentStatus(answer.setupRequired ? tBootstrapStatus("setupRepairFailed") : successStatus);
      return !answer.setupRequired;
    } catch {
      setAgentStatus(tBootstrapStatus("setupFailed"));
      return false;
    } finally {
      setAgentBusy(false);
    }
  }

  async function completeBootstrap(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    return runBootstrap({
      startingStatus: tBootstrapStatus("creatingInitial"),
      successStatus: tBootstrapStatus("initialCreated")
    });
  }

  async function useBasicSetup() {
    return runBootstrap({
      manual: true,
      startingStatus: tBootstrapStatus("creatingBasic"),
      successStatus: tBootstrapStatus("basicCreated")
    });
  }

  return {
    completeBootstrap,
    useBasicSetup
  };
}
