/**
 * Calls back when the desktop window is closed while the app keeps running, so
 * nothing in it can be seen or pressed until it is opened again. Minimizing
 * doesn't count. Returns a function that stops listening.
 */
export function onWindowPutAway(listener: () => void): () => void {
  const desktop = (window as Window & { albarqueDesktop?: { onPutAway?(listener: () => void): () => void } }).albarqueDesktop;
  return desktop?.onPutAway?.(listener) ?? (() => undefined);
}
