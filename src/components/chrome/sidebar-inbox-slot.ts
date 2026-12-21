"use client";
import { useMemo, useSyncExternalStore } from "react";
/**
 * The place in the desktop sidebar, under Inbox, where the Inbox shows its mail status and
 * category list. The sidebar owns the element; the Inbox renders into it while it is on screen.
 */
let slot: HTMLElement | null = null;
const listeners = new Set<() => void>();
export function setSidebarInboxSlot(element: HTMLElement | null) {
  if (slot === element) return;
  slot = element;
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  const media = typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(min-width: 1024px)") : null;
  media?.addEventListener("change", listener);
  return () => {
    listeners.delete(listener);
    media?.removeEventListener("change", listener);
  };
}
function snapshot() {
  // The sidebar is hidden below the desktop breakpoint, so the slot only counts when it shows.
  if (!slot || typeof window.matchMedia !== "function") return slot;
  return window.matchMedia("(min-width: 1024px)").matches ? slot : null;
}
/** The sidebar's Inbox slot while it is visible, or null when the Inbox should keep its own controls. */
export function useSidebarInboxSlot() {
  return useSyncExternalStore(subscribe, snapshot, () => null);
}
/**
 * Whether the Inbox page is showing its own mail status and category list in the slot. While it
 * is not, the sidebar shows a list of its own that opens the Inbox.
 */
let claimed = false;
const claimListeners = new Set<() => void>();
export function setSidebarInboxClaimed(next: boolean) {
  if (claimed === next) return;
  claimed = next;
  for (const listener of claimListeners) listener();
}
export function useSidebarInboxClaimed() {
  return useSyncExternalStore(listener => {
    claimListeners.add(listener);
    return () => { claimListeners.delete(listener); };
  }, () => claimed, () => false);
}
/** Open or closed sidebar sections, remembered on this device. */
const SECTIONS_KEY = "albarque.sidebar.closedSections";
const sectionListeners = new Set<() => void>();
let closedSections: string | null = null;
function readClosedSections() {
  if (closedSections !== null) return closedSections;
  try {
    closedSections = window.localStorage.getItem(SECTIONS_KEY) ?? "";
  } catch {
    closedSections = "";
  }
  return closedSections;
}
export function setSidebarSectionOpen(section: string, open: boolean) {
  const current = new Set(readClosedSections().split(",").filter(Boolean));
  if (open) current.delete(section); else current.add(section);
  closedSections = Array.from(current).sort().join(",");
  try {
    window.localStorage.setItem(SECTIONS_KEY, closedSections);
  } catch {
    // Still applies for this session.
  }
  for (const listener of sectionListeners) listener();
}
/** Whether a collapsible sidebar section is open. Sections start open. */
export function useSidebarSectionOpen(section: string) {
  const closed = useSyncExternalStore(listener => {
    sectionListeners.add(listener);
    return () => { sectionListeners.delete(listener); };
  }, readClosedSections, () => "");
  return !closed.split(",").includes(section);
}
/** Mailbox folders hidden from the sidebar, by folder id, remembered on this device. */
const HIDDEN_FOLDERS_KEY = "albarque.sidebar.hiddenFolders";
const hiddenFolderListeners = new Set<() => void>();
let hiddenFolders: string | null = null;
function readHiddenFolders() {
  if (hiddenFolders !== null) return hiddenFolders;
  try {
    hiddenFolders = window.localStorage.getItem(HIDDEN_FOLDERS_KEY) ?? "";
  } catch {
    hiddenFolders = "";
  }
  return hiddenFolders;
}
export function setFolderHidden(folderId: string, hidden: boolean) {
  const current = new Set(readHiddenFolders().split("\n").filter(Boolean));
  if (hidden) current.add(folderId); else current.delete(folderId);
  hiddenFolders = Array.from(current).sort().join("\n");
  try {
    window.localStorage.setItem(HIDDEN_FOLDERS_KEY, hiddenFolders);
  } catch {
    // Still applies for this session.
  }
  for (const listener of hiddenFolderListeners) listener();
}
/** Marks every mailbox folder hidden at once ("Hide all mail folders"). */
export const ALL_FOLDERS_HIDDEN = "*";
/** The ids of the folders hidden from the sidebar; ALL_FOLDERS_HIDDEN when the whole list is. */
export function useHiddenFolders(): ReadonlySet<string> {
  const value = useSyncExternalStore(listener => {
    hiddenFolderListeners.add(listener);
    return () => { hiddenFolderListeners.delete(listener); };
  }, readHiddenFolders, () => "");
  return useMemo(() => new Set(value.split("\n").filter(Boolean)), [value]);
}
export function resetHiddenFoldersForTests() {
  hiddenFolders = null;
}
