"use client";
import { useId, useState } from "react";
import { useHydrated } from "@/lib/use-render-inputs";
import { GUIDES } from "./guides";
import type { WalkthroughGuide } from "./types";

/** "Seen" is a mark on this device, like the release notes and the setup guide. Records are not involved. */
export const guideSeenKey = (extensionId: string, version: number) => `albarque.extensionGuide.seen:${extensionId}:${version}`;

function seen(key: string) {
  try { return window.localStorage.getItem(key) === "1"; } catch { return true; } // Storage off: don't offer it on every visit.
}
export function markGuideSeen(key: string) {
  try { window.localStorage.setItem(key, "1"); } catch { /* The Guide button still works. */ }
}

type State = { key: string | null; offer: boolean; step: number | null };

/** One extension's guide: whether to offer it, and the step on screen. Pass undefined until the extension is known. */
export function useWalkthrough(extensionId: string | undefined, guides: Readonly<Record<string, WalkthroughGuide | null>> = GUIDES) {
  const hydrated = useHydrated();
  const guide = (extensionId && guides[extensionId]) || null;
  const key = hydrated && extensionId && guide?.steps.length ? guideSeenKey(extensionId, guide.version) : null;
  const [state, setState] = useState<State>({ key: null, offer: false, step: null });
  if (state.key !== key) setState({ key, offer: key !== null && !seen(key), step: null });
  const buttonId = useId();

  const current = state.key === key ? state : { offer: false, step: null };
  const change = (patch: Partial<State>) => setState((s) => ({ ...s, ...patch }));
  return {
    guide: key ? guide : null, seenKey: key, offered: current.offer, step: current.step, buttonId,
    start: () => change({ offer: false, step: 0 }),
    decline: () => change({ offer: false }),
    show: (step: number) => change({ step }),
    close: () => change({ step: null }),
  };
}
export type Walkthrough = ReturnType<typeof useWalkthrough>;
