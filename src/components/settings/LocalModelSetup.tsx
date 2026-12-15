"use client";
import { CircleCheck, CircleMinus, Download, Laptop, RefreshCw } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { progressLines, type Inventory } from "@/lib/local-models";
import { LocalRuntimeGuide, scanDevice } from "./LocalRuntimeGuide";
import type { LocalAiStatus } from "@/lib/server/local-ai";
type Step = "scan" | "pull" | "check" | "switch";
export function LocalModelSetup({ disabled, onSwitch, switching }: {
  disabled: boolean;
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

  async function run(action: Step) {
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
          return;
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
      }
    } catch {
      setError(signal.aborted ? t("cancelled") : t(`${phase}Error`));
    } finally {
      active.current = null;
      setStep(undefined);
      if (action === "switch") switching(false);
    }
  }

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
                    onChange={() => { setIndex(i); setMs(undefined); setError(""); }} />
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
        {step !== "switch" && <button className="om-button om-button-secondary" type="button" onClick={() => active.current?.abort()}>{t("cancel")}</button>}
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
