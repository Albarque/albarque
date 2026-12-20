// @ts-check
/**
 * How this copy of the app was installed, which decides who updates it
 * (docs/maintenance/releases.md):
 *
 * - "store": installed from the Microsoft Store as an MSIX/AppX package. The
 *   Store installs every update, so the app's own updater stays off, and
 *   Windows manages start-at-login for packaged apps.
 * - "direct": an installer, disk image, AppImage or package downloaded from a
 *   release, or a local build. The app's own updater handles these
 *   (desktop/updates.mjs).
 *
 * Kept free of Electron imports so it can be tested.
 */

/** @typedef {"store" | "direct"} DistributionMethod */

/**
 * Electron sets `process.windowsStore` to true only when the running app has
 * a Windows package identity, which an MSIX/AppX install from the Store has.
 * @param {{ platform: NodeJS.Platform, windowsStore?: boolean }} context
 * @returns {DistributionMethod}
 */
export function distributionMethod({ platform, windowsStore }) {
  return platform === "win32" && windowsStore === true ? "store" : "direct";
}

/**
 * Whether the app may change "open at login" through Electron. Windows ignores
 * that setting for packaged apps (they declare a startup task in their
 * manifest instead), so a Store copy shows no such switch rather than one
 * that does nothing.
 * @param {DistributionMethod} distribution
 */
export function loginItemSupported(distribution) {
  return distribution !== "store";
}
