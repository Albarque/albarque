import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { navigateClient, useClientPathname, useClientSearchParams } from "./client-navigation";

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
