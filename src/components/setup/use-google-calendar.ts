"use client";
import { useEffect, useState } from "react";
import { useProductTransport } from "@/lib/product-transport/context";

export type CalendarState = "loading" | "connected" | "disconnected" | "reauth" | "error";

/** Whether Google Calendar is connected, read once setup needs it. */
export function useGoogleCalendar(active: boolean): CalendarState {
  const { desk } = useProductTransport();
  const [state, setState] = useState<CalendarState>("loading");
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    void desk.calendarConnector.googleStatus({ signal: controller.signal, cache: "no-store" })
      .then(async response => {
        if (!response.ok) throw new Error("Calendar status unavailable");
        const status = await response.json() as { connected: boolean; reauthRequired: boolean };
        if (!controller.signal.aborted) setState(status.reauthRequired ? "reauth" : status.connected ? "connected" : "disconnected");
      })
      .catch(() => { if (!controller.signal.aborted) setState("error"); });
    return () => controller.abort();
  }, [active, desk.calendarConnector]);
  return state;
}
