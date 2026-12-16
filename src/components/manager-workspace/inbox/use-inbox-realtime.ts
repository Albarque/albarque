"use client";
import { useLayoutEffect, useEffect, useRef } from "react";
import { announceChange } from "@/lib/change-events";
import { watchDatabaseChanges, type ChangeWatch } from "@/lib/database-changes";
import { invalidateMailboxCaches } from "@/lib/mailbox-cache";
export type RealtimeMail = { id?: string; account_id?: string | null; provider?: string; gmail_thread_id?: string | null; references_header?: string[] | null; in_reply_to?: string | null; message_id?: string | null };
type Change = { eventType?: "INSERT" | "UPDATE" | "DELETE"; table?: string; new?: RealtimeMail; old?: RealtimeMail };
type Callbacks = {
  ignoreMessage: (id: string) => boolean;
  invalidate: (messageChanged: boolean) => void;
  refresh: () => void;
  projectAttentionChanged?: () => void;
  connectionChanged: (connected: boolean) => void;
  refreshOnVisibility?: boolean;
  scope?: "today" | "projects";
  matchesMessage?: (message: RealtimeMail) => boolean;
};
/** Owns provider subscriptions, burst coalescing and cleanup. List projection,
 * optimistic edits and cache policy stay with their canonical owners. */
export function useInboxRealtime(userId: string, enabled: boolean, callbacks: Callbacks) {
  const current = useRef(callbacks);
  useLayoutEffect(() => { current.current = callbacks; });
  const scope = callbacks.scope;
  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pending = false;
    let messageChanged = false;
    let draftChanged = false;
    let insertBurst = false;
    const runRefresh = (refresh = true) => {
      if (disposed || !pending || document.visibilityState === "hidden") return;
      const changed = messageChanged, drafts = draftChanged;
      pending = messageChanged = draftChanged = false;
      if (drafts) invalidateMailboxCaches();
      current.current.invalidate(changed);
      if (!scope) announceChange("emailConversation");
      if (refresh) current.current.refresh();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        clearTimeout(timer); timer = undefined; insertBurst = false;
        return;
      }
      // The Inbox's visibility owner may perform the fetch; invalidation still
      // precedes it, including draft and message changes received while hidden.
      runRefresh(current.current.refreshOnVisibility !== false);
    };
    const refresh = (payload?: Change) => {
      if (disposed) return;
      const message = payload?.eventType === "DELETE" ? payload.old : payload?.new ?? payload?.old;
      if (payload?.table === "email_messages" && current.current.matchesMessage && (!message || !current.current.matchesMessage(message))) return;
      const id = message?.id;
      if (payload?.table === "email_messages" && id && current.current.ignoreMessage(id)) return;
      pending = true;
      messageChanged ||= payload?.table === "email_messages";
      draftChanged ||= payload?.table === "email_drafts";
      if (document.visibilityState === "hidden") {
        clearTimeout(timer); timer = undefined; insertBurst = false;
        return;
      }
      // Keep the first incoming message immediate. Subsequent INSERTs and all
      // their cache invalidations/events share one trailing reconciliation.
      const leadingInsert = payload?.table === "email_messages" && payload.eventType === "INSERT" && !insertBurst;
      if (leadingInsert) {
        clearTimeout(timer); runRefresh(); insertBurst = true;
      }
      // Bound insert latency even during a continuous import; later events do
      // not keep postponing the trailing flush beyond this 700ms window.
      if (leadingInsert || !insertBurst) {
        clearTimeout(timer);
        timer = setTimeout(() => { timer = undefined; insertBurst = false; runRefresh(); }, 700);
      }
    };
    const tables = scope === "projects" ? ["email_messages"] as const : ["email_messages", "email_drafts", "email_labels", "email_message_labels"] as const;
    const watches: ChangeWatch[] = tables.map((table) => ({
      table,
      onChange: table === "email_drafts" ? () => refresh({ table: "email_drafts" }) : (change) => refresh(change as Change)
    }));
    if (scope === "today") {
      for (const event of ["INSERT", "UPDATE"] as const) {
        watches.push({ table: "today_project_attention_changes", event, onChange: () => {
          if (!disposed && document.visibilityState !== "hidden") current.current.projectAttentionChanged?.();
        } });
      }
    }
    document.addEventListener("visibilitychange", onVisibilityChange);
    const stop = watchDatabaseChanges(`albarque-${scope ?? "inbox"}-${userId}`, userId, watches,
      connected => { if (!disposed) current.current.connectionChanged(connected); });
    return () => { disposed = true; clearTimeout(timer); document.removeEventListener("visibilitychange", onVisibilityChange); stop(); };
  }, [userId, enabled, scope]);
}
