"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useEffect, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { AutonomousDiscovery } from "../today/AutonomousDiscovery";
import { ChevronRight } from "lucide-react";
import { AI_PROVIDER_CHANGED } from "./AiProviderSettings";
type Status = { allowChatSearch?: boolean; mode: "key" | "openai" | "anthropic" | "none"; keyProvider: "brave" | "tavily" | null; keyHint: string | null };
const ENDPOINT = "/api/workspace/web-search";
const ERROR_CODES = new Set(["invalid_key", "authentication_failed", "rate_limited", "unreachable", "search_unavailable"]);
function isStatus(value: Partial<Status> | null): value is Status {
  return !!value && (value.allowChatSearch === undefined || typeof value.allowChatSearch === "boolean") &&
    (value.mode === "none" || value.mode === "openai" || value.mode === "anthropic" ||
      (value.mode === "key" && (value.keyProvider === "brave" || value.keyProvider === "tavily")));
}
/**
 * Which web search the manager uses (desktop app, Phase 4f-iii), and an
 * optional Brave Search or Tavily key for providers without search of their
 * own. Renders nothing outside the desktop app, where the route answers 404.
 */
export function WebSearchSettings({ onboarding = false }: { onboarding?: boolean }) {
  const t = useTranslations("webSearchSettings");
  const [refreshKey, setRefreshKey] = useState(0);
  const [status, setStatus] = useState<Status | null>(null);

  // The search in use follows the AI provider, which the card above changes.
  useEffect(() => {
    const refresh = () => setRefreshKey((value) => value + 1);
    window.addEventListener(AI_PROVIDER_CHANGED, refresh);
    return () => window.removeEventListener(AI_PROVIDER_CHANGED, refresh);
  }, []);
  const [hidden, setHidden] = useState(false);
  const [provider, setProvider] = useState<"brave" | "tavily">("brave");
  const [apiKey, setApiKey] = useState("");
  const [pending, setPending] = useState<string>();
  const busy = !!pending;
  const [error, setError] = useState("");

  if (useInputsChanged(t, refreshKey)) {
    setStatus(null);
    setError("");
  }
  useEffect(() => {
    let active = true;
    fetch(ENDPOINT, { cache: "no-store" })
      .then(async (response) => {
        if (!active) return;
        if (response.status === 404) { setHidden(true); return; }
        if (!response.ok) throw new Error("load");
        const body = await response.json();
        if (!isStatus(body)) throw new Error("load");
        if (!active) return;
        setStatus(body);
        if (body.mode === "key" && body.keyProvider) {
          setProvider(body.keyProvider);
          setApiKey("");
        }
      })
      .catch(() => { if (active) setError(t("loadError")); });
    return () => { active = false; };
  }, [t, refreshKey]);

  async function send(init: RequestInit) {
    setPending(init.method); setError("");
    try {
      const response = await fetch(ENDPOINT, init);
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (init.method === "PATCH" && body?.error === "search_unavailable") {
          setRefreshKey(value => value + 1);
          return;
        }
        setError(typeof body?.error === "string" && ERROR_CODES.has(body.error) ? t(`errors.${body.error}`) : t("saveError"));
        return;
      }
      if (!isStatus(body)) throw new Error("save");
      setStatus(body);
      if (init.method !== "PATCH") setApiKey("");
    } catch {
      setError(t("saveError"));
    } finally {
      setPending(undefined);
    }
  }

  function save(event: FormEvent) {
    event.preventDefault();
    void send({ method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider, apiKey }) });
  }

  if (hidden || (!status && !error)) return null;
  const summary = !status ? null
    : status.mode === "key" ? t("usingKey", { provider: t(`providers.${status.keyProvider}`), hint: status.keyHint ?? "" })
      : status.mode === "none" ? t("unavailable")
        : t(`usingProvider.${status.mode}`);

  return (
    <section className="om-card" aria-labelledby="web-search-title" style={{ marginTop: "var(--space-4)" }}>
      <h3 id="web-search-title" className="om-card-title">{t("title")}</h3>
      {onboarding && <p className="om-hint">{t("optionalSetup")}</p>}
      {summary && <p className="om-hint" id="web-search-provider" role="status">{summary}</p>}
      {status && <>
        <label>
          <input type="checkbox" checked={!!status.allowChatSearch} disabled={busy || (status.mode === "none" && !status.allowChatSearch)}
            aria-describedby="chat-web-hint web-search-provider"
            onChange={event => void send({ method: "PATCH", headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ allowChatSearch: event.target.checked }) })} />
          {" "}{t("allowChatSearch")}
        </label>
        {status.mode === "none" && status.allowChatSearch && <p className="om-hint">{t("paused")}</p>}
        <p className="om-hint" id="chat-web-hint">{t("chatSearchHint")}</p>
        <p className="om-hint">{t("privacyNote")}</p>
        <details className="om-ai-advanced">
          <summary>
            <ChevronRight size={16} aria-hidden="true" className="om-ai-advanced-chevron" />
            <span className="om-ai-advanced-title">{t("keyTitle")}</span>
          </summary>
          <form className="om-ai-advanced-body" onSubmit={save} aria-label={t("keyTitle")}>
            <label className="om-field">
              <span className="om-label">{t("keyProvider")}</span>
              <select className="om-select" value={provider} disabled={busy} onChange={(event) => {
                setProvider(event.target.value as "brave" | "tavily");
                setApiKey("");
              }}>
                <option value="brave">{t("providers.brave")}</option>
                <option value="tavily">{t("providers.tavily")}</option>
              </select>
            </label>
            <label className="om-field">
              <span className="om-label">{t("apiKey")}</span>
              <input className="om-input" type="password" autoComplete="off" required value={apiKey} disabled={busy} onChange={(event) => setApiKey(event.target.value)} />
              <span className="om-hint">{t("keyHint")}</span>
            </label>
            <div style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap" }}>
              <button type="submit" className="om-button om-button-secondary" disabled={busy}>{pending === "PUT" ? t("testing") : t("save")}</button>
              {status.mode === "key" ? (
                <button type="button" className="om-button om-button-danger" disabled={busy} onClick={() => void send({ method: "DELETE" })}>{t("remove")}</button>
              ) : null}
            </div>
          </form>
        </details>
      </>}
      {!onboarding && process.env.NEXT_PUBLIC_ALBARQUE_LOCAL === "1" && status && <AutonomousDiscovery settings key={status.mode + status.keyProvider} />}
      {error ? <p role="alert">{error}</p> : null}
      {!status && error && <button type="button" className="om-button om-button-secondary" onClick={() => setRefreshKey(value => value + 1)}>{t("retry")}</button>}
    </section>
  );
}
