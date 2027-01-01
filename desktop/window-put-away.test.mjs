// @vitest-environment node
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, it, vi } from "vitest";
import * as shell from "./shell.mjs";

/** The bridge the page gets, over a stand-in for Electron. */
function bridge() {
  const ipcRenderer = Object.assign(new EventEmitter(), { invoke: vi.fn() });
  /** @type {Record<string, any>} */
  const exposed = {};
  runInNewContext(readFileSync(new URL("./preload.cjs", import.meta.url), "utf8"), {
    process, require: () => ({ ipcRenderer, contextBridge: { exposeInMainWorld: (/** @type {string} */ name, /** @type {unknown} */ api) => { exposed[name] = api; } } }),
  });
  return { ipcRenderer, desktop: exposed.albarqueDesktop };
}

it("tells the page before its closed window is hidden", () => {
  const { ipcRenderer, desktop } = bridge();
  /** @type {string[]} */
  const order = [];
  const stop = desktop.onPutAway(() => order.push("page"));
  const window = { webContents: { send: (/** @type {string} */ channel) => { ipcRenderer.emit(channel, {}); } }, hide: () => { order.push("hidden"); } };
  shell.putWindowAway(window);
  expect(order).toEqual(["page", "hidden"]);
  stop();
  shell.putWindowAway(window);
  expect(order).toEqual(["page", "hidden", "hidden"]);
});

/** A window as Electron closes it: its page hears of it, unless the window is destroyed. */
function openWindow({ objects = false, hangs = false } = {}) {
  /** @type {string[]} */
  const log = [];
  const webContents = new EventEmitter();
  const window = Object.assign(new EventEmitter(), {
    webContents,
    close: () => {
      if (hangs) return;
      let leaves = !objects;
      webContents.emit("will-prevent-unload", { preventDefault: () => { leaves = true; } });
      if (!leaves) return;
      log.push("page told");
      window.emit("closed");
    },
    destroy: () => { log.push("destroyed"); window.emit("closed"); },
  });
  return { window: /** @type {any} */ (window), log };
}

it("lets every page send what it still has before the app quits, and destroys one that hangs", async () => {
  const quiet = openWindow(), unsent = openWindow({ objects: true }), stuck = openWindow({ hangs: true });
  await shell.closeWindows([quiet.window, unsent.window, stuck.window], 20);
  await new Promise((resolve) => setTimeout(resolve, 40));
  expect([quiet.log, unsent.log, stuck.log]).toEqual([["page told"], ["page told"], ["destroyed"]]);
});
