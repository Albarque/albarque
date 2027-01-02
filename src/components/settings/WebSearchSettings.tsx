"use client";
import type { FormEvent } from "react";
import { useTranslations } from "next-intl";
import { AutonomousDiscovery } from "../today/AutonomousDiscovery";
import { ChevronRight } from "lucide-react";
import { useWebSearch } from "./use-web-search";
/**
 * Which web search the manager uses (desktop app, Phase 4f-iii), and an
 * optional Brave Search or Tavily key for providers without search of their
 * own. Renders nothing outside the desktop app, where the route answers 404.
 */
export function WebSearchSettings() {
  const t = useTranslations("webSearchSettings");
  const { status, hidden, provider, apiKey, setApiKey, pending, busy, error, chooseProvider, allowChat, saveKey, removeKey, retry } = useWebSearch();

  function save(event: FormEvent) {
    event.preventDefault();
    void saveKey();
  }

  if (hidden || (!status && !error)) return null;
  const summary = !status ? null
    : status.mode === "key" ? t("usingKey", { provider: t(`providers.${status.keyProvider}`), hint: status.keyHint ?? "" })
      : status.mode === "none" ? t("unavailable")
        : t(`usingProvider.${status.mode}`);

  return (
    <section className="om-card" aria-labelledby="web-search-title" style={{ marginTop: "var(--space-4)" }}>
      <h3 id="web-search-title" className="om-card-title">{t("title")}</h3>
      {summary && <p className="om-hint" id="web-search-provider" role="status">{summary}</p>}
      {status && <>
        <label>
          <input type="checkbox" checked={!!status.allowChatSearch} disabled={busy || (status.mode === "none" && !status.allowChatSearch)}
            aria-describedby="chat-web-hint web-search-provider"
            onChange={event => void allowChat(event.target.checked)} />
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
              <select className="om-select" value={provider} disabled={busy} onChange={(event) => chooseProvider(event.target.value as "brave" | "tavily")}>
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
                <button type="button" className="om-button om-button-danger" disabled={busy} onClick={() => void removeKey()}>{t("remove")}</button>
              ) : null}
            </div>
          </form>
        </details>
      </>}
      {process.env.NEXT_PUBLIC_ALBARQUE_LOCAL === "1" && status && <AutonomousDiscovery settings key={status.mode + status.keyProvider} />}
      {error ? <p role="alert">{error}</p> : null}
      {!status && error && <button type="button" className="om-button om-button-secondary" onClick={retry}>{t("retry")}</button>}
    </section>
  );
}
