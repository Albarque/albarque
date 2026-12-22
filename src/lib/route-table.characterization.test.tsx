// Characterization tests: they pin what the app's route knowledge does today, path by path,
// so the route table can take it over without changing behaviour.
import { act, render, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isPrimaryWorkspaceHref, navigateClient, useAppNavigation } from "./client-navigation";
import { useGo } from "@/components/extensions/extensions-client";
import { PrimarySurfaceHost } from "@/components/manager-workspace/PrimarySurfaceHost";
import { hrefForNavTarget, mapPathToNav, primarySurfaceForPath } from "./route-table";

const loaded: string[] = [];
const CHUNKS = ["manager-workspace/ChatRouteSurface", "manager-workspace/ProjectsSurface", "manager-workspace/CalendarRouteSurface", "manager-workspace/InboxRouteSurface", "today/GlobalTodaySurface", "manager-workspace/LegacyReviewRedirect", "manager-workspace/route-surfaces"];
const router = vi.hoisted(() => ({ push: vi.fn(), prefetch: vi.fn(), pathname: "/" as string | null }));
const projection = vi.hoisted(() => ({ activation: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => router.pathname }));
vi.mock("next/dynamic", () => ({ default: () => function DynamicSurface() { return null; } }));
vi.mock("@/components/today/today-projection-context", () => ({ useTodayProjectionActivation: projection.activation }));
vi.mock("@/components/manager-workspace/WorkspaceContentBoundary", () => ({ WorkspaceContentBoundary: ({ children }: { children: unknown }) => children }));

