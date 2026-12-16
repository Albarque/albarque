import { act, renderHook } from "@testing-library/react";
import { useLayoutEffect, useState } from "react";
import { expect, it } from "vitest";
import { useInputsChanged } from "./use-render-inputs";

it("resets a scoped edit before commit without losing unrelated edits", () => {
  const seen: string[] = [];
  const { result, rerender } = renderHook(({ owner, slot }) => {
    const [title, setTitle] = useState("");
    const [filter, setFilter] = useState("");
    if (useInputsChanged(owner, slot)) setTitle("");
    useLayoutEffect(() => { seen.push(owner + slot + title); });
    return { title, setTitle, filter, setFilter };
  }, { initialProps: { owner: "a", slot: 1 } });
  act(() => { result.current.setTitle("draft"); result.current.setFilter("active"); });
  rerender({ owner: "a", slot: 1 });
  expect(result.current.title).toBe("draft");
  rerender({ owner: "a", slot: 2 });
  expect(result.current.title).toBe("");
  expect(seen).not.toContain("a2draft");
  act(() => { result.current.setTitle("second"); });
  rerender({ owner: "b", slot: 2 });
  expect(seen).not.toContain("b2second");
  expect(result.current.filter).toBe("active");
});
