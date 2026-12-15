// @ts-check
/**
 * Window size that suits the screen it is on. The window opens at a size scaled to the screen
 * (never larger than it), and when it ends up bigger than its screen (moved to a smaller screen,
 * or the screen's resolution or scaling changed) it shrinks to fit, so nothing is cut off.
 */

/** @typedef {{ x: number; y: number; width: number; height: number }} Rect */

export const MIN_WINDOW = Object.freeze({ width: 720, height: 520 });
const DEFAULT_SIZE = { width: 1280, height: 820 };
const LARGEST_OPENING_SIZE = { width: 1600, height: 1000 };

/**
 * The size to open at on a screen whose usable area is `workArea`: the default size, grown to
 * most of a large screen, and never larger than the screen. Centred.
 * @param {Rect} workArea
 * @returns {Rect}
 */
export function openingBounds(workArea) {
  const width = Math.min(workArea.width, Math.max(DEFAULT_SIZE.width, Math.min(LARGEST_OPENING_SIZE.width, Math.round(workArea.width * 0.8))));
  const height = Math.min(workArea.height, Math.max(DEFAULT_SIZE.height, Math.min(LARGEST_OPENING_SIZE.height, Math.round(workArea.height * 0.85))));
  return {
    x: workArea.x + Math.round((workArea.width - width) / 2),
    y: workArea.y + Math.round((workArea.height - height) / 2),
    width,
    height
  };
}

/**
 * The smallest size the window may be on this screen: the usual minimum, or the whole screen
 * when that is smaller still.
 * @param {Rect} workArea
 */
export function minimumSize(workArea) {
  return { width: Math.min(MIN_WINDOW.width, workArea.width), height: Math.min(MIN_WINDOW.height, workArea.height) };
}

/**
 * When the window is wider or taller than `workArea`, `bounds` shrunk to fit inside it and moved
 * inside it; otherwise null. A window that fits is left where it is, even partly off screen,
 * since someone may have put it there.
 * @param {Rect} bounds
 * @param {Rect} workArea
 * @returns {Rect | null}
 */
export function fitToWorkArea(bounds, workArea) {
  if (bounds.width <= workArea.width && bounds.height <= workArea.height) return null;
  const width = Math.min(bounds.width, workArea.width);
  const height = Math.min(bounds.height, workArea.height);
  const x = Math.min(Math.max(bounds.x, workArea.x), workArea.x + workArea.width - width);
  const y = Math.min(Math.max(bounds.y, workArea.y), workArea.y + workArea.height - height);
  return { x, y, width, height };
}
