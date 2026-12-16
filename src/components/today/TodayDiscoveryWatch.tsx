"use client";
import { startBackoffPolling } from "@/lib/visible-polling";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { discoveryLimits, type DiscoveryOption, type DiscoverySource, type DiscoveryTransport, type DiscoveryWatch } from "@/lib/discovery";
import { TodayDetailWindow } from "./TodayDetailWindow";
import type { DiscoveryFeedback } from "./discovery-feedback";
import "./today-discovery.css";

const recommendedSources: readonly DiscoverySource[] = ["calendar", "task", "plan"];
const allPresetSources: readonly DiscoverySource[] = [...recommendedSources, "email", "note", "memory", "file"];
const modes = ["off", "recommended", "all"] as const;

function availableSources(sources: readonly DiscoverySource[], options: DiscoveryOption[]) {
  return sources.filter(source => options.some(option => option.source === source));
}

function sameSources(left: DiscoverySource[], right: DiscoverySource[]) {
  return left.length === right.length && left.every(source => right.includes(source));
}
export function TodayDiscoverySettings({ api, name, feedback, aiReady, onClose }: {
  feedback: DiscoveryFeedback;
  api: DiscoveryTransport; name: string; aiReady: boolean; onClose: () => void;
}) {
  const t = useTranslations("todayDiscovery");
  const language = useLocale();
  const locale = language === "ja" || language === "zh-CN" ? language : "en";
  const modeOptionsId = useId();
  const [settings, setSettings] = useState<DiscoveryWatch>();
  const [options, setOptions] = useState<DiscoveryOption[]>([]);
  const [sources, setSources] = useState<DiscoverySource[]>([]);
  const [revisits, setRevisits] = useState(false);
  const [history, setHistory] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState(false);
  const [saved, setSaved] = useState(false);
  const pending = useRef<AbortController | undefined>(undefined);

  useEffect(() => {
    const controller = pending.current = new AbortController();
    void Promise.all([api.watch(controller.signal), api.options(controller.signal)])
      .then(([info, choices]) => {
        if (controller.signal.aborted) return;
        setSettings(info);
        setRevisits(!!info.revisits);
        setHistory(!!info.history);
        setSources(availableSources(info.sources, choices));
        setOptions(choices);
      }).catch(() => { if (!controller.signal.aborted) setError(true); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => pending.current?.abort();
  }, [api]);

  const eligible = sources.some(s => s === "note" || (s.startsWith("extension:") &&
    options.find(item => item.source === s)?.creations !== false)) &&
    sources.some(s => s === "calendar" || s === "task" || s === "plan");
  const allowLater = eligible && revisits;
  const recommended = availableSources(recommendedSources, options);
  const all = availableSources(allPresetSources, options);
  const mode = !sources.length ? "off" : history || revisits ? "custom"
    : sameSources(sources, recommended) ? "recommended" : sameSources(sources, all) ? "all" : "custom";
  const sourceLabel = (source: DiscoverySource) => {
    const title = options.find(option => option.source === source)?.name;
    return title ? title[locale] ?? title.en : source.includes(":") ? t("extension") : t(source);
  };
  const selectedNames = new Intl.ListFormat(locale).format(sources.map(sourceLabel));

  function chooseMode(next: typeof modes[number]) {
    setSaved(false);
    setSources(next === "off" ? [] : next === "recommended" ? recommended : all);
    setHistory(false);
    setRevisits(false);
  }

  async function save(next: DiscoverySource[]) {
    if (busy || !settings) return;
    const controller = pending.current = new AbortController();
    setBusy(true);
    setError(false);
    try {
      const updated = await api.configureWatch({ action: "configure_watch", generation: settings.generation, sources: next, locale,
        history: !!next.length && history, revisits: !!next.length && allowLater },
        controller.signal);
      if (controller.signal.aborted) return;
      setSettings(updated);
      setRevisits(!!updated.revisits);
      setHistory(!!updated.history);
      setSources(availableSources(updated.sources, options));
      setSaved(true);
    } catch {
      if (!controller.signal.aborted) setError(true);
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  const scheduled = (settings?.keys ?? []).flatMap(key => {
    const item = feedback.reminders.waiting(settings?.reminderKeys?.[key]);
    return item ? [item] : [];
  }).sort((a, b) => a.at - b.at);
  const enabled = !!settings?.sources.length;
  const hasUnavailableSources = settings?.sources.some(source => !options.some(option => option.source === source));
  const canEnable = settings && settings.state !== "unavailable" && aiReady;
  const changed = settings && (history !== !!settings.history || allowLater !== !!settings.revisits || !sameSources(sources, settings.sources));
  return <TodayDetailWindow title={t("watchTitle")} managerName={name} onClose={onClose} closeLabel={t("close")}>
    <div className="om-discovery" aria-busy={busy}>
      <div className="om-discovery-inner">
        {settings && <strong role="status">{t(`watchState.${settings.state}`)}</strong>}
        {error && <p role="alert">{t("watchError")}</p>}
        {saved && !error && <p role="status">{t(enabled ? "watchSaved" : "watchStopped")}</p>}
        {settings && <fieldset className="om-discovery-modes" aria-describedby={modeOptionsId} disabled={busy}>
          <legend className="om-discovery-mode-legend">{t("modeLabel")}</legend>
          {modes.map(value => <label key={value} className="om-discovery-mode">
            <input type="radio" name="discovery-mode" checked={value === mode}
              disabled={value !== "off" && (!canEnable || !(value === "recommended" ? recommended : all).length)}
              onChange={() => chooseMode(value)} />
            <span><strong>{t(`modes.${value}.title`)}</strong><span>{t(`modes.${value}.hint`)}</span></span>
          </label>)}
          {mode === "custom" && <p role="status">{t("modeCustom")}</p>}
          <p id={modeOptionsId} className="om-discovery-hint">{t("modeResetOptions")}</p>
        </fieldset>}
        {settings && <details className="om-discovery-customize">
          <summary>{t("modeCustomize")}</summary>
          <fieldset className="om-discovery-sources" disabled={busy || !canEnable}>
          <legend>{t("choose")}</legend>
          {Array.from(new Set(options.map(option => option.source)), source => <label key={source}>
            <input type="checkbox" checked={sources.includes(source)}
              disabled={!sources.includes(source) && sources.length >= discoveryLimits.sources}
              onChange={event => {
                setSaved(false);
                setSources(event.target.checked ? [...sources, source] : sources.filter(value => value !== source));
              }} />
            {sourceLabel(source)}
          </label>)}
          </fieldset>
          <section className="om-discovery-result">
          <label><input type="checkbox" role="switch" checked={allowLater} disabled={busy || !canEnable || !eligible}
            onChange={e => { setSaved(false); setRevisits(e.target.checked); }} />
            <strong>{t("revisitLabel")}</strong>
          </label>
          <p className="om-discovery-hint">{t("revisitHelp", { name })}</p>
          {settings.revisitPending && <p>{t("revisitPending")}</p>}
          <label><input type="checkbox" role="switch" checked={history} disabled={busy || !canEnable || !sources.length}
            onChange={e => { setSaved(false); setHistory(e.target.checked); }} />
            <strong>{t("historyLabel")}</strong>
          </label>
          <p className="om-discovery-hint">{t("historyHelp", { name })}</p>
          {settings.attempts24h !== undefined && <p className="om-discovery-hint">{t("attempts", { count: settings.attempts24h })}</p>}
          </section>
        {scheduled.length > 0 && <section className="om-discovery-result om-discovery-scheduled">
          <strong>{t("scheduled")}</strong>
          {scheduled.map(item => <div className="om-discovery-reset" key={item.token}>
            <span>{new Date(item.at).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" })}</span>
            <button type="button" className="om-button om-button-secondary"
              onClick={() => feedback.reminders.cancel(item.token)}>{t("showNow")}</button>
          </div>)}
          <p className="om-discovery-hint">{t("remindHelp")}</p>
        </section>}
        <section className="om-discovery-result om-discovery-feedback">
          <label><input type="checkbox" role="switch" checked={feedback.enabled}
            onChange={event => feedback.enable(event.target.checked)} />
            <strong>{t("adaptive")}</strong>
          </label>
          <p className="om-discovery-hint">{t("adaptiveHelp")}</p>
          {feedback.enabled && (feedback.stats.size ? <details>
            <summary>{t("choices")}</summary>
            <p className="om-discovery-hint">{t("weighting")}</p>
            {Array.from(feedback.stats, ([group, counts]) => <div key={group} className="om-discovery-reset">
              <p><strong>{t(group)}</strong> · {t(counts.score > 0 ? "earlier" : counts.score < 0 ? "later" : "neutral")}
                <br/><span className="om-discovery-hint">{t("counts", { saved: counts.saved, edited: counts.edited, dismissed: counts.dismissed })}
                  {(counts.handled > 0 || counts.irrelevant > 0) && <><br/>{t("reasonCounts", { handled: counts.handled, irrelevant: counts.irrelevant })}</>}</span></p>
              <button type="button" className="om-button om-button-secondary" aria-label={t("forgetType", { kind: t(group) })}
                onClick={() => feedback.forget(group)}>{t("forget")}</button>
            </div>)}
            <button type="button" className="om-button om-button-secondary" onClick={() => feedback.forget()}>{t("clearChoices")}</button>
          </details> : <p className="om-discovery-hint">{t("noChoices")}</p>)}
        </section>
          <p className="om-discovery-hint">{t("watchLimits")}</p>
        </details>}
        {!aiReady && <p>{t("noAi")}</p>}
        {sources.length > 0 && <p>{t("modeDisclosure", { name, sources: selectedNames })}</p>}
        {hasUnavailableSources && <p role="status">{t("watchUnavailableSources")}</p>}
        {enabled && changed && <p className="om-discovery-hint">{t("watchReset")}</p>}
        <div className="om-discovery-actions">
          <button type="button" className="om-button om-button-secondary" onClick={onClose}>{t("modeCancel")}</button>
          <button type="button" className="om-button om-button-primary"
            disabled={busy || (sources.length > 0 ? !canEnable || (!changed && settings?.state !== "paused") : !enabled)}
            onClick={() => void save(sources)}>{t(sources.length ? enabled ? "watchUpdate" : "watchStart" : "watchStop")}</button>
        </div>
      </div>
    </div>
  </TodayDetailWindow>;
}
export function TodayDiscoveryNotice({ api, name, feedback, onOpen, hidden }: {
  feedback: DiscoveryFeedback;
  api: DiscoveryTransport; name: string; onOpen: () => void; hidden: string[];
}) {
  const t = useTranslations("todayDiscovery");
  const [status, setStatus] = useState<{ info: DiscoveryWatch; checkedAt: number }>();
  const request = useRef<AbortController | undefined>(undefined);
  const refresh = useCallback(() => {
    request.current?.abort();
    if (document.hidden) return;
    const controller = request.current = new AbortController();
    const checkedAt = Date.now();
    void api.watch(controller.signal).then(info => {
      if (!controller.signal.aborted) setStatus(Array.isArray(info.keys) ? { info, checkedAt } : undefined);
    }).catch(() => { if (!controller.signal.aborted) setStatus(undefined); });
  }, [api]);
  useEffect(() => {
    refresh();
    const stop = startBackoffPolling(180000, refresh);
    const visibilityChanged = () => {
      if (document.hidden) setStatus(undefined);
      refresh();
    };
    document.addEventListener("visibilitychange", visibilityChanged);
    return () => {
      stop();
      request.current?.abort();
      document.removeEventListener("visibilitychange", visibilityChanged);
    };
  }, [refresh]);

  // A deadline requests a fresh, authorized status. The old response must
  // never reveal a postponed item merely because local time has advanced.
  const keys = status?.info.keys.filter(key => !hidden.includes(key)) ?? [];
  const waiting = (key: string) => feedback.reminders.waiting(status?.info.reminderKeys?.[key], status?.checkedAt);
  const next = Math.min(...keys.map(key => waiting(key)?.at ?? Infinity));
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const timer = window.setTimeout(refresh, Math.max(0, next - Date.now()));
    return () => window.clearTimeout(timer);
  }, [next, refresh]);
  const available = keys.filter(key => !waiting(key));
  if (!available.length) return null;
  const count = available.filter(key => feedback.reminders.get(status?.info.reminderKeys?.[key]) ||
    !feedback.repeated(status?.info.repeatKeys?.[key])).length;
  if (!count) return <button type="button" className="om-button om-button-quiet om-discovery-repeats" onClick={onOpen}>
    {t("reviewRepeats", { count: available.length })}
  </button>;
  return <button type="button" className="om-discovery-notice" onClick={onOpen}>
    <span>{t("watchNotice", { name, count })}</span>
    <strong>{t("watchReview")} <span aria-hidden>→</span></strong>
  </button>;
}
