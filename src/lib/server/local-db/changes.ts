import { getLocalDatabase, type LocalDatabase } from "./database";
export type LocalChange = {
  table: string;
  type: "INSERT" | "UPDATE" | "DELETE";
  user_id: string | null;
  new: Record<string, unknown> | null;
  old: Record<string, unknown> | null;
};
type Listener = (change: LocalChange) => void;
type Hub = { listeners: Set<Listener>; started?: Promise<void> };
type HubGlobal = typeof globalThis & { __albarqueChangeHub?: Hub };
export const CHANGE_CHANNEL = "albarque_changes";
export function parseChange(payload: string): LocalChange | null {
  try {
    const value = JSON.parse(payload) as Partial<LocalChange>;
    if (typeof value.table !== "string" || !["INSERT", "UPDATE", "DELETE"].includes(String(value.type))) return null;
    return { table: value.table, type: value.type!, user_id: value.user_id ?? null, new: value.new ?? null, old: value.old ?? null };
  } catch {
    return null;
  }
}
function hub() {
  const store = globalThis as HubGlobal;
  store.__albarqueChangeHub ??= { listeners: new Set() };
  return store.__albarqueChangeHub;
}
/**
 * Calls `listener` with each committed change until the returned function is
 * called. The database listen starts with the first subscriber and stays open.
 */
export async function subscribeLocalChanges(listener: Listener, database: () => Promise<Pick<LocalDatabase, "pg">> = getLocalDatabase) {
  const state = hub();
  state.listeners.add(listener);
  state.started ??= database()
    .then(({ pg }) => pg.listen(CHANGE_CHANNEL, (payload) => {
      const change = parseChange(payload);
      if (!change) return;
      for (const each of state.listeners) {
        try { each(change); } catch { /* one stream's failure must not stop the others */ }
      }
    }))
    .then(() => undefined)
    .catch((error) => {
      state.started = undefined;
      throw error;
    });
  try {
    await state.started;
  } catch (error) {
    state.listeners.delete(listener);
    throw error;
  }
  return () => { state.listeners.delete(listener); };
}
