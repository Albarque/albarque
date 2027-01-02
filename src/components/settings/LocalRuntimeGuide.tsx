"use client";
import { Download, ExternalLink, HardDrive, Radio } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Inventory } from "@/lib/local-models";
import { installers, useRuntimeWatch } from "./use-runtime-watch";
export function LocalRuntimeGuide({ platform, onReady }: {
  platform: Inventory["platform"];
  onReady: (inventory: Inventory) => void;
}) {
  const t = useTranslations("aiProviderSettings.runtimeGuide");
  const { watch, notice, start, stop } = useRuntimeWatch(onReady);
  const installer = installers[platform];

  return (
    <div className="om-runtime-guide">
      {watch ? <>
        <h5 role="status"><Radio size={20} aria-hidden />{t("waiting")}</h5>
        {watch === "installer" ? <ol>
          <li>{t(platform)}</li>
          <li>{t("launch")}</li>
        </ol> : <p>{t("existing")}</p>}
        <p className="om-hint">{t("detect")}</p>
        <button type="button" className="om-button om-button-secondary" onClick={stop}>{t("stop")}</button>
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
