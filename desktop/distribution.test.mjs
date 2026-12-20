// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { distributionMethod, loginItemSupported } from "./distribution.mjs";
import { createUpdater, updateUnsupportedReason } from "./updates.mjs";

describe("distributionMethod", () => {
  it("treats only a packaged Windows app as a Store install", () => {
    expect(distributionMethod({ platform: "win32", windowsStore: true })).toBe("store");
    expect(distributionMethod({ platform: "win32", windowsStore: false })).toBe("direct");
    expect(distributionMethod({ platform: "win32" })).toBe("direct");
    // Electron never sets windowsStore elsewhere; a stray value changes nothing.
    expect(distributionMethod({ platform: "darwin", windowsStore: true })).toBe("direct");
    expect(distributionMethod({ platform: "linux", windowsStore: true })).toBe("direct");
  });

  it("leaves start-at-login to Windows for a Store install", () => {
    expect(loginItemSupported("store")).toBe(false);
    expect(loginItemSupported("direct")).toBe(true);
  });
});

describe("Store installs and the app's own updater", () => {
  const base = { isPackaged: true, platform: /** @type {NodeJS.Platform} */ ("win32"), env: {}, profile: null, hasUpdateConfig: true, version: "0.2.2" };

  it("turns the updater off for a Store install on every channel", () => {
    for (const version of ["0.2.2", "0.2.2-beta.1", "0.2.2-dev.3"]) {
      expect(updateUnsupportedReason({ ...base, version, distribution: "store" })).toBe("store");
    }
    // Even if a package carried an update feed by mistake.
    expect(updateUnsupportedReason({ ...base, hasUpdateConfig: true, distribution: "store" })).toBe("store");
  });

  it("keeps direct installs on the app's own updater", () => {
    expect(updateUnsupportedReason({ ...base, distribution: "direct" })).toBeNull();
    expect(updateUnsupportedReason(base)).toBeNull();
  });

  it("still reports a source checkout as development", () => {
    expect(updateUnsupportedReason({ ...base, isPackaged: false, distribution: "store" })).toBe("development");
  });

  it("never touches electron-updater for a Store install", async () => {
    const autoUpdater = {
      autoDownload: false, allowPrerelease: false, allowDowngrade: false, channel: null, autoInstallOnAppQuit: true, logger: undefined,
      on: vi.fn(), checkForUpdates: vi.fn(async () => null), quitAndInstall: vi.fn()
    };
    const updater = createUpdater({ autoUpdater, currentVersion: "0.2.2", unsupportedReason: "store", distribution: "store", channel: "stable", notify: vi.fn() });
    expect(updater.state()).toMatchObject({ status: "unsupported", reason: "store", distribution: "store" });
    await updater.check();
    updater.setChannel("dev");
    expect(autoUpdater.on).not.toHaveBeenCalled();
    expect(autoUpdater.checkForUpdates).not.toHaveBeenCalled();
    expect(autoUpdater.channel).toBeNull();
    expect(updater.install({ restart: true })).toBe(false);
  });

  it("reports a direct install's distribution in its state", () => {
    const autoUpdater = {
      autoDownload: false, allowPrerelease: false, allowDowngrade: false, channel: null, autoInstallOnAppQuit: true, logger: undefined,
      on: vi.fn(), checkForUpdates: vi.fn(async () => null), quitAndInstall: vi.fn()
    };
    const updater = createUpdater({ autoUpdater, currentVersion: "0.2.2", unsupportedReason: null, notify: vi.fn() });
    expect(updater.state()).toMatchObject({ status: "idle", distribution: "direct" });
  });
});
