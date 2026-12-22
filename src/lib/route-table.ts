// The app's primary workspace routes: which surface each path shows, which nav item it
// highlights, which code chunk warms it and whether a client-side switch reaches it.
// Navigation, the surface host, prefetching and the app shell's nav all read this table.

export type PrimarySurface =
  | "manager"
  | "today"
  | "updates"
  | "inbox"
  | "projects"
  | "mailing-lists"
  | "proposals"
  | "calendar"
  | "work"
  | "relationships"
  | "knowledge";

/** Code chunk that prefetchPrimarySurface warms; paths sharing a key share one download. */
export type SurfacePrefetchKey = "manager" | "today" | "projects" | "calendar" | "inbox" | "review" | "workspace-routes";

type RouteRow = {
  /** Exact pathname: no locale prefix, query, hash or trailing slash. */
  path: string;
  /** Nav item highlighted on this path and on every path under its first segment. */
  nav: string;
  /** Surface that PrimarySurfaceHost keeps mounted while this path is open. */
  surface?: PrimarySurface;
  /**
   * The host also shows `surface` for paths under this one, such as /relationships/:id,
   * and `clientSwitch` covers them too.
   */
  surfaceIncludesNested?: true;
  /**
   * A primary workspace href: useAppNavigation and useGo switch to it in place, and the
   * app shell prefetches its chunk. Every other path goes through the framework router.
   */
  clientSwitch?: true;
  /** Chunk prefetched for this exact path. */
  prefetch?: SurfacePrefetchKey;
};

const ROUTES: readonly RouteRow[] = [
  { path: "/manager", nav: "manager", surface: "manager", clientSwitch: true, prefetch: "manager" },
  { path: "/today", nav: "today", surface: "today", clientSwitch: true, prefetch: "today" },
  { path: "/updates", nav: "updates", surface: "updates", clientSwitch: true, prefetch: "manager" },
  { path: "/inbox", nav: "inbox", surface: "inbox", clientSwitch: true, prefetch: "inbox" },
  { path: "/inbox/mailing-lists", nav: "inbox", surface: "mailing-lists", clientSwitch: true },
  { path: "/projects", nav: "projects", surface: "projects", clientSwitch: true, prefetch: "projects" },
  { path: "/proposals", nav: "proposals", surface: "proposals", clientSwitch: true, prefetch: "review" },
  { path: "/review", nav: "proposals", surface: "proposals", clientSwitch: true, prefetch: "review" },
  { path: "/work", nav: "projects", surface: "work", clientSwitch: true },
  { path: "/calendar", nav: "calendar", surface: "calendar", clientSwitch: true, prefetch: "calendar" },
  // A contact page (/relationships/:id) shows the Relationships surface and is client-switched too.
  { path: "/relationships", nav: "relationships", surface: "relationships", surfaceIncludesNested: true, clientSwitch: true, prefetch: "workspace-routes" },
  { path: "/knowledge", nav: "knowledge", surface: "knowledge", clientSwitch: true, prefetch: "workspace-routes" },
  // Older URLs that only highlight the nav item that replaced them.
  { path: "/chat", nav: "manager" },
  { path: "/tasks", nav: "projects" },
  { path: "/plans", nav: "projects" },
  { path: "/people", nav: "relationships" },
  { path: "/notes", nav: "knowledge" },
  { path: "/memory", nav: "knowledge" },
];

const ROUTE_BY_PATH = new Map(ROUTES.map((route) => [route.path, route]));
const NESTED_SURFACE_ROUTES = ROUTES.filter((route) => route.surfaceIncludesNested);
const NAV_BY_SEGMENT = new Map(ROUTES.map((route) => [firstSegment(route.path), route.nav]));
/** Nav items whose page is not `/${id}`. */
const NAV_TARGET_HREFS = new Map([
  ["settings-plan", "/settings/plan"],
  ["settings-account", "/settings/account"],
  ["settings-email-categories", "/settings/email/categories"],
]);

function firstSegment(path: string) {
  return path.split("/").filter(Boolean)[0];
}

function pathnameOfHref(href: string) {
  return href.split("?", 1)[0]?.split("#", 1)[0] ?? href;
}

/** True for the primary workspace hrefs that navigation switches to in place. */
export function isClientSwitchableHref(href: string) {
  const pathname = pathnameOfHref(href);
  const exact = ROUTE_BY_PATH.get(pathname);
  if (exact) return exact.clientSwitch === true;
  return NESTED_SURFACE_ROUTES.some((route) => route.clientSwitch && pathname.startsWith(`${route.path}/`));
}

/** The surface PrimarySurfaceHost shows for a pathname, or null to show the framework page. */
export function primarySurfaceForPath(pathname: string | null): PrimarySurface | null {
  if (pathname == null) return null;
  const exact = ROUTE_BY_PATH.get(pathname)?.surface;
  if (exact) return exact;
  return NESTED_SURFACE_ROUTES.find((route) => pathname.startsWith(`${route.path}/`))?.surface ?? null;
}

/** The chunk to prefetch for an exact pathname. */
export function prefetchKeyForPath(pathname: string): SurfacePrefetchKey | null {
  return ROUTE_BY_PATH.get(pathname)?.prefetch ?? null;
}

/** The chunk to prefetch for an href, read from its pathname alone (no query or fragment). */
export function prefetchKeyForHref(href: string): SurfacePrefetchKey | null {
  return prefetchKeyForPath(pathnameOfHref(href));
}

/** The nav item to highlight for the current pathname. */
export function mapPathToNav(path: string | null): string {
  if (!path || path === "/") return "manager";
  if (path === "/settings/plan") return "settings-plan";
  if (path.startsWith("/settings")) return "settings-account";
  const segment = firstSegment(path) ?? "chat";
  if (segment === "extensions") {
    const id = path.split("/").filter(Boolean)[1];
    return id ? `ext:${decodeURIComponent(id)}` : "extensions";
  }
  return NAV_BY_SEGMENT.get(segment) ?? segment;
}

/** The page a nav item opens. */
export function hrefForNavTarget(next: string) {
  if (next.startsWith("ext:")) return `/extensions/${encodeURIComponent(next.slice(4))}`;
  return NAV_TARGET_HREFS.get(next) ?? `/${next}`;
}

/** True once a client-side surface switch has left the framework router on an older page. */
export function hasClientNavigationPathMismatch(
  frameworkPathname: string | null,
  clientPathname: string | null
) {
  return frameworkPathname != null
    && clientPathname != null
    && frameworkPathname !== clientPathname;
}

/**
 * How to reach an app href: switch the primary surface in place ("client"), push it
 * through the framework router ("router"), or load it as a document ("document") when a
 * client-side switch has left the router on an older page. Without `pathnames` the
 * mismatch is not checked, so the answer is "client" or "router".
 */
export type NavigationMode = "client" | "router" | "document";
export function navigationModeFor(
  href: string,
  pathnames?: { framework: string | null; client: string | null }
): NavigationMode {
  if (isClientSwitchableHref(href)) return "client";
  if (pathnames && hasClientNavigationPathMismatch(pathnames.framework, pathnames.client)) return "document";
  return "router";
}
