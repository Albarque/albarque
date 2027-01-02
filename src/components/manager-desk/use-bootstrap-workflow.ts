"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import type { WorkspaceCore } from "./use-workspace-core";
/**
 * Creates the workspace at the end of setup: saves the display name and the
 * answers given, then writes the first instructions note from them. No AI is
 * involved, so it works before a model is connected.
 */
export function useBootstrapWorkflow(core: WorkspaceCore) {
  const { desk } = useProductTransport();
  const {
    tBootstrapStatus, setAgentBusy, setAgentStatus, loadedWorkspace, userDisplayName, savedProfileDisplayName,
    bootstrapAnswers, bootstrapStep, setWorkspace, replaceWorkspace
  } = core;

  /** Keeps the name the person goes by in their profile. Setup continues if it can't be saved. */
  async function saveDisplayName() {
    const displayName = userDisplayName.trim();
    if (!displayName || displayName === savedProfileDisplayName.current) return;
    try {
      const response = await desk.profile.save({ displayName });
      if (response.ok) core.markProfileNameSaved(displayName);
    } catch {
      // Best-effort: the name is also in the answers.
    }
  }

  async function useBasicSetup() {
    setAgentBusy(true);
    setAgentStatus(tBootstrapStatus("creatingBasic"));
    try {
      if (!loadedWorkspace) throw new Error("Workspace is not loaded.");
      await saveDisplayName();
      setWorkspace({ ...loadedWorkspace, bootstrapAnswers, bootstrapStep });
      await core.patchWorkspaceSettings({ bootstrapAnswers, bootstrapStep }, { replace: false });
      const response = await desk.workspace.manualSetup();
      const payload = await response.json();
      if (!response.ok || !payload.workspace) throw new Error(payload.error ?? "Could not complete manual setup.");
      replaceWorkspace(payload.workspace);
      setAgentStatus(tBootstrapStatus("basicCreated"));
      return true;
    } catch {
      setAgentStatus(tBootstrapStatus("setupFailed"));
      return false;
    } finally {
      setAgentBusy(false);
    }
  }

  return { useBasicSetup, saveDisplayName };
}
