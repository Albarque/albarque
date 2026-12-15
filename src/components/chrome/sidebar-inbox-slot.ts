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
/**
 * A mail status and category selection picked in the sidebar outside the Inbox page. `q`, when
 * present, replaces the Inbox search too (a mailbox folder is opened as a search).
 */
export type InboxSelectionRequest = { statuses: string[]; categories: string[]; q?: string };
const selectionListeners = new Set<(request: InboxSelectionRequest) => void>();
/** Hands a sidebar selection to the Inbox page when it is already loaded. Returns whether one took it. */
export function requestInboxSelection(request: InboxSelectionRequest) {
  for (const listener of selectionListeners) listener(request);
  return selectionListeners.size > 0;
}
export function onInboxSelectionRequest(listener: (request: InboxSelectionRequest) => void) {
  selectionListeners.add(listener);
  return () => { selectionListeners.delete(listener); };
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
/**
 * A set of strings kept in localStorage on this device, one per line, that components follow.
 */
function deviceSetStore(key: string) {
  const listeners = new Set<() => void>();
  let value: string | null = null;
  const read = () => {
    if (value !== null) return value;
    try {
      value = window.localStorage.getItem(key) ?? "";
    } catch {
      value = "";
    }
    return value;
  };
  return {
    read,
    set(entry: string, present: boolean) {
      const current = new Set(read().split("\n").filter(Boolean));
      if (present) current.add(entry); else current.delete(entry);
      value = Array.from(current).sort().join("\n");
      try {
        window.localStorage.setItem(key, value);
      } catch {
        // Still applies for this session.
      }
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    reset() {
      value = null;
    },
  };
}
function useDeviceSet(store: ReturnType<typeof deviceSetStore>): ReadonlySet<string> {
  const value = useSyncExternalStore(store.subscribe, store.read, () => "");
  return useMemo(() => new Set(value.split("\n").filter(Boolean)), [value]);
}
/** The entry for a mail status or category in the hidden and left-out lists. */
export function sortingKey(kind: "status" | "category", value: string) {
  return `${kind}:${value}`;
}
/** Mail statuses and categories hidden from the sidebar, remembered on this device. */
const hiddenSorting = deviceSetStore("albarque.sidebar.hiddenSorting");
export function setSortingHidden(key: string, hidden: boolean) {
  hiddenSorting.set(key, hidden);
}
/** Keys (sortingKey) of the mail statuses and categories hidden from the sidebar. */
export function useHiddenSorting() {
  return useDeviceSet(hiddenSorting);
}
/**
 * Mail statuses and categories left out of the plain Inbox (no status or category picked and no
 * search), remembered on this device. Picking one still shows its mail.
 */
const inboxLeftOut = deviceSetStore("albarque.inbox.leftOut");
export function setLeftOutOfInbox(key: string, leftOut: boolean) {
  inboxLeftOut.set(key, leftOut);
}
/**
 * Keys (sortingKey) of the mail statuses and categories left out of the Inbox. A category hidden
 * from the sidebar before categories could be hidden from the Inbox counts as hidden here too.
 */
export function useInboxLeftOut() {
  const leftOut = useDeviceSet(inboxLeftOut);
  const hidden = useDeviceSet(hiddenSorting);
  return useMemo(() => {
    const hiddenCategories = Array.from(hidden).filter(key => key.startsWith("category:"));
    return hiddenCategories.length ? new Set([...leftOut, ...hiddenCategories]) : leftOut;
  }, [leftOut, hidden]);
}
/**
 * Hides a category from the Inbox: its mail leaves the Inbox and its counts unless the category
 * itself is picked, and it moves to the Hidden group at the end of Categories.
 */
export function setCategoryHidden(slug: string, hidden: boolean) {
  const key = sortingKey("category", slug);
  inboxLeftOut.set(key, hidden);
  if (!hidden) hiddenSorting.set(key, false);
}
/**
 * "Only this": one category shown by itself, with the picks it replaced, so Back can restore them.
 * Kept for this session only.
 */
export type InboxOnlyView = {
  category: string;
  before: { statuses: string[]; categories: string[] };
  /** The user and Inbox account scope the picks belong to ("<user>|<accounts>"); Back applies only there. */
  accountKey: string;
};
let onlyView: InboxOnlyView | null = null;
const onlyViewListeners = new Set<() => void>();
export function setInboxOnlyView(next: InboxOnlyView | null) {
  if (onlyView === next) return;
  onlyView = next;
  for (const listener of onlyViewListeners) listener();
}
export function getInboxOnlyView() {
  return onlyView;
}
export function useInboxOnlyView() {
  return useSyncExternalStore(listener => {
    onlyViewListeners.add(listener);
    return () => { onlyViewListeners.delete(listener); };
  }, () => onlyView, () => null);
}
/**
 * The picks from before the last click on a sidebar category. The first click of a double-click
 * already changes them, and may open the Inbox, which replaces the sidebar list, so they are kept
 * here rather than in the list.
 */
let picksBeforeClick: { at: number; statuses: string[]; categories: string[] } | null = null;
export function setPicksBeforeClick(picks: { statuses: string[]; categories: string[] }) {
  picksBeforeClick = { at: Date.now(), ...picks };
}
/** The picks from before a click in the last 5 s (Windows' longest double-click time), or null. */
export function recentPicksBeforeClick() {
  if (!picksBeforeClick || Date.now() - picksBeforeClick.at > 5000) return null;
  return { statuses: picksBeforeClick.statuses, categories: picksBeforeClick.categories };
}
export function resetSortingPreferencesForTests() {
  picksBeforeClick = null;
  hiddenSorting.reset();
  inboxLeftOut.reset();
  onlyView = null;
}
/**
 * The mailbox the Inbox page is showing (inbox, sent, drafts…), or null off the Inbox page, so the
 * sidebar can mark it. The Inbox page publishes it.
 */
let shownMailbox: string | null = null;
const mailboxListeners = new Set<() => void>();
export function setSidebarMailbox(next: string | null) {
  if (shownMailbox === next) return;
  shownMailbox = next;
  for (const listener of mailboxListeners) listener();
}
export function useSidebarMailbox() {
  return useSyncExternalStore(listener => {
    mailboxListeners.add(listener);
    return () => { mailboxListeners.delete(listener); };
  }, () => shownMailbox, () => null);
}
const mailboxRequestListeners = new Set<(mailbox: string) => void>();
/** Hands a mailbox picked in the sidebar to the Inbox page when it is loaded. Returns whether one took it. */
export function requestInboxMailbox(mailbox: string) {
  for (const listener of mailboxRequestListeners) listener(mailbox);
  return mailboxRequestListeners.size > 0;
}
export function onInboxMailboxRequest(listener: (mailbox: string) => void) {
  mailboxRequestListeners.add(listener);
  return () => { mailboxRequestListeners.delete(listener); };
}