type Row = [
  href: string,
  primaryWorkspaceHref: boolean,
  hostSurface: string | null,
  prefetchedChunk: string | null,
  navId: string,
];
// [href, isPrimaryWorkspaceHref, primarySurfaceForPath, chunk prefetchPrimarySurface loads, AppShell nav id]
const ROWS: Row[] = [
  ["/manager", true, "manager", "ChatRouteSurface", "manager"],
  ["/today", true, "today", "GlobalTodaySurface", "today"],
  ["/updates", true, "updates", "ChatRouteSurface", "updates"],
  ["/inbox", true, "inbox", "InboxRouteSurface", "inbox"],
  ["/projects", true, "projects", "ProjectsSurface", "projects"],
  ["/inbox/mailing-lists", true, "mailing-lists", null, "inbox"],
  ["/proposals", true, "proposals", "LegacyReviewRedirect", "proposals"],
  ["/review", true, "proposals", "LegacyReviewRedirect", "proposals"],
  ["/work", true, "work", null, "projects"],
  ["/calendar", true, "calendar", "CalendarRouteSurface", "calendar"],
  ["/relationships", true, "relationships", "route-surfaces", "relationships"],
  ["/knowledge", true, "knowledge", "route-surfaces", "knowledge"],
  ["/approvals", false, null, null, "approvals"],
  ["/opportunities", false, null, null, "opportunities"],
  ["/relationships/abc", true, "relationships", null, "relationships"],
  ["/relationships/abc/def", true, "relationships", null, "relationships"],
  ["/relationships/", true, "relationships", null, "relationships"],
  ["/today/x", false, null, null, "today"],
  ["/inbox/thread-1", false, null, null, "inbox"],
  ["/projects/p1", false, null, null, "projects"],
  ["/calendar/2026", false, null, null, "calendar"],
  ["/knowledge/files", false, null, null, "knowledge"],
  ["/work/x", false, null, null, "projects"],
  ["/approvals/x", false, null, null, "approvals"],
  ["/today/", false, null, null, "today"],
  ["/inbox/mailing-lists/", false, null, null, "inbox"],
  ["/en/today", false, null, null, "en"],
  ["/ja/inbox", false, null, null, "ja"],
  ["/zh/relationships/abc", false, null, null, "zh"],
  ["/en", false, null, null, "en"],
  ["/", false, null, null, "manager"],
  ["", false, null, null, "manager"],
  ["/today?view=done", true, null, "GlobalTodaySurface", "today?view=done"],
  ["/calendar?itemId=abc", true, null, "CalendarRouteSurface", "calendar?itemId=abc"],
  ["/inbox#x", true, null, "InboxRouteSurface", "inbox#x"],
  ["/today#x?y", true, null, "GlobalTodaySurface", "today#x?y"],
  ["/relationships?x=1", true, null, "route-surfaces", "relationships?x=1"],
  ["/knowledge?view=memory&memoryView=review", true, null, "route-surfaces", "knowledge?view=memory&memoryView=review"],
  ["/relationships/abc?tab=1", true, "relationships", null, "relationships"],
  ["/review?x=1", true, null, "LegacyReviewRedirect", "review?x=1"],
  ["/approvals?x=1", false, null, null, "approvals?x=1"],
  ["/updates#top", true, null, "ChatRouteSurface", "updates#top"],
  ["/manager?ask=hi", true, null, "ChatRouteSurface", "manager?ask=hi"],
  ["/settings", false, null, null, "settings-account"],
  ["/settings/plan", false, null, null, "settings-plan"],
  ["/settings/account", false, null, null, "settings-account"],
  ["/settings/email/categories", false, null, null, "settings-account"],
  ["/settingsx", false, null, null, "settings-account"],
  ["/feedback", false, null, null, "feedback"],
  ["/feedback/x", false, null, null, "feedback"],
  ["/chat", false, null, null, "manager"],
  ["/chat/abc", false, null, null, "manager"],
  ["/tasks", false, null, null, "projects"],
  ["/plans", false, null, null, "projects"],
  ["/people", false, null, null, "relationships"],
  ["/people/p", false, null, null, "relationships"],
  ["/notes", false, null, null, "knowledge"],
  ["/memory", false, null, null, "knowledge"],
  ["/extensions", false, null, null, "extensions"],
  ["/extensions/expense-book", false, null, null, "ext:expense-book"],
  ["/extensions/a%20b", false, null, null, "ext:a b"],
  ["https://example.com/today", false, null, null, "https:"],
  ["//example.com/today", false, null, null, "example.com"],
  ["mailto:someone@example.com", false, null, null, "mailto:someone@example.com"],
  ["/Today", false, null, null, "Today"],
  ["/unknown", false, null, null, "unknown"],
  ["/api/email", false, null, null, "api"],
];
const SAME_ORIGIN = ROWS.filter(([href]) => href.startsWith("/") && !href.startsWith("//"));
const PATHNAMES = SAME_ORIGIN.filter(([href]) => !/[?#]/.test(href));

afterEach(() => {
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  router.push.mockClear();
  router.pathname = "/";
});

describe("isPrimaryWorkspaceHref", () => {
  it.each(ROWS)("%s", (href, primary) => {
    expect(isPrimaryWorkspaceHref(href)).toBe(primary);
  });
});

describe("primarySurfaceForPath", () => {
  it.each(ROWS)("%s", (href, _primary, surface) => {
    expect(primarySurfaceForPath(href)).toBe(surface);
  });
  it("shows the framework page without a pathname", () => {
    expect(primarySurfaceForPath(null)).toBeNull();
  });
});

describe("mapPathToNav (AppShell's active nav item)", () => {
  it.each(ROWS)("%s", (href, _primary, _surface, _chunk, nav) => {
    expect(mapPathToNav(href)).toBe(nav);
  });
  it("highlights the assistant without a pathname", () => {
    expect(mapPathToNav(null)).toBe("manager");
  });
});

describe("hrefForNavTarget (AppShell's nav item pages)", () => {
  it.each([
    ["manager", "/manager"], ["today", "/today"], ["updates", "/updates"], ["inbox", "/inbox"],
    ["projects", "/projects"], ["proposals", "/proposals"], ["calendar", "/calendar"],
    ["relationships", "/relationships"], ["knowledge", "/knowledge"],
    ["settings-plan", "/settings/plan"], ["settings-account", "/settings/account"],
    ["settings-email-categories", "/settings/email/categories"], ["feedback", "/feedback"],
    ["extensions", "/extensions"], ["ext:expense-book", "/extensions/expense-book"],
    ["ext:a b", "/extensions/a%20b"], ["ext:a/b", "/extensions/a%2Fb"], ["unknown", "/unknown"],
  ])("%s", (target, href) => {
    expect(hrefForNavTarget(target)).toBe(href);
  });
});

describe("PrimarySurfaceHost renders the primary surface for the client pathname", () => {
  beforeEach(() => projection.activation.mockClear());
  it.each(PATHNAMES)("%s", (pathname, _primary, surface) => {
    window.history.replaceState(null, "", pathname || "/");
    router.pathname = pathname;
    const { container } = render(<PrimarySurfaceHost><p>framework page</p></PrimarySurfaceHost>);
    const sections = [...container.querySelectorAll("section")].map((section) => section.dataset.primarySurface);
    const expected = pathname === "" ? null : surface;
    expect(sections).toEqual(expected ? [expected] : []);
    expect(container.textContent).toBe(expected ? "" : "framework page");
    expect(projection.activation).toHaveBeenLastCalledWith(expected ? expected === "today" : null);
  });
});

describe("prefetchPrimarySurface", () => {
  beforeEach(() => {
    vi.resetModules();
    loaded.length = 0;
    for (const chunk of CHUNKS) {
      vi.doMock(`@/components/${chunk}`, () => { loaded.push(chunk.split("/")[1]!); return {}; });
    }
  });
  it.each(ROWS)("%s", async (href, _primary, _surface, chunk) => {
    const { prefetchPrimarySurface } = await import("@/components/manager-workspace/primary-surface-loaders");
    prefetchPrimarySurface(href);
    await vi.dynamicImportSettled();
    expect(loaded).toEqual(chunk ? [chunk] : []);
  });
  it("loads each chunk once, sharing it between paths", async () => {
    const { prefetchPrimarySurface } = await import("@/components/manager-workspace/primary-surface-loaders");
    for (const href of ["/manager", "/updates", "/relationships", "/knowledge", "/review", "/proposals", "/manager"]) prefetchPrimarySurface(href);
    await vi.dynamicImportSettled();
    expect(loaded).toEqual(["ChatRouteSurface", "route-surfaces", "LegacyReviewRedirect"]);
  });
});

describe("navigateClient pushes any same-origin href without asking the route table", () => {
  it.each(SAME_ORIGIN)("%s", (href) => {
    const listener = vi.fn();
    window.addEventListener("albarque:client-navigation", listener);
    window.history.replaceState({ previous: true }, "", "/start");
    navigateClient(href);
    window.removeEventListener("albarque:client-navigation", listener);
    const expected = new URL(href || "/start", "http://localhost/start");
    expect(window.location.pathname + window.location.search + window.location.hash).toBe(expected.pathname + expected.search + expected.hash);
    expect(window.history.state).toBeNull();
    expect(listener).toHaveBeenCalledTimes(1);
  });
  it("keeps, replaces or sets history state as asked", () => {
    window.history.replaceState({ previous: true }, "", "/start");
    const pushState = vi.spyOn(window.history, "pushState");
    const replaceState = vi.spyOn(window.history, "replaceState");
    navigateClient("/today", { preserveState: true });
    navigateClient("/inbox", { replace: true });
    navigateClient("/calendar", { replace: true, preserveState: true, state: undefined });
    navigateClient("/projects", { state: { picked: 1 } });
    expect(pushState.mock.calls).toEqual([[{ previous: true }, "", "/today"], [{ picked: 1 }, "", "/projects"]]);
    expect(replaceState.mock.calls).toEqual([[null, "", "/inbox"], [undefined, "", "/calendar"]]);
  });
  it("throws for another origin, like the browser's history API", () => {
    expect(() => navigateClient("https://example.com/today")).toThrow();
  });
});

function observeNavigation() {
  const clientSwitch = vi.fn();
  window.addEventListener("albarque:client-navigation", clientSwitch);
  return () => {
    window.removeEventListener("albarque:client-navigation", clientSwitch);
    return clientSwitch.mock.calls.length;
  };
}

describe("useAppNavigation", () => {
  it.each(ROWS)("%s while the framework page matches the URL", (href, primary) => {
    window.history.replaceState(null, "", "/inbox");
    router.pathname = "/inbox";
    const { result } = renderHook(() => useAppNavigation());
    const stop = observeNavigation();
    act(() => result.current(href));
    expect([stop(), router.push.mock.calls]).toEqual(primary ? [1, []] : [0, [[href]]]);
  });
  it.each(ROWS)("%s after a client-side surface switch", (href, primary) => {
    const assign = vi.fn();
    vi.stubGlobal("location", { pathname: "/inbox", search: "", hash: "", assign });
    router.pathname = "/extensions/expense-book";
    const { result } = renderHook(() => useAppNavigation());
    const pushState = vi.spyOn(window.history, "pushState").mockImplementation(() => undefined);
    act(() => result.current(href));
    expect([pushState.mock.calls.map((call) => call[2]), assign.mock.calls, router.push.mock.calls])
      .toEqual(primary ? [[href], [], []] : [[], [[href]], []]);
  });
});

describe("useGo (extension pages) navigates like useAppNavigation", () => {
  it.each(ROWS)("%s while the framework page matches the URL", (href, primary) => {
    window.history.replaceState(null, "", "/extensions/expense-book");
    router.pathname = "/extensions/expense-book";
    const { result } = renderHook(() => useGo());
    const stop = observeNavigation();
    act(() => result.current(href));
    expect([stop(), router.push.mock.calls]).toEqual(primary ? [1, []] : [0, [[href]]]);
  });
  it.each(ROWS)("%s after a client-side surface switch", (href, primary) => {
    const assign = vi.fn();
    vi.stubGlobal("location", { pathname: "/inbox", search: "", hash: "", assign });
    router.pathname = "/extensions/expense-book";
    const { result } = renderHook(() => useGo());
    const pushState = vi.spyOn(window.history, "pushState").mockImplementation(() => undefined);
    act(() => result.current(href));
    expect([pushState.mock.calls.map((call) => call[2]), assign.mock.calls, router.push.mock.calls])
      .toEqual(primary ? [[href], [], []] : [[], [[href]], []]);
  });
});
