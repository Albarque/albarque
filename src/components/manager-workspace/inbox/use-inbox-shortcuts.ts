"use client";
import { useEffect, useRef } from "react";
import { handleInboxShortcutEvent, type InboxShortcutHandlers } from "./inbox-shortcuts";
/**
 * Listens for inbox shortcuts on the document while enabled. Handlers are read at key time, so the
 * caller can rebuild them every render. Bubble phase on purpose: dialogs that handle Escape in the
 * capture phase, and any field that calls preventDefault, run first.
 */
export function useInboxShortcuts(handlers: InboxShortcutHandlers, enabled: boolean) {
  const latest = useRef(handlers);
  useEffect(() => { latest.current = handlers; });
  useEffect(() => {
    if (!enabled) return;
    const listener = (event: KeyboardEvent) => { handleInboxShortcutEvent(event, latest.current); };
    document.addEventListener("keydown", listener);
    return () => document.removeEventListener("keydown", listener);
  }, [enabled]);
}
