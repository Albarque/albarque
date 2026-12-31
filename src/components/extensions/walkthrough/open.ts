import { useSyncExternalStore } from "react";

let open = 0;
const listeners = new Set<() => void>();
const change = (by: number) => { open += by; for (const tell of listeners) tell(); };
/** Says that a guide is on screen, until the returned function is called. */
export function guideOpened() {
  change(1);
  return () => change(-1);
}
const subscribe = (tell: () => void) => { listeners.add(tell); return () => { listeners.delete(tell); }; };
/** Whether a guide is on screen, for parts of a page that fold away: a guide points at them. */
export const useGuideOpen = () => useSyncExternalStore(subscribe, () => open > 0, () => false);
