"use client";
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { progressLines, type Inventory } from "@/lib/local-models";
import type { LocalAiStatus } from "@/lib/server/local-ai";
import { scanDevice } from "./use-runtime-watch";
type Step = "scan" | "pull" | "check" | "switch";
/** Finds, downloads, tests and switches to a model on this computer. Settings and first-run setup share it. */
export function useLocalModel({ onSwitch, switching }: {
  onSwitch: (status: LocalAiStatus) => void;
  switching: (value: boolean) => void;
}) {
  const t = useTranslations("aiProviderSettings.setup");
  const [inventory, setInventory] = useState<Inventory>();
  const [index, setIndex] = useState(0);
  const [step, setStep] = useState<Step>();
  const [percent, setPercent] = useState<number>();
  const [ms, setMs] = useState<number>();
  const [error, setError] = useState("");
  const active = useRef<AbortController | null>(null);
  const choice = inventory?.choices[index];
  useEffect(() => () => active.current?.abort(), []);

  /** Downloads, tests or switches. `enable` switches straight after a passed test, for a button that says so. */
  async function run(action: Step, enable = false) {
    const controller = new AbortController();
    // Once confirmed, allow the switch to finish and broadcast its result across navigation.
    active.current = action === "switch" ? null : controller;
    const { signal } = controller;
    const post = (operation: Step) => fetch("/api/workspace/ai-provider/setup", {
      method: "POST", signal, headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: operation, provider: choice?.provider, model: choice?.model,
        ...(operation === "pull" ? { consentMB: choice?.mb } : {}) }),
    });
    setStep(action); setError(""); setPercent(undefined); setMs(undefined);
    if (action === "switch") switching(true);
    let phase = action;
    try {
      if (action === "pull") {
        let complete = false;
        const download = await post("pull");
        if (download.status === 409) {
          setError(t("inProgress"));
          return false;
        }
        for await (const line of progressLines(download)) {
          if (line.error) throw new Error();
          if (line.done) complete = true;
          else setPercent(line.percent);
        }
        if (!complete) throw new Error();
        setInventory(old => old && ({ ...old, choices: old.choices.map((m, i) => i === index ? { ...m, installed: true } : m) }));
        phase = "check";
        setStep(phase);
      }
      const response = phase === "scan" ? await scanDevice(signal) : await post(phase);
      if (!response.ok) throw new Error();
      const body = await response.json();
      signal.throwIfAborted();
      if (phase === "scan") {
        setInventory(body); setIndex(0);
      } else if (phase === "switch") {
        onSwitch(body); setInventory(undefined);
      } else {
        setMs(body.ms);
        if (enable) {
          phase = "switch";
          active.current = null;
          setStep(phase); switching(true);
          const switched = await post(phase);
          if (!switched.ok) throw new Error();
          onSwitch(await switched.json());
          return true;
        }
      }
      return true;
    } catch {
      setError(signal.aborted ? t("cancelled") : t(`${phase}Error`));
      return false;
    } finally {
      active.current = null;
      setStep(undefined);
      if (action === "switch" || enable) switching(false);
    }
  }

  return {
    inventory, setInventory, choice, index, step, percent, ms, error, run,
    choose(next: number) { setIndex(next); setMs(undefined); setError(""); },
    cancel: () => active.current?.abort(),
  };
}
