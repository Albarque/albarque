"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import { useEffect, useState } from "react";
import type { AccountPlan } from "@/lib/account-plan";
/** Identity-keyed state prevents another account's plan flashing during switches. */
export function useAccountPlan(identity?: string) {
  const { workspaceOps } = useProductTransport();
  const [state, setState] = useState<{ identity: string; plan: AccountPlan }>();
  useEffect(() => {
    if (!identity) return;
    let disposed = false;
    let latest = 0;
    const controller = new AbortController();
    const load = async () => {
      const request = ++latest;
      try {
        const response = await workspaceOps.capabilities({ signal: controller.signal });
        if (!response.ok) throw new Error("Plan unavailable");
        const payload = response.value;
        if (!disposed && request === latest) {
          setState(payload.plan ? { identity, plan: payload.plan } : undefined);
        }
      } catch {
        if (!disposed && request === latest) setState(undefined);
      }
    };
    void load();
    window.addEventListener("focus", load);
    return () => { disposed = true; controller.abort(); window.removeEventListener("focus", load); };
  }, [identity, workspaceOps]);
  return state && state.identity === identity ? state.plan : undefined;
}
