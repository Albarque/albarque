"use client";
import { useCallback, useSyncExternalStore } from "react";
/** Per-device, like density: stored in this browser only. */
export const KEYBOARD_SHORTCUTS_STORAGE_KEY = "albarque.prefs.v1.keyboardShortcuts";
const CHANGE_EVENT = "albarque:keyboard-shortcuts-change";
type MatchMedia = (query: string) => { matches: boolean };
/**
 * Browsers cannot report a hardware keyboard, so a fine pointer (mouse or trackpad) stands in for one.
 * Phones and touch-only tablets start with shortcuts off; anyone can change it on the Appearance page.
 */
export function likelyHasHardwareKeyboard(matchMedia: MatchMedia | undefined) {
  if (!matchMedia) return true;
  return matchMedia("(any-pointer: fine)").matches;
}
/** The stored choice wins; with none stored, the device default applies. */
export function keyboardShortcutsEnabled(stored: string | null, matchMedia: MatchMedia | undefined) {
  if (stored === "on") return true;
  if (stored === "off") return false;
  return likelyHasHardwareKeyboard(matchMedia);
}
function readStored() {
  try { return window.localStorage.getItem(KEYBOARD_SHORTCUTS_STORAGE_KEY); } catch { return null; }
}
function snapshot() {
  const matchMedia = typeof window.matchMedia === "function" ? window.matchMedia.bind(window) : undefined;
  return keyboardShortcutsEnabled(readStored(), matchMedia);
}
function subscribe(onChange: () => void) {
  const onStorage = (event: StorageEvent) => { if (event.key === KEYBOARD_SHORTCUTS_STORAGE_KEY) onChange(); };
  window.addEventListener("storage", onStorage);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}
export function setKeyboardShortcutsEnabled(enabled: boolean) {
  try { window.localStorage.setItem(KEYBOARD_SHORTCUTS_STORAGE_KEY, enabled ? "on" : "off"); } catch { /* private mode: keep the default */ }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}
/** Whether inbox keyboard shortcuts are on for this device. Off during server rendering. */
export function useKeyboardShortcutsEnabled(): [boolean, (enabled: boolean) => void] {
  const enabled = useSyncExternalStore(subscribe, snapshot, () => false);
  return [enabled, useCallback((next: boolean) => setKeyboardShortcutsEnabled(next), [])];
}
