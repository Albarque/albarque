import type { Workspace } from "./types";
export function getCustomNoteFolders(workspace: Workspace) {
  return workspace.noteFolders
    .map((folder) => folder.path)
    .sort((a, b) => a.localeCompare(b));
}
