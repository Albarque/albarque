"use client";
import { useSyncExternalStore } from "react";
import { jsonRequest, requestOutcome, type Outcome } from "./api/outcome";
import { decodeEmailSearch, encodeEmailSearch } from "./email-search";
import { startVisiblePolling } from "./visible-polling";
/** One of the provider's own folders (IMAP, Outlook) or a Gmail label. */
export type MailFolderSummary = {
  id: string; accountId: string; accountEmail: string; name: string; role: string;
  /** The account's provider ("gmail", "outlook", or an IMAP one), to name the list by its source. */
  provider?: string;
  /** Place in the mailbox's tree, parts joined by "/". */
  path?: string;
  /** Unread mail filed there. */
  unread?: number;
};
/** Sync files new mail and changes counts, so a shown list reloads now and then and on return to the app. */
const FOLDER_REFRESH_MS = 120_000;
let stopPolling: (() => void) | null = null;
function onVisible() {
  if (document.visibilityState === "visible") void refreshMailFolders();
}
function startRefreshing() {
  if (stopPolling || typeof window === "undefined") return;
  const stop = startVisiblePolling(FOLDER_REFRESH_MS, FOLDER_REFRESH_MS * 5, () => void refreshMailFolders(), () => void refreshMailFolders());
  document.addEventListener("visibilitychange", onVisible);
  stopPolling = () => { stop(); document.removeEventListener("visibilitychange", onVisible); };
}
function stopRefreshing() {
  stopPolling?.();
  stopPolling = null;
}
let folders: MailFolderSummary[] | null = null;
let loading: Promise<MailFolderSummary[]> | null = null;
const listeners = new Set<() => void>();
function publish(next: MailFolderSummary[]) {
  folders = next;
  for (const listener of listeners) listener();
}
/** Loads the folder list again; callers share one request. Keeps the last list when it fails. */
export function refreshMailFolders(): Promise<MailFolderSummary[]> {
  loading ??= requestOutcome<{ folders?: MailFolderSummary[] }>("/api/email/folders", { cache: "no-store" })
    .then(outcome => {
      if (outcome.ok && Array.isArray(outcome.value.folders)) publish(outcome.value.folders);
      return folders ?? [];
    })
    .catch(() => folders ?? [])
    .finally(() => { loading = null; });
  return loading;
}
/**
 * The folders and labels of the connected accounts, loaded once per page and shared. With `load`
 * false it only reads what another caller loaded.
 */
export function useMailFolders(load = true): MailFolderSummary[] {
  return useSyncExternalStore(listener => {
    listeners.add(listener);
    if (load && folders === null) void refreshMailFolders();
    startRefreshing();
    return () => {
      listeners.delete(listener);
      if (!listeners.size) stopRefreshing();
    };
  }, () => folders ?? EMPTY, () => EMPTY);
}
const EMPTY: MailFolderSummary[] = [];
/** The Inbox search that lists one folder's mail. */
export function folderSearchQuery(folderId: string) {
  return encodeEmailSearch({ text: "", folder: folderId });
}
/** The folder an Inbox search is limited to, if any. */
export function searchFolderId(query: string) {
  return decodeEmailSearch(query)?.spec.folder ?? null;
}
/** Moves messages into a folder or label in the mailbox; they leave the Inbox here as after Archive. */
export async function moveMessagesToFolder(folderId: string, messageIds: string[]): Promise<Outcome<{ moved: number; skipped: number; folder: { id: string; name: string } }>> {
  const outcome = await requestOutcome<{ moved: number; skipped: number; folder: { id: string; name: string } }>("/api/email/folders/move", jsonRequest("POST", { folderId, messageIds }));
  // Unread counts change with the move.
  if (outcome.ok) void refreshMailFolders();
  return outcome;
}
/**
 * Deletes one of the user's own folders or labels in the mailbox itself (Gmail drops the label,
 * Outlook moves the folder to Deleted Items, IMAP deletes an empty folder), then reloads the list.
 */
export async function deleteMailFolder(folderId: string): Promise<Outcome<{ deleted: { id: string; name: string }; removed: number }>> {
  const outcome = await requestOutcome<{ deleted: { id: string; name: string }; removed: number }>(`/api/email/folders/${encodeURIComponent(folderId)}`, { method: "DELETE" });
  if (outcome.ok) {
    // Drop it at once; the reload confirms.
    if (folders) publish(folders.filter(folder => folder.id !== folderId));
    void refreshMailFolders();
  }
  return outcome;
}
/** Which list a folder belongs to: Gmail labels, Outlook folders, or another mailbox's folders. */
export function folderSource(folder: Pick<MailFolderSummary, "provider" | "role">): "gmail" | "outlook" | "other" {
  if (folder.provider === "gmail" || folder.role === "label") return "gmail";
  return folder.provider === "outlook" ? "outlook" : "other";
}
/** The folder's place in its account's tree, for lists that show every folder at once. */
export function folderPath(folder: Pick<MailFolderSummary, "name" | "path">) {
  return folder.path || folder.name;
}
/** Asks every connected account for new mail now. The sync runs in the background. */
export function requestMailRefresh(): Promise<Outcome<{ accounts: number }>> {
  return requestOutcome("/api/email/accounts/refresh", jsonRequest("POST", {}));
}
