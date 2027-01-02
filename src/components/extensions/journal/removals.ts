import { useSyncExternalStore } from "react";
import { currentUndoScope } from "../pending-writes";
import { draftById, LOCK_WAIT, UNDO_TIME } from "./drafts";
import { journalApi } from "./journal-client";
/**
 * Deleting an entry with a way back. It leaves the page at once and is deleted
 * from the diary a few seconds later, with its photos, unless Undo is pressed.
 * If the window is left or closes first, it is deleted then.
 */

export { UNDO_TIME };
/** A window left for this long may be on its way out, and isn't always told when it goes. */
const AWAY = 2000;
export type Removal = { extensionId: string; collection: string; id: string; date: string; forget: boolean; failed: boolean };
type Waiting = Removal & { owner: object | null; timer: ReturnType<typeof setTimeout> | undefined };
export type Removals = {
  hidden: ReadonlySet<string>; waiting: readonly Removal[];
  /** How many have been deleted for good. Lists that only count entries are read again then. */
  finished: number;
};
const NONE: Removals = { hidden: new Set(), waiting: [], finished: 0 };
let waiting: Waiting[] = [];
const done = new Set<string>();
let finished = 0;
let snapshot: Removals = NONE;
const listeners = new Set<() => void>();
function changed() {
  snapshot = { hidden: new Set([...done, ...waiting.filter((r) => !r.failed).map((r) => r.id)]), waiting: [...waiting], finished };
  for (const listener of listeners) listener();
}
const drop = (id: string) => { waiting = waiting.filter((r) => r.id !== id); };

async function commit(removal: Waiting, keepalive = false) {
  clearTimeout(removal.timer);
  if (!waiting.includes(removal)) return;
  // Never under another account's session.
  if (removal.owner !== currentUndoScope()) { drop(removal.id); changed(); return; }
  drop(removal.id);
  done.add(removal.id);
  changed();
  const draft = draftById(removal.extensionId, removal.id);
  try {
    await journalApi.remove(removal.extensionId, removal.collection, removal.id, removal.forget, { keepalive });
  } catch (error) {
    if ((error as { status?: number }).status !== 404) {
      // It is still there, so it comes back into view with a way to try again.
      done.delete(removal.id);
      waiting = [...waiting, { ...removal, failed: true, timer: undefined }];
      draft?.resume();
      changed();
      return;
    }
  }
  draft?.forget();
  finished++;
  changed();
}
export function removeEntry(entry: Omit<Removal, "failed">) {
  draftById(entry.extensionId, entry.id)?.pause();
  drop(entry.id);
  const removal: Waiting = { ...entry, failed: false, owner: currentUndoScope(), timer: undefined };
  removal.timer = setTimeout(() => void commit(removal), UNDO_TIME);
  waiting = [...waiting, removal];
  changed();
}
/** Undo, or put away the note about an entry that couldn't be deleted. */
export function undoRemoval(id: string) {
  const removal = waiting.find((r) => r.id === id);
  if (!removal) return;
  clearTimeout(removal.timer);
  drop(id);
  draftById(removal.extensionId, id)?.resume();
  changed();
}
/** Delete what is waiting now, before a lock would refuse it. */
export async function commitRemovals(extensionId: string) {
  await Promise.race([Promise.all(waiting.filter((r) => r.extensionId === extensionId && !r.failed).map((r) => commit(r))), new Promise((resolve) => setTimeout(resolve, LOCK_WAIT))]);
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
/** Entries to leave out of lists, and the ones that can still be brought back. */
export function useRemovals() {
  return useSyncExternalStore(subscribe, () => snapshot, () => NONE);
}
if (typeof window !== "undefined") {
  const commitAll = () => { for (const removal of waiting.filter((r) => !r.failed)) void commit(removal, true); };
  // Quitting the desktop app ends the page without a warning, so nothing waits long once attention has left the
  // window. A glance at another one leaves Undo alone.
  let away: ReturnType<typeof setTimeout> | undefined;
  const stay = () => clearTimeout(away);
  const leave = () => { stay(); away = setTimeout(commitAll, AWAY); };
  // A frame on the page that takes the keyboard looks like leaving too, but the page still has the focus then.
  window.addEventListener("blur", () => { if (!document.hasFocus()) leave(); });
  window.addEventListener("focus", stay);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") leave(); else stay(); });
  window.addEventListener("pagehide", commitAll);
}
