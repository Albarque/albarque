"use client";
import { CircleCheck, CircleMinus, Download, Laptop, RefreshCw } from "lucide-react";
import { useId } from "react";
import { useTranslations } from "next-intl";
import { LocalRuntimeGuide } from "./LocalRuntimeGuide";
import { useLocalModel } from "./use-local-model";
import type { LocalAiStatus } from "@/lib/server/local-ai";
export function LocalModelSetup({ disabled, onSwitch, switching }: {
  disabled: boolean;
  onSwitch: (status: LocalAiStatus) => void;
  switching: (value: boolean) => void;
}) {
  const t = useTranslations("aiProviderSettings.setup");
  const { inventory, setInventory, choice, index, choose, step, percent, ms, error, run, cancel } = useLocalModel({ onSwitch, switching });
  const busy = disabled || !!step;
  const group = useId();
  return (
    <section className="om-local" aria-labelledby={group}>
      <header className="om-local-head">
        <Laptop aria-hidden size={24} />
        <div>
          <h4 id={group}>{t("title")}</h4>
          {inventory ? (
            <div className="om-local-device">
              <span>{t("device", { ram: inventory.ram })}</span>
              {(["ollama", "lmstudio"] as const).map(runtime => (
                <span key={runtime}>
                  {inventory[runtime] ? <CircleCheck size={15} aria-hidden /> : <CircleMinus size={15} aria-hidden />}
                  {runtime === "ollama" ? "Ollama" : "LM Studio"} {t(inventory[runtime] ? "online" : "offline")}
                </span>
              ))}
            </div>
          ) : <p className="om-hint">{t("intro")}</p>}
        </div>
        <button className={`om-button om-button-${inventory ? "quiet" : "secondary"}`} type="button" disabled={busy} onClick={() => void run("scan")}>
          {inventory && <RefreshCw size={15} aria-hidden />}{t(inventory ? "rescan" : "start")}
        </button>
      </header>
      {inventory && step !== "scan" && <div className="om-local-body">
        {!inventory.ollama && !inventory.lmstudio && <LocalRuntimeGuide platform={inventory.platform} onReady={setInventory} />}
        {!inventory.ollama && inventory.lmstudio && <p className="om-hint">{t("optional")} <a href="https://ollama.com/download" target="_blank" rel="noreferrer">{t("website")}</a></p>}
        {inventory.lmstudio && !inventory.choices.some(m => m.provider === "lmstudio") && <p className="om-hint">{t("empty")}</p>}
        {choice && <>
          <fieldset disabled={busy}>
            <legend>{t("model")}</legend>
            <div className="om-local-list">
              {inventory.choices.map((m, i) => (
                <label key={i} className="om-local-row">
                  <input type="radio" name={group} checked={index === i}
                    onChange={() => choose(i)} />
                  <span>
                    <strong>{m.model}</strong>
                    {m.mb > inventory.budgetMB ? <em>{t("large")}</em> : i === 0 && <em>{t("recommended")}</em>}
                    <small>{m.provider === "ollama" ? "Ollama" : "LM Studio"} · {t(m.installed ? "installed" : "download")}</small>
                  </span>
                  <span className="om-local-size">≈{m.mb} MB</span>
                </label>
              ))}
            </div>
          </fieldset>
          {!step && ms === undefined && <p className="om-hint">{t("tradeoff")}</p>}
        </>}
      </div>}
      {error && <p className="om-local-error" role="alert">{error}</p>}
      {step ? <div className="om-local-action">
        <div role="status">
          <strong>{t(step)} {step === "pull" && percent !== undefined && `${percent}%`}</strong>
          <progress aria-label={t(step)} value={step === "pull" ? percent : undefined} max={100} />
        </div>
        {step !== "switch" && <button className="om-button om-button-secondary" type="button" onClick={cancel}>{t("cancel")}</button>}
      </div> : choice && <div className="om-local-action">
        {ms !== undefined ? <div role="status">
          <strong><CircleCheck size={17} aria-hidden />{t("passed", { seconds: (ms / 1000).toFixed(1) })}</strong>
          <p className="om-hint">{t("replace", { model: choice.model })}</p>
        </div> : <div>
          {!choice.installed && <p>{t("consent", { model: choice.model, mb: choice.mb })}</p>}
          <p className="om-hint">{t("privacy")}</p>
        </div>}
        <button className="om-button om-button-primary" type="button" disabled={busy}
          onClick={() => void run(ms !== undefined ? "switch" : choice.installed ? "check" : "pull")}>
          {ms === undefined && !choice.installed && <Download size={16} aria-hidden />}
          {t(ms !== undefined ? "enable" : choice.installed ? "test" : "agree")}
        </button>
      </div>}
    </section>
  );
}
