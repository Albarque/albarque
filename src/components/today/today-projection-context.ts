"use client";
import { createContext, useContext, useEffect } from "react";
import type { TodayProjectionHost } from "./today-projection-host";
/**
 * The light half of the Today projection host: what the nav badge and the
 * primary surface host need, without pulling in the loading code.
 */

/** `null` leaves the projection idle. `open` says whether the User is looking at Today. */
export type TodayProjectionControl = { open: boolean } | null;
export const TodayProjectionHostContext = createContext<TodayProjectionHost | null>(null);
export const TodayProjectionControlContext = createContext<((control: TodayProjectionControl) => void) | null>(null);
/** The unseen Today count for the nav badge, with the User it belongs to. */
export const TodayUnseenCountContext = createContext<{ owner: string; count: number } | undefined>(undefined);
/**
 * Switch the nearest projection on (`true`: Today is open, `false`: in the
 * background) or leave it idle (`null`). Does nothing without a provider.
 */
export function useTodayProjectionActivation(open: boolean | null) {
  const request = useContext(TodayProjectionControlContext);
  useEffect(() => {
    if (!request) return;
    request(open === null ? null : { open });
    return () => request(null);
  }, [request, open]);
}
export function useOptionalTodayProjection() {
  return useContext(TodayProjectionHostContext);
}
export function useTodayProjection() {
  const host = useContext(TodayProjectionHostContext);
  if (!host) throw new Error("useTodayProjection needs a TodayProjectionProvider above it.");
  return host;
}
