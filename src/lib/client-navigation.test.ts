import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { navigateClient, useAppNavigation, useClientPathname, useClientSearchParams } from "./client-navigation";

afterEach(() => window.history.replaceState(null, "", "/"));

it("tracks workspace links, framework navigation and browser history", () => {
  const { result, rerender } = renderHook(({ path, query }) => ({
    path: useClientPathname(path),
    id: useClientSearchParams(new URLSearchParams(query)).get("itemId"),
  }), { initialProps: { path: "/", query: "" } });

  rerender({ path: "/", query: "itemId=framework" });
  expect(result.current.id).toBe("framework");
  act(() => navigateClient("/calendar?itemId=abc"));
  expect(result.current).toEqual({ path: "/calendar", id: "abc" });
  window.history.pushState(null, "", "/projects");
  rerender({ path: "/projects", query: "" });
  expect(result.current).toEqual({ path: "/projects", id: null });
  act(() => {
    window.history.replaceState(null, "", "/calendar?itemId=def");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  expect(result.current).toEqual({ path: "/calendar", id: "def" });
});

const router = vi.hoisted(() => ({ push: vi.fn(), pathname: "/inbox" }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => router.pathname }));

it("sends non-workspace links through the framework router, even after a client surface switch", () => {
  router.push.mockClear();
  const assign = vi.fn();
  vi.stubGlobal("location", { pathname: "/inbox", search: "", assign });
  try {
    // The framework page is the Expense book extension; the user then switched to Inbox client-side.
    router.pathname = "/extensions/expense-book";
    const { result } = renderHook(() => useAppNavigation());
    act(() => result.current("/settings/email/drafting"));
    expect(assign).toHaveBeenCalledWith("/settings/email/drafting");
    expect(router.push).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }

  router.pathname = "/inbox";
  window.history.replaceState(null, "", "/inbox");
  const { result } = renderHook(() => useAppNavigation());
  act(() => result.current("/settings/email/drafting"));
  expect(router.push).toHaveBeenCalledWith("/settings/email/drafting");

  act(() => result.current("/calendar"));
  expect(window.location.pathname).toBe("/calendar");
  expect(router.push).toHaveBeenCalledTimes(1);
});
