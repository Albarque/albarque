"use client";
import { useMemo, useSyncExternalStore } from "react";
import { hiddenSortingList, inboxLeftOutKeys, inboxLeftOutList, subscribeInboxOnlyView, getInboxOnlyView, getSidebarInboxAccounts, getSidebarMailbox, subscribeSidebarInboxAccounts, subscribeSidebarMailbox, type InboxDeviceList } from "./inbox-view-selection";
/** React adapters for the Inbox view selection's device lists and session state. */

function useDeviceSet(list: InboxDeviceList): ReadonlySet<string> {
  const value = useSyncExternalStore(list.subscribe, list.read, () => "");
  return useMemo(() => new Set(value.split("\n").filter(Boolean)), [value]);
}
/** Keys (sortingKey) of the mail statuses and categories hidden from the sidebar. */
export function useHiddenSorting() {
  return useDeviceSet(hiddenSortingList);
}
/** Keys (sortingKey) of the mail statuses and categories left out of the Inbox (`inboxLeftOutKeys`). */
export function useInboxLeftOut() {
  const leftOut = useDeviceSet(inboxLeftOutList);
  const hidden = useDeviceSet(hiddenSortingList);
  return useMemo(() => inboxLeftOutKeys(leftOut, hidden), [leftOut, hidden]);
}
export function useInboxOnlyView() {
  return useSyncExternalStore(subscribeInboxOnlyView, getInboxOnlyView, () => null);
}
/** The mailbox the Inbox page shows, other than the Inbox itself, or null. */
export function useSidebarMailbox() {
  return useSyncExternalStore(subscribeSidebarMailbox, getSidebarMailbox, () => null);
}
/** The account filter of the Inbox page while it shows ("" for all accounts, and off the Inbox page). */
export function useSidebarInboxAccounts() {
  return useSyncExternalStore(subscribeSidebarInboxAccounts, getSidebarInboxAccounts, () => "");
}
