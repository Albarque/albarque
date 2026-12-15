"use client";
import { useEffect, useMemo, useState } from "react";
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
  const [clientPathname, setClientPathname] = useState<string | null>(() =>
    typeof window !== "undefined" && frameworkPathname !== window.location.pathname
      ? window.location.pathname
      : null
  );

  useEffect(() => {
    const updatePathname = () => setClientPathname(window.location.pathname);
    updatePathname();
    return subscribeClientNavigation(updatePathname);
  }, []);
  useEffect(() => {
    if (frameworkPathname === window.location.pathname) setClientPathname(null);
  }, [frameworkPathname]);

  return clientPathname ?? frameworkPathname;
}
export function useClientSearchParams(frameworkSearchParams: { toString(): string }) {
  const frameworkSearch = frameworkSearchParams.toString();
  const [clientSearch, setClientSearch] = useState<string | null>(null);

  useEffect(
    () => subscribeClientNavigation(() => setClientSearch(window.location.search.slice(1))),
    []
  );
  useEffect(() => {
    if (frameworkSearch === window.location.search.slice(1)) setClientSearch(null);
  }, [frameworkSearch]);

  return useMemo(() => new URLSearchParams(clientSearch ?? frameworkSearch), [clientSearch, frameworkSearch]);
}
