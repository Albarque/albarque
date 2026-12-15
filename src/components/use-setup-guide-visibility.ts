"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { OnboardingTodoItem } from "@/lib/types";
const SETUP_GUIDE_COLLAPSED_STORAGE_PREFIX = "albarque:setup-guide-collapsed:v1";
export function getSetupGuideCollapsedStorageKey(userId: string) {
  return `${SETUP_GUIDE_COLLAPSED_STORAGE_PREFIX}:${userId}`;
}
function readStoredCollapsed(storageKey: string) {
  try {
    return window.localStorage.getItem(storageKey) === "true";
  } catch {
    return false;
  }
}
function writeStoredCollapsed(storageKey: string) {
  try {
    window.localStorage.setItem(storageKey, "true");
  } catch {
    // Ignore storage failures; the visible state still updates for this session.
  }
}
function clearStoredCollapsed(storageKey: string) {
  try {
    window.localStorage.removeItem(storageKey);
  } catch {
    // Ignore storage failures; the visible state still updates for this session.
  }
}
export function useSetupGuideVisibility({
  enabled,
  items,
  userId
}: {
  enabled: boolean;
  items: OnboardingTodoItem[];
  userId: string;
}) {
  const initializedStorageKeyRef = useRef<string | null>(null);
  const storageKey = useMemo(() => getSetupGuideCollapsedStorageKey(userId), [userId]);
  const allItemsDone = items.length > 0 && items.every((item) => item.done);
  // Once bootstrap is complete (enabled === true), the setup guide
  // auto-collapses regardless of individual todo state. The guide is a
  // setup helper, not a perpetual nag — users who finished bootstrap
  // (via the wizard or "Use basic setup") shouldn't see the banner on
  // every route. They can still re-open it via the chat header button.
  const [collapsed, setCollapsed] = useState(() => readStoredCollapsed(storageKey) || enabled);

  useEffect(() => {
    if (!enabled) return;
    if (initializedStorageKeyRef.current === storageKey) return;

    initializedStorageKeyRef.current = storageKey;
    setCollapsed(readStoredCollapsed(storageKey) || true);
  }, [enabled, storageKey]);

  const collapse = useCallback(() => {
    setCollapsed(true);
    writeStoredCollapsed(storageKey);
  }, [storageKey]);

  const reopen = useCallback(() => {
    setCollapsed(false);
    if (!allItemsDone) {
      clearStoredCollapsed(storageKey);
    }
  }, [allItemsDone, storageKey]);

  return {
    checklistCollapsed: collapsed,
    collapseSetupGuide: collapse,
    reopenSetupGuide: reopen
  };
}
