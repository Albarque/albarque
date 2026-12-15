"use client";
import { Download, ExternalLink, HardDrive, Radio } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import type { Inventory } from "@/lib/local-models";
// Estimates from github.com/ollama/ollama/releases/tag/v0.40.22.
// At release time compare asset sizes with that baseline and refresh estimates when they drift.
// Follow the publisher's stable channel. Never accept a URL from a runtime.
const installers = {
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
export function LocalRuntimeGuide({ platform, onReady }: {
  platform: Inventory["platform"];
  onReady: (inventory: Inventory) => void;
}) {
  const t = useTranslations("aiProviderSettings.runtimeGuide");
  const [watch, setWatch] = useState<Watch>();
  const [notice, setNotice] = useState<"timeout" | "failed">();
  const installer = installers[platform];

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

  return (
    <div className="om-runtime-guide">
      {watch ? <>
        <h5 role="status"><Radio size={20} aria-hidden />{t("waiting")}</h5>
        {watch === "installer" ? <ol>
          <li>{t(platform)}</li>
          <li>{t("launch")}</li>
        </ol> : <p>{t("existing")}</p>}
        <p className="om-hint">{t("detect")}</p>
        <button type="button" className="om-button om-button-secondary" onClick={() => setWatch(undefined)}>{t("stop")}</button>
      </> : <>
        <h5>{t("title")}</h5>
        <p>{t("description")}</p>
        <div className="om-runtime-package">
          <div>
            <strong><HardDrive size={17} aria-hidden />Ollama · {installer.os}</strong>
            <p className="om-hint">{t("size", { size: installer.size })} {platform === "windows" && t("space")}</p>
          </div>
          <a className="om-button om-button-primary" href={installer.url} target="_blank" rel="noreferrer"
            onClick={() => start("installer")}>
            {platform === "linux" ? <ExternalLink size={16} aria-hidden /> : <Download size={16} aria-hidden />}
            {t(platform === "linux" ? "guide" : "download")}
          </a>
        </div>
        <p className="om-hint">{t(platform === "linux" ? "linuxConsent" : "consent")}</p>
        {notice && <p role="alert">{t(notice)}</p>}
        <details>
          <summary>{t("alternative")}</summary>
          <p>{t("existing")}</p>
          <button type="button" className="om-button om-button-secondary" onClick={() => start("existing")}>{t("listen")}</button>
        </details>
      </>}
    </div>
  );
}
