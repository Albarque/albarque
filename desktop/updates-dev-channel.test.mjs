// @vitest-environment node
import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { createUpdater } from "./updates.mjs";

/** @param {string} code */
const updaterError = (code) => Object.assign(new Error(code), { code });

/**
 * Enough of semantic versioning for these single-digit versions: 0.2.3 comes
 * after 0.2.3-dev.1.
 * @param {string} version
 */
const order = (version) => (version.includes("-") ? version : `${version}-~`);

/**
 * Answers like electron-updater: "dev" offers development builds only,
 * "latest" the latest stable release. Every failure is an "error" event and a
 * rejected promise.
 * @param {{ installed: string, dev?: string | Error, latest?: string | Error }} releases
 */
function publishedReleases({ installed, dev = updaterError("ERR_UPDATER_NO_PUBLISHED_VERSIONS"), latest = installed }) {
  const emitter = new EventEmitter();
  /** @type {(string | null)[]} */
  const checked = [];
  const updater = Object.assign(emitter, {
    autoDownload: false,
    allowPrerelease: false,
    allowDowngrade: false,
    channel: /** @type {string | null} */ (null),
    autoInstallOnAppQuit: true,
    logger: /** @type {unknown} */ (null),
    checked,
    async checkForUpdates() {
      const channel = updater.channel;
      checked.push(channel);
      emitter.emit("checking-for-update");
      await Promise.resolve();
      const found = channel === "dev" ? dev : latest;
      if (found instanceof Error) {
        emitter.emit("error", found);
        throw found;
      }
      if (order(found) <= order(installed)) return emitter.emit("update-not-available", { version: found });
      emitter.emit("update-available", { version: found });
      return emitter.emit("update-downloaded", { version: found });
    },
    quitAndInstall: vi.fn()
  });
  return updater;
}

/** @param {Parameters<typeof publishedReleases>[0]} releases */
function devCopy(releases) {
  const autoUpdater = publishedReleases(releases);
  /** @type {string[]} */
  const statuses = [];
  const updater = createUpdater({
    autoUpdater, currentVersion: releases.installed, unsupportedReason: null, channel: "dev",
    notify: vi.fn(), log: () => {}, onChange: (state) => statuses.push(state.status)
  });
  return { autoUpdater, updater, statuses };
}

describe("a copy on the dev channel", () => {
  it("takes a newer development build without looking further", async () => {
    const { autoUpdater, updater } = devCopy({ installed: "0.2.3-dev.1", dev: "0.2.4-dev.1", latest: "0.2.3" });
    expect(await updater.check()).toMatchObject({ status: "ready", availableVersion: "0.2.4-dev.1" });
    expect(autoUpdater.checked).toEqual(["dev"]);
  });

  it("takes the stable version once no development build is newer", async () => {
    const { autoUpdater, updater, statuses } = devCopy({ installed: "0.2.3-dev.1", dev: "0.2.3-dev.1", latest: "0.2.3" });
    expect(await updater.check()).toMatchObject({ status: "ready", availableVersion: "0.2.3", updateChannel: "dev" });
    expect(autoUpdater.checked).toEqual(["dev", "latest"]);
    expect(autoUpdater).toMatchObject({ allowPrerelease: false, allowDowngrade: false });
    // It never claimed to be up to date in between.
    expect(statuses).not.toContain("current");
  });

  it("looks for a development build first again at the next check", async () => {
    const { autoUpdater, updater } = devCopy({ installed: "0.2.3-dev.1", dev: "0.2.3-dev.1", latest: "0.2.1" });
    expect(await updater.check()).toMatchObject({ status: "current", availableVersion: null });
    await updater.check();
    expect(autoUpdater.checked).toEqual(["dev", "latest", "dev", "latest"]);
  });

  it.each(["ERR_UPDATER_NO_PUBLISHED_VERSIONS", "ERR_UPDATER_CHANNEL_FILE_NOT_FOUND"])("takes the stable version when dev has nothing for it (%s)", async (code) => {
    const { updater, statuses } = devCopy({ installed: "0.2.3-dev.1", dev: updaterError(code), latest: "0.2.3" });
    expect(await updater.check()).toMatchObject({ status: "ready", availableVersion: "0.2.3" });
    expect(statuses).not.toContain("error");
  });

  it("reports a failed check instead of hiding it behind the stable one", async () => {
    const { autoUpdater, updater } = devCopy({ installed: "0.2.3-dev.1", dev: new Error("offline"), latest: "0.2.3" });
    expect(await updater.check()).toMatchObject({ status: "error", reason: "check-failed" });
    expect(autoUpdater.checked).toEqual(["dev"]);
  });

  it("leaves the updater on the channel chosen during a check", async () => {
    const { autoUpdater, updater } = devCopy({ installed: "0.2.3-dev.1", dev: "0.2.3-dev.1", latest: "0.2.1" });
    const checking = updater.check();
    updater.setChannel("preview");
    await checking;
    expect(autoUpdater).toMatchObject({ channel: "beta", allowPrerelease: true });
    expect(autoUpdater.checked).toEqual(["dev", "beta"]);
  });
});

it("a stable copy still ignores a development build", async () => {
  const autoUpdater = publishedReleases({ installed: "0.2.2", latest: "0.2.3-dev.1" });
  const updater = createUpdater({ autoUpdater, currentVersion: "0.2.2", unsupportedReason: null, notify: vi.fn() });
  expect(await updater.check()).toMatchObject({ status: "idle", availableVersion: null });
});
