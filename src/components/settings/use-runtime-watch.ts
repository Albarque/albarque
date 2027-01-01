"use client";
import { useEffect, useState } from "react";
import type { Inventory } from "@/lib/local-models";
// Estimates from github.com/ollama/ollama/releases/tag/v0.40.22.
// At release time compare asset sizes with that baseline and refresh estimates when they drift.
// Follow the publisher's stable channel. Never accept a URL from a runtime.
export const installers = {
  windows: { url: "https://github.com/ollama/ollama/releases/latest/download/OllamaSetup.exe", os: "Windows", size: "2.05 GB" },
  mac: { url: "https://github.com/ollama/ollama/releases/latest/download/Ollama.dmg", os: "macOS", size: "238 MB" },
  linux: { url: "https://docs.ollama.com/linux", os: "Linux", size: "1.7 GB" },
};
export function scanDevice(signal: AbortSignal) {
  return fetch("/api/workspace/ai-provider/setup", {
    method: "POST", signal, headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "scan" }),
  });
}
type Watch = "installer" | "existing";
/** After a download starts, looks for Ollama or LM Studio on this computer until one answers. */
export function useRuntimeWatch(onReady: (inventory: Inventory) => void) {
  const [watch, setWatch] = useState<Watch>();
  const [notice, setNotice] = useState<"timeout" | "failed">();

  useEffect(() => {
    if (!watch) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    const deadline = window.setTimeout(() => {
      controller.abort();
      setWatch(undefined);
      setNotice("timeout");
    }, 30 * 60_000);

    async function detect() {
      try {
        const response = await scanDevice(signal);
        if (!response.ok) throw new Error();
        const result: Inventory = await response.json();
        if (signal.aborted) return;
        if (result.ollama || result.lmstudio) {
          onReady(result);
          return;
        }
        timer = window.setTimeout(detect, 5000);
      } catch {
        if (signal.aborted) return;
        setWatch(undefined);
        setNotice("failed");
      }
    }

    timer = window.setTimeout(detect, 3000);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      window.clearTimeout(deadline);
    };
  }, [watch, onReady]);

  function start(mode: Watch) {
    setNotice(undefined);
    setWatch(mode);
  }

  return { watch, notice, start, stop: () => setWatch(undefined) };
}
