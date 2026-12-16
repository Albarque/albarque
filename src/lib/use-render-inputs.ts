"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

const subscribe = () => () => {};
const client = () => true;
const server = () => false;

/** Match server markup on hydration and avoid a second commit on client-only mounts. */
export function useHydrated() {
  return useSyncExternalStore(subscribe, client, server);
}

/**
 * For local edits tied to a changing input where remounting the entire view
 * would lose unrelated state or focus. Reset only this component's state in
 * the guarded render, before descendants see the new input with stale edits.
 * Pass stable inputs, compared with Object.is just like effect dependencies.
 */
export function useInputsChanged(...inputs: readonly unknown[]) {
  const [previous, setPrevious] = useState(inputs);
  const changed = inputs.length !== previous.length || inputs.some((value, i) => !Object.is(value, previous[i]));
  if (changed) setPrevious(inputs);
  return changed;
}

/** Seed editable client state from a browser preference without overwriting a later edit. */
export function useBrowserState<T>(fallback: T, read: () => T) {
  const hydrated = useHydrated();
  const [value, setValue] = useState(() => typeof window === "undefined" ? fallback : read());
  return [hydrated ? value : fallback, setValue] as const;
}

/** Relative labels should update even when their source data stays unchanged. */
export function useClock(interval: number, enabled = true) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!enabled) return;
    const timer = window.setInterval(() => setNow(Date.now()), interval);
    return () => window.clearInterval(timer);
  }, [enabled, interval]);
  return now;
}
