"use client";
import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { DiscoveryOption, DiscoverySource } from "@/lib/discovery";
const endpoint = "/api/workspace/autonomous-discovery";
const changed = "albarque:discovery-access";
type Scope = { source: DiscoverySource; publicSearch: boolean };
type Status = {
  revision: string | null; options: DiscoveryOption[]; scope: Scope[]; active: boolean;
  cards: Array<{ id: string; title: string; excerpt: string; reason: string; url: string }>;
};
export function AutonomousDiscovery({ settings = false }: { settings?: boolean }) {
  const [data, setData] = useState<Status | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const update = () => setRefresh(n => n + 1);
    const reset = () => { setData(null); update(); };
    const load = async () => {
      try {
        const response = await fetch(endpoint, { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw Error();
        const status: Status | null = await response.json();
        if (controller.signal.aborted) return;
        if (!status || !Array.isArray(status.scope) || !Array.isArray(status.cards)) return;
        setData(status);
        if (!settings) timer = setTimeout(update, 60000);
      } catch {
        if (!controller.signal.aborted) {
          setData(null);
          if (!settings) timer = setTimeout(update, 60000);
        }
      }
    };
    void load();
    window.addEventListener(changed, reset);
    if (!settings) window.addEventListener("focus", reset);
    return () => {
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener(changed, reset);
      window.removeEventListener("focus", reset);
    };
  }, [refresh, settings]);
  if (!data || (!settings && !data.cards.length)) return null;
  async function save(patch: { scope: Scope[] } | { dismiss: string }) {
    setError(false);
    try {
      const response = await fetch(endpoint, { method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision: data?.revision, ...patch }) });
      if (!response.ok) throw Error();
    } catch { setError(true); }
    window.dispatchEvent(new Event(changed));
  }
  return <Panel key={data.revision} data={data} settings={settings} save={save} error={error} />;
}
function Panel({ data, settings, save, error }: {
  data: Status; settings: boolean; error: boolean;
  save: (patch: { scope: Scope[] } | { dismiss: string }) => Promise<void>;
}) {
  const t = useTranslations("autonomousDiscovery");
  const locale = useLocale() as "en" | "ja" | "zh-CN";
  const [scope, setScope] = useState(data.scope);
  const [busy, setBusy] = useState(false);
  const action = (patch: Parameters<typeof save>[0]) => {
    setBusy(true);
    void save(patch).finally(() => setBusy(false));
  };
  if (!settings) return <section className="om-card" aria-label={t("title")}>
    <h3 className="om-card-title">{t("title")}</h3>
    {data.cards.map(card => <article key={card.id}>
      <a href={card.url} target="_blank" rel="noopener noreferrer">{card.title}</a>
      <p>{card.reason}</p>
      <blockquote>{card.excerpt}</blockquote>
      <button type="button" className="om-button om-button-quiet" disabled={busy}
        onClick={() => action({ dismiss: card.id })}>{t("dismiss")}</button>
    </article>)}
    {error && <p role="alert">{t("error")}</p>}
  </section>;
  return <details style={{ marginTop: "var(--space-3)" }} open={error || undefined}>
    <summary>{t("title")} · {t(!data.scope.length ? "off" : data.active ? "on" : "paused")}</summary>
    <p className="om-hint">{t("explain")}</p>
    <fieldset disabled={busy} style={{ border: 0, padding: 0 }}>
      <legend>{t("sources")}</legend>
      {data.options.map(({ source, name }) => {
        const label = name?.[locale] ?? name?.en ?? t(`labels.${source}`);
        const selected = scope.find(s => s.source === source);
        const other = scope.filter(s => s.source !== source);
        return <div key={source} style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "var(--space-2)" }}>
          <label><input type="checkbox" checked={!!selected} disabled={!selected && scope.length >= 8}
            onChange={event => setScope(event.target.checked ? [...other, { source, publicSearch: false }] : other)} /> {label}</label>
          {selected && <label><input type="checkbox" checked={selected.publicSearch}
            aria-label={t("termsFor", { label })} onChange={event => setScope(scope.map(s => s.source === source
              ? { source, publicSearch: event.target.checked } : s))} /> {t("terms")}</label>}
        </div>;
      })}
      <p className="om-hint">{t("hint")}</p>
      <button type="button" className="om-button om-button-secondary" disabled={!scope.some(s => s.publicSearch)}
        onClick={() => action({ scope })}>{t("enable")}</button>
      {!!data.scope.length && <button type="button" className="om-button om-button-quiet"
        onClick={() => action({ scope: [] })}>{t("disable")}</button>}
    </fieldset>
    {error && <p role="alert">{t("error")}</p>}
  </details>;
}
