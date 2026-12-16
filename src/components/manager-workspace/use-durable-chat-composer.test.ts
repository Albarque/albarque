"use client";

import { act, renderHook } from "@testing-library/react";
import { useLayoutEffect } from "react";
import { afterEach, expect, it } from "vitest";
import { useDurableChatComposer } from "./use-durable-chat-composer";

afterEach(() => sessionStorage.clear());

it("never commits the previous conversation's draft after a switch", () => {
  sessionStorage.setItem("a", "first");
  sessionStorage.setItem("b", "second");
  const seen: string[] = [];
  const { result, rerender } = renderHook((key: string) => {
    const composer = useDurableChatComposer(key);
    useLayoutEffect(() => { seen.push(key + ":" + composer.draft); });
    return composer;
  }, { initialProps: "a" });

  const pending = result.current.snapshot();
  rerender("b");
  expect(seen).not.toContain("b:first");
  expect(result.current.draft).toBe("second");
  rerender("a");
  act(() => { result.current.clearSubmitted(pending); });
  expect(result.current.draft).toBe("first");
  const submitted = result.current.snapshot();
  act(() => { result.current.setDraft("newer"); result.current.clearSubmitted(submitted); });
  expect(result.current.draft).toBe("newer");
  expect(sessionStorage.getItem("a")).toBe("newer");
});
