import type { Workspace } from "./types";
import { saveStoredWorkspace } from "./workspace";
/** Coalesce confirmed workspace snapshots; draft autosave retains its own storage. */
export function createWorkspacePersistence(userId: string, save = saveStoredWorkspace) {
  let pending: Workspace | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function flush() {
    if (timer) clearTimeout(timer);
    timer = undefined;
    const snapshot = pending;
    pending = undefined;
    if (!snapshot) return true;
    try { save(snapshot, userId); return true; } catch { return false; }
  }
  return {
    schedule(workspace: Workspace) {
      pending = workspace;
      if (timer) clearTimeout(timer);
      timer = setTimeout(flush, 50);
    },
    flush,
  };
}
