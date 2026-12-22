import { describe, expect, it } from "vitest";
import {
  hrefForNavTarget,
  isClientSwitchableHref,
  mapPathToNav,
  navigationModeFor,
  prefetchKeyForHref,
  prefetchKeyForPath,
  primarySurfaceForPath,
} from "./route-table";

const SURFACE_PATHS = [
  "/manager", "/today", "/updates", "/inbox", "/inbox/mailing-lists", "/projects", "/proposals",
  "/review", "/work", "/calendar", "/relationships", "/knowledge",
];

describe("route table", () => {
  it("client-switches only to paths the surface host shows", () => {
    for (const path of SURFACE_PATHS) {
      if (isClientSwitchableHref(path)) expect(primarySurfaceForPath(path), path).not.toBeNull();
    }
  });

  it("prefetches only for paths the surface host shows", () => {
    for (const path of [...SURFACE_PATHS, "/chat", "/tasks", "/people", "/settings"]) {
      if (prefetchKeyForPath(path)) expect(primarySurfaceForPath(path), path).not.toBeNull();
    }
  });

  it("has retired /approvals and /opportunities: no surface, prefetch, client switch or nav item", () => {
    for (const path of ["/approvals", "/opportunities"]) {
      expect(primarySurfaceForPath(path), path).toBeNull();
      expect(prefetchKeyForPath(path), path).toBeNull();
      expect(isClientSwitchableHref(path), path).toBe(false);
      expect(mapPathToNav(path), path).toBe(path.slice(1));
    }
  });

  it("prefetches for an href by its pathname, without its query or fragment", () => {
    expect(prefetchKeyForHref("/inbox#thread")).toBe("inbox");
    expect(prefetchKeyForHref("/calendar?itemId=abc#top")).toBe("calendar");
    expect(prefetchKeyForHref("/today#x?y")).toBe("today");
    expect(prefetchKeyForHref("/relationships/abc#x")).toBeNull();
  });

  it("gives every path under one first segment the same nav item", () => {
    expect(mapPathToNav("/inbox/mailing-lists")).toBe(mapPathToNav("/inbox"));
    expect(mapPathToNav("/relationships/abc")).toBe(mapPathToNav("/relationships"));
  });

  it("opens each primary nav item at a path that highlights it", () => {
    for (const nav of ["manager", "today", "updates", "inbox", "projects", "proposals", "calendar", "relationships", "knowledge"]) {
      const href = hrefForNavTarget(nav);
      expect(mapPathToNav(href), href).toBe(nav);
      expect(isClientSwitchableHref(href), href).toBe(true);
    }
  });
});

describe("navigationModeFor", () => {
  const matching = { framework: "/inbox", client: "/inbox" };
  const switched = { framework: "/extensions/expense-book", client: "/inbox" };

  it("switches to primary workspace hrefs in place, whatever page the router is on", () => {
    expect(navigationModeFor("/calendar?itemId=abc", switched)).toBe("client");
    expect(navigationModeFor("/inbox/mailing-lists", matching)).toBe("client");
    expect(navigationModeFor("/today")).toBe("client");
  });

  it("switches to contact pages under /relationships in place, like /relationships itself", () => {
    expect(navigationModeFor("/relationships/abc", matching)).toBe("client");
    expect(navigationModeFor("/relationships/abc?tab=1#notes", switched)).toBe("client");
    expect(navigationModeFor("/relationships/abc")).toBe("client");
    expect(navigationModeFor("/relationshipsx/abc", matching)).toBe("router");
  });

  it("sends other app pages through the router while it is on the current page", () => {
    expect(navigationModeFor("/settings/email/drafting", matching)).toBe("router");
    expect(navigationModeFor("/settings/email", { framework: null, client: "/inbox" })).toBe("router");
  });

  it("loads other app pages as a document after a client-side switch left the router behind", () => {
    expect(navigationModeFor("/settings/email/drafting", switched)).toBe("document");
    expect(navigationModeFor("/feedback", switched)).toBe("document");
  });

  it("never asks for a document load without the pathnames to compare", () => {
    expect(navigationModeFor("/settings/email/drafting")).toBe("router");
  });
});
