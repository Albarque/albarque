"use client";
import type { Period } from "@/lib/extensions/records";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { navigateClient } from "@/lib/client-navigation";
import { navigationModeFor } from "@/lib/route-table";
import type { ExtensionListing } from "@/lib/server/extensions/api";
import type { SortProposal } from "@/lib/server/extensions/category-sort";
export type { ExtensionListing };
export type SenderSuggestion = { address: string; name: string; kind: "card" | "bank" | "subscription" | "shop"; count: number; subject: string; last: string };
const CHANGED = "albarque:extensions-changed";
/** Tell the top bar and open pages that installs, pins or records changed. */
export function announceExtensionsChanged() {
  window.dispatchEvent(new Event(CHANGED));
}
export function onExtensionsChanged(listener: () => void) {
  window.addEventListener(CHANGED, listener);
  return () => window.removeEventListener(CHANGED, listener);
}
export function deviceTimeZone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return undefined; }
}
async function json<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error((body as { error?: string }).error ?? "unavailable"), { status: response.status, body });
  return body as T;
}
export const extensionsApi = {
  reviewActivity: (evidence: string, locale: string) => fetch("/api/extensions/org.albarque.nutrition/activity", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "review", evidence, locale, timeZone: deviceTimeZone() }),
  }).then(r => json<import("@/lib/server/extensions/training").ActivityReview>(r)),
  applyActivity: (evidence: string, activity: string, revision: string) => fetch("/api/extensions/org.albarque.nutrition/activity", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "apply", evidence, activity, revision, confirm: true, timeZone: deviceTimeZone() }),
  }).then(r => json<{ ok: boolean }>(r)),
  bills: (id: string, body: { action: "find" } | { action: "preference"; key: "mail" | "online" | "desktop"; enabled: boolean }) =>
    fetch(`/api/extensions/${encodeURIComponent(id)}/bills`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    }).then(r => json<{ ok: boolean }>(r)),
  list: () => fetch("/api/extensions", { cache: "no-store" }).then((r) => json<{ extensions: ExtensionListing[] }>(r)),
  get: (id: string) => fetch(`/api/extensions/${encodeURIComponent(id)}`, { cache: "no-store" }).then((r) => json<{ extension: ExtensionListing }>(r)),
  install: (id: string, pin: boolean, setup: import("@/lib/extensions/access").SetupChoice) => fetch("/api/extensions", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, acceptPermissions: true, pin, setup, timeZone: deviceTimeZone() }),
  }).then((r) => json<{ extension: ExtensionListing }>(r)),
  update: (id: string, patch: { enabled?: boolean; pinned?: boolean; pinOrder?: number; timeZone?: string }) => fetch(`/api/extensions/${encodeURIComponent(id)}`, {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch),
  }).then((r) => json<{ extension: ExtensionListing }>(r)),
  uninstall: (id: string, deleteData: boolean) => fetch(`/api/extensions/${encodeURIComponent(id)}${deleteData ? "?deleteData=1" : ""}`, { method: "DELETE" }).then((r) => json<{ ok: true }>(r)),
  view: <T,>(id: string, view: string, locale: string, period: Period = 7, at?: string) => fetch(`/api/extensions/${encodeURIComponent(id)}/views/${encodeURIComponent(view)}?locale=${encodeURIComponent(locale)}&period=${period}&tz=${encodeURIComponent(deviceTimeZone() ?? "")}${at ? `&at=${at}` : ""}`, { cache: "no-store" }).then((r) => json<T>(r)),
  addRecord: (id: string, collection: string, data: Record<string, unknown>) => fetch(`/api/extensions/${encodeURIComponent(id)}/records`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ collection, data, timeZone: deviceTimeZone() }),
  }).then((r) => json<{ record: unknown }>(r)),
  /** Several records at once; retrying with the same batch id writes only the ones still missing. */
  addRecords: (id: string, collection: string, items: Record<string, unknown>[], batch: string) => fetch(`/api/extensions/${encodeURIComponent(id)}/records`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ collection, items, batch, timeZone: deviceTimeZone() }),
  }).then((r) => json<{ records: unknown[] }>(r)),
  updateRecord: (id: string, collection: string, recordId: string, data: Record<string, unknown>) => fetch(`/api/extensions/${encodeURIComponent(id)}/records/${encodeURIComponent(recordId)}`, {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ collection, data }),
  }).then((r) => json<{ record: unknown }>(r)),
  deleteRecord: (id: string, collection: string, recordId: string) => fetch(`/api/extensions/${encodeURIComponent(id)}/records/${encodeURIComponent(recordId)}?collection=${encodeURIComponent(collection)}`, { method: "DELETE" }).then((r) => json<{ ok: true }>(r)),
  mailEstimate: (id: string, days: number, billsOnly = false) => fetch(`/api/extensions/${encodeURIComponent(id)}/mail?days=${days}${billsOnly ? "&bills=1" : ""}`, { cache: "no-store" })
    .then((r) => json<{ estimate: { senders: number; messages: number; tokens: number; until?: string } }>(r)),
  mailRun: (id: string, body: { action: "check" } | { action: "backfill"; days: number; after?: string; billsOnly?: boolean; until?: string } | { action: "password"; sender: string; password: string }) => fetch(`/api/extensions/${encodeURIComponent(id)}/mail`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  }).then((r) => json<{ read: number; imported: number; next?: string; until?: string; unlocked?: boolean; error?: "ai_unavailable" | "failed" | "scope_changed" }>(r)),
  senderSuggestions: (id: string) => fetch(`/api/extensions/${encodeURIComponent(id)}/mail?suggest=1`, { cache: "no-store" })
    .then((r) => json<{ days: number; listed: number; room: number; suggestions: SenderSuggestion[] }>(r)),
  senders: (id: string, body: { action: "addSenders"; senders: { address: string; label?: string }[] } | { action: "dismissSenders"; addresses: string[] }) => fetch(`/api/extensions/${encodeURIComponent(id)}/mail`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  }).then((r) => json<{ added?: number; dismissed?: number }>(r)),
  tips: (id: string, body: { action: "hide"; keys: string[] } | { action: "sort"; key: string } | { action: "apply"; key: string; changes: { id: string; to: string; tag?: string }[] } | { action: "keep"; ids: string[] } | { action: "later" }) => fetch(`/api/extensions/${encodeURIComponent(id)}/tips`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, timeZone: deviceTimeZone() }),
  }).then((r) => json<{ hidden?: number; moved?: number; to?: string; ok?: boolean; read?: number; proposals?: SortProposal[]; unsure?: number; error?: "ai_unavailable" | "failed" }>(r)),
  importFile: (id: string, filename: string, text: string) => fetch(`/api/extensions/${encodeURIComponent(id)}/import`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ filename, text }),
  }).then((r) => json<{ rows: number; imported: number; skipped: number; truncated: boolean; error?: "ai_unavailable" | "failed" }>(r)),
  exportHref: (id: string) => `/api/extensions/${encodeURIComponent(id)}/export`,
};
/** Installed extensions, refreshed whenever something announces a change. */
export function useInstalledExtensions(enabled = true) {
  const [extensions, setExtensions] = useState<ExtensionListing[] | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const refresh = () => { void extensionsApi.list().then((r) => { if (active && Array.isArray(r?.extensions)) setExtensions(r.extensions); }).catch(() => undefined); };
    refresh();
    const stop = onExtensionsChanged(refresh);
    return () => { active = false; stop(); };
  }, [enabled]);
  return extensions;
}
/** Open Alba with a message ready to send (the user can add a photo first). */
export function askAlbaHref(text: string) {
  return `/manager?ask=${encodeURIComponent(text)}`;
}
/**
 * Go to an app page: client-side for the workspace surfaces, through the router for the rest.
 * Unlike useAppNavigation it never falls back to a document load after a client-side switch.
 */
export function useGo() {
  const router = useRouter();
  return useCallback((href: string) => {
    if (navigationModeFor(href) === "client") navigateClient(href);
    else router.push(href as never);
  }, [router]);
}
/** Change the query string of the current page without a navigation. */
export function replaceQuery(href: string) {
  window.history.replaceState(window.history.state, "", href);
}
