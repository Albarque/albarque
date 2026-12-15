// @ts-check
/**
 * Paths to Albarque's desktop icons in desktop/icons/. The PNGs and the .ico are
 * generated from public/brand/albarque-logo.png.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ICONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "icons");

/**
 * The window icon: Windows wants a multi-size .ico, other platforms take a PNG.
 * @param {NodeJS.Platform} platform
 * @param {string} [dir]
 */
export function windowIconPath(platform, dir = ICONS_DIR) {
  return path.join(dir, platform === "win32" ? "albarque.ico" : "albarque-256.png");
}

/**
 * The tray icon: 16 px on Windows and Linux, 32 px on macOS (where the menu bar
 * is drawn at 2x).
 * @param {NodeJS.Platform} platform
 * @param {string} [dir]
 */
export function trayIconPath(platform, dir = ICONS_DIR) {
  return path.join(dir, platform === "darwin" ? "albarque-32.png" : "albarque-16.png");
}
