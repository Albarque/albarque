"use client";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
const CLIENT_NAVIGATION_EVENT = "albarque:client-navigation";
const PRIMARY_WORKSPACE_PATHS = new Set([
  "/manager",
  "/today",
  "/updates",
  "/inbox",
  "/projects",
  "/inbox/mailing-lists",
  "/proposals",
  "/review",
  "/work",
  "/calendar",
  "/relationships",
  "/knowledge"
]);
export function isPrimaryWorkspaceHref(href: string) {
  const pathname = href.split("?", 1)[0]?.split("#", 1)[0] ?? href;
  return PRIMARY_WORKSPACE_PATHS.has(pathname);
}
export type ClientNavigationOptions = {
  preserveState?: boolean;
  replace?: boolean;
  state?: unknown;
};
export function navigateClient(href: string, options: ClientNavigationOptions = {}) {
  if (typeof window === "undefined") return;
  const method = options.replace ? "replaceState" : "pushState";
  const state = Object.prototype.hasOwnProperty.call(options, "state")
    ? options.state
    : options.preserveState
      ? window.history.state
      : null;
  window.history[method](state, "", href);
  window.dispatchEvent(new Event(CLIENT_NAVIGATION_EVENT));
}
export function subscribeClientNavigation(listener: () => void) {
  if (typeof window === "undefined") return () => undefined;
  window.addEventListener(CLIENT_NAVIGATION_EVENT, listener);
  window.addEventListener("popstate", listener);
  return () => {
    window.removeEventListener(CLIENT_NAVIGATION_EVENT, listener);
    window.removeEventListener("popstate", listener);
  };
}
export function useClientPathname(frameworkPathname: string | null) {
  return useSyncExternalStore(subscribeClientNavigation, () => window.location.pathname, () => frameworkPathname);
}
export function useClientSearchParams(frameworkSearchParams: { toString(): string }) {
  const frameworkSearch = frameworkSearchParams.toString();
  const [override, setOverride] = useState<{ base: string; search: string } | null>(null);
  if (override && override.base !== frameworkSearch) setOverride(null);
  useEffect(() => subscribeClientNavigation(() => {
    setOverride({ base: frameworkSearch, search: window.location.search.slice(1) });
  }), [frameworkSearch]);
  const search = override?.base === frameworkSearch ? override.search : frameworkSearch;
  return useMemo(() => new URLSearchParams(search), [search]);
}

// These endpoints start a provider redirect and must load as a document.
const authorizationRoutes = {
  gmail: "/api/email/connectors/gmail/oauth/authorize",
  outlook: "/api/email/accounts/oauth/authorize?provider=outlook",
  calendar: "/api/calendar/connectors/google/oauth/authorize",
  calendarSetup: "/api/calendar/connectors/google/oauth/authorize?from=setup",
};

export function startConnectorAuthorization(provider: keyof typeof authorizationRoutes) {
  window.location.assign(new URL(authorizationRoutes[provider], window.location.origin));
}
