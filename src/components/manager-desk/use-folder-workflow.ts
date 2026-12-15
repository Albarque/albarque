"use client";
import type { FormEvent } from "react";
import { createFolderCommand } from "@/lib/workspace-mutations";
import type { WorkspaceCore } from "./use-workspace-core";
/**
 * Owns the note-folder domain: adding a custom folder from the desk UI.
 */
export function useFolderWorkflow(core: WorkspaceCore) {
  async function addFolder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const path = core.newFolderName.trim();

    if (!path || core.noteFolders.includes(path)) {
      return;
    }

    core.updateWorkspaceState((current) => ({
      ...current,
      noteFolders: [
        ...current.noteFolders,
        {
          id: `folder-${Date.now()}`,
          path,
          createdBy: "user"
        }
      ]
    }));
    core.setNewFolderName("");
    try {
      await core.persistWorkspaceMutation(createFolderCommand(path));
    } catch (error) {
      core.setAgentStatus(error instanceof Error ? error.message : String(error));
    }
  }

  return {
    addFolder
  };
}
