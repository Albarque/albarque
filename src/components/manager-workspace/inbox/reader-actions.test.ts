import { expect, it, vi } from "vitest";
import { createReaderActions } from "./reader-actions";

it("delivers a shortcut only to the intended reader and consumes it once", () => {
  const actions = createReaderActions();
  const first = vi.fn(), second = vi.fn();
  const detach = actions.attach("a", first);
  actions.request("b", "reply");
  expect(first).not.toHaveBeenCalled();

  const unmount = actions.attach("b", second);
  detach();
  expect(second).toHaveBeenCalledExactlyOnceWith("reply", undefined);
  unmount();
  actions.attach("b", second);
  expect(second).toHaveBeenCalledOnce();
  actions.request("b", "forward");
  expect(second).toHaveBeenCalledTimes(2);
});

it("replaces a pending long-press action when the selection changes", () => {
  const actions = createReaderActions();
  const run = vi.fn();
  actions.request("a", "reply_all");
  actions.request("b", "move", "archive");
  actions.attach("a", run);
  expect(run).not.toHaveBeenCalled();
  actions.attach("b", run);
  expect(run).toHaveBeenCalledExactlyOnceWith("move", "archive");
});

it("forgets a queued action when the user leaves before the reader mounts", () => {
  const actions = createReaderActions();
  const run = vi.fn();
  actions.request("a", "move", "archive");
  actions.discardUnlessSelected("a");
  actions.discardUnlessSelected(null);
  actions.attach("a", run);
  expect(run).not.toHaveBeenCalled();
});
