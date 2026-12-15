"use client";
import type { ChangeTable } from "@/lib/change-tables";
import { isLocalMode } from "@/lib/local-user";
import { createSupabaseBrowserClient } from "@/lib/supabase-browser";
export type ChangeEvent = "INSERT" | "UPDATE" | "DELETE";
export type RowChange<Row = Record<string, unknown>> = { eventType?: ChangeEvent; table?: string; new?: Row; old?: Row };
export type ChangeWatch = {
  table: ChangeTable;
  /** Omit for every kind of change. */
  event?: ChangeEvent;
  onChange: (change: RowChange) => void;
};
/**
 * Calls each watch's `onChange` when a row of the user's changes, until the
 * returned function is called. The desktop app streams changes from
 * `/api/changes` (Phase 4g); a hosted build uses Supabase Realtime.
 * `onStatus` reports whether changes are arriving, so callers can poll instead.
 */
export function watchDatabaseChanges(name: string, userId: string, watches: ChangeWatch[], onStatus?: (connected: boolean) => void): () => void {
  // The product guide runs on sample data in a frame that may not contact the server at all.
  if (inProductGuide()) return () => {};
  return isLocalMode() ? watchLocal(watches, onStatus) : watchHosted(name, userId, watches, onStatus);
}
function inProductGuide() {
  return typeof window !== "undefined" && /(?:^|\/)product-guide\/?$/.test(window.location.pathname);
}
function watchLocal(watches: ChangeWatch[], onStatus?: (connected: boolean) => void) {
  if (typeof EventSource === "undefined") return () => {};
  const tables = [...new Set(watches.map((watch) => watch.table))];
  const source = new EventSource(`/api/changes?tables=${encodeURIComponent(tables.join(","))}`);
  let closed = false;
  source.addEventListener("ready", () => { if (!closed) onStatus?.(true); });
  // EventSource reconnects by itself; until it does, callers fall back to polling.
  source.addEventListener("error", () => { if (!closed) onStatus?.(false); });
  source.addEventListener("change", (event) => {
    if (closed) return;
    let change: RowChange;
    try { change = JSON.parse((event as MessageEvent<string>).data) as RowChange; } catch { return; }
    for (const watch of watches) {
      if (watch.table === change.table && (!watch.event || watch.event === change.eventType)) watch.onChange(change);
    }
  });
  return () => { closed = true; source.close(); };
}
function watchHosted(name: string, userId: string, watches: ChangeWatch[], onStatus?: (connected: boolean) => void) {
  let supabase: ReturnType<typeof createSupabaseBrowserClient>;
  try { supabase = createSupabaseBrowserClient(); } catch { return () => {}; }
  let closed = false;
  const channel = supabase.channel(name);
  for (const watch of watches) {
    channel.on("postgres_changes", { event: watch.event ?? "*", schema: "public", table: watch.table, filter: `user_id=eq.${userId}` },
      (payload: RowChange) => watch.onChange(payload));
  }
  channel.subscribe((status) => { if (!closed) onStatus?.(status === "SUBSCRIBED"); });
  return () => { closed = true; void supabase.removeChannel(channel); };
}
