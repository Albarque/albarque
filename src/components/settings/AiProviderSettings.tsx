"use client";
import { Check, ChevronRight, ShieldCheck } from "lucide-react";
import { useTranslations } from "next-intl";
import { LocalModelSetup } from "./LocalModelSetup";
import { AiProviderPicker } from "./AiProviderPicker";
import { CUSTOM, TASKS, useAiProvider } from "./use-ai-provider";
export { AI_PROVIDER_CHANGED } from "./use-ai-provider";
/**
 * Your own AI provider (desktop app, Phase 4f-ii). Providers and models come
 * from the models.dev catalog, refreshed daily; "Other address" takes any
 * OpenAI-compatible server. One model serves every AI feature unless a task
 * has its own under Advanced (TASK_MODEL_GROUPS in local-ai.ts). Choosing a
 * provider fills in its recommended model (ai-recommendations.ts), and the
 * model list shows prices, cheapest first. Hosted providers whose API terms
 * say they don't train on what they are sent get a note; any other hosted
 * provider or address needs a "not used for training" confirmation, which
 * the server checks too (local-ai.ts). Renders nothing outside the desktop
 * app, where the routes answer 404.
 */
export function AiProviderSettings() {
  const t = useTranslations("aiProviderSettings");
  const {
    status, hidden, providers, catalogDate, provider, choose, chosen, custom, localServer, keyKept, baseUrl, changeAddress,
    apiKey, setApiKey, model, setModel, modelList, modelEntry, recommendedEntry, priceOf, optionLabel,
    training, noTrainingConfirmed, setNoTrainingConfirmed, taskModels, setTaskModels, ownTasks, advancedOpen, setAdvancedOpen,
    busy, setBusy, error, loadError, saved, save, remove, switched,
  } = useAiProvider();
  const problem = error || loadError;
  if (hidden || (!status && !problem)) return null;
  const unhealthy = status?.configured && (status.health === "authentication_failed" || status.health === "insufficient_balance");
  const savedNoTools = status?.configured && status.toolCall === false;
  const termsLink = training?.url ? <> <a href={training.url} target="_blank" rel="noreferrer">{t("trainingTerms")}</a></> : null;

  return (
    <section className="om-card" aria-labelledby="ai-provider-title" style={{ marginTop: "var(--space-4)" }}>
      <h3 id="ai-provider-title" className="om-card-title">{t("title")}</h3>
      <p className="om-hint">{t("description")}</p>
      {status?.configured ? (
        <p className="om-hint" role="status">
          {t("current", { provider: status.providerName ?? t("customProvider"), model: status.model })}
          {status.keyHint ? ` ${t("keyHint", { hint: status.keyHint })}` : ""}
          {Object.keys(status.taskModels ?? {}).length ? ` ${t("taskModelsCurrent", {
            list: TASKS.filter((task) => status.taskModels?.[task]).map((task) => `${t(`tasks.${task}`)} ${status.taskModels![task]}`).join(", "),
          })}` : ""}
        </p>
      ) : status ? <p className="om-hint" role="status">{t("notConfigured")}</p> : null}
      {unhealthy ? <p className="om-hint" role="alert">{t(`errors.${status.health}`)}</p> : null}
      {savedNoTools ? <p className="om-hint" role="note">{t("noToolCalls")}</p> : null}
      {status && <LocalModelSetup disabled={Boolean(busy)} switching={value => setBusy(value ? "switch" : "")}
        onSwitch={switched} />}
      <form onSubmit={(event) => { event.preventDefault(); void save(); }} aria-label={t("title")}>
        <AiProviderPicker providers={providers} value={provider} customId={CUSTOM} disabled={Boolean(busy)} onChange={choose}>
          {chosen ? (
            <span className="om-hint">
              {t("providerAddress", { address: chosen.baseUrl })}
              {chosen.doc ? <> · <a href={chosen.doc} target="_blank" rel="noreferrer">{t("providerDoc")}</a></> : null}
            </span>
          ) : null}
        </AiProviderPicker>
        {custom ? (
          <label className="om-field">
            <span className="om-label">{t("address")}</span>
            <input className="om-input" type="url" required value={baseUrl} disabled={Boolean(busy)} placeholder="https://api.example.com/v1"
              onChange={(event) => changeAddress(event.target.value)} />
            <span className="om-hint">{t("addressHint")}</span>
          </label>
        ) : null}
        <label className="om-field">
          <span className="om-label">{t("apiKey")}</span>
          <input className="om-input" type="password" autoComplete="off" value={apiKey} disabled={Boolean(busy)}
            required={!keyKept && !localServer}
            placeholder={keyKept ? t("keyKeptPlaceholder") : localServer ? t("keyOptionalPlaceholder") : ""}
            onChange={(event) => setApiKey(event.target.value)} />
        </label>
        <label className="om-field">
          <span className="om-label">{t("model")}</span>
          <input className="om-input" required value={model} disabled={Boolean(busy)} list={modelList.length ? "ai-provider-models" : undefined}
            placeholder={modelList.length ? t("modelPlaceholder") : ""}
            onChange={(event) => setModel(event.target.value)} />
          <span className="om-hint">{t("modelHint")}</span>
          {modelEntry && modelEntry !== recommendedEntry && priceOf(modelEntry) ? (
            <span className="om-ai-price">{priceOf(modelEntry)}</span>
          ) : null}
        </label>
        {modelList.length ? (
          <datalist id="ai-provider-models">
            {modelList.map((entry) => <option key={entry.id} value={entry.id}>{optionLabel(entry)}</option>)}
          </datalist>
        ) : null}
        {!localServer && training ? (
          training.policy === "none" ? (
            <p className="om-ai-training" role="note">
              <ShieldCheck size={16} aria-hidden="true" className="om-ai-training-icon" />
              <span>{t("trainingNone", { provider: chosen?.name ?? provider })}{termsLink}</span>
            </p>
          ) : (
            <label className="om-ai-training om-ai-training-confirm">
              <input type="checkbox" required checked={noTrainingConfirmed} disabled={Boolean(busy)} onChange={(event) => setNoTrainingConfirmed(event.target.checked)} />
              <span>{training.policy === "paid" ? t("trainingPaidConsent", { provider: chosen?.name ?? provider }) : t("noTrainingConsent")}{termsLink}</span>
            </label>
          )
        ) : null}
        {status?.configured && status.noTrainingConfirmed === false ? <p role="status">{t("hostedAiPaused")}</p> : null}
        {modelEntry && !modelEntry.toolCall ? <p className="om-hint" role="note">{t("noToolCalls")}</p> : null}
        {recommendedEntry ? (
          <div className="om-ai-recommended">
            <div className="om-ai-recommended-body">
              <div className="om-ai-recommended-head">
                <span className="om-badge om-badge-green">{t("recommendedLabel")}</span>
                <strong>{recommendedEntry.name}</strong>
                {priceOf(recommendedEntry) ? <span className="om-ai-price">{priceOf(recommendedEntry)}</span> : null}
              </div>
              <p className="om-hint">{t("recommendedWhy")}</p>
            </div>
            {model.trim() === recommendedEntry.id ? (
              <span className="om-ai-recommended-state"><Check size={14} aria-hidden="true" />{t(status?.configured && status.provider === provider && status.model === recommendedEntry.id ? "recommendedInUse" : "recommendedSelected")}</span>
            ) : (
              <button type="button" className="om-button om-button-secondary" disabled={Boolean(busy)} onClick={() => setModel(recommendedEntry.id)}>
                {t("useRecommended")}
              </button>
            )}
          </div>
        ) : null}
        <details className="om-ai-advanced" open={advancedOpen} onToggle={(event) => setAdvancedOpen((event.currentTarget as HTMLDetailsElement).open)}>
          <summary>
            <ChevronRight size={16} aria-hidden="true" className="om-ai-advanced-chevron" />
            <span className="om-ai-advanced-title">{t("advancedTitle")}</span>
            <span className="om-ai-advanced-summary">{ownTasks ? t("advancedSome", { count: ownTasks }) : t("advancedNone")}</span>
          </summary>
          <div className="om-ai-advanced-body">
            <p className="om-hint">{t("advancedHint")}</p>
            {TASKS.map((task) => {
              const entry = modelList.find((candidate) => candidate.id === taskModels[task]?.trim());
              const price = entry ? priceOf(entry) : null;
              return (
                <label key={task} className="om-ai-task">
                  <span className="om-label">{t(`tasks.${task}`)}</span>
                  <span className="om-ai-task-control">
                    <input className="om-input" value={taskModels[task] ?? ""} disabled={Boolean(busy)} list={modelList.length ? "ai-provider-models" : undefined}
                      placeholder={t("taskPlaceholder", { model: model.trim() || "…" })}
                      onChange={(event) => setTaskModels((current) => ({ ...current, [task]: event.target.value }))} />
                    {price ? <span className="om-ai-price">{price}</span> : null}
                  </span>
                </label>
              );
            })}
          </div>
        </details>
        <div className="om-ai-actions">
          <button type="submit" className="om-button om-button-primary" disabled={Boolean(busy)}>
            {busy === "save" ? t("testing") : t("save")}
          </button>
          {status?.configured ? (
            <button type="button" className="om-button om-button-danger" disabled={Boolean(busy)} onClick={() => void remove()}>
              {t("remove")}
            </button>
          ) : null}
        </div>
      </form>
      {saved ? <p className="om-hint" role="status">{t(status?.configured && Object.keys(status.taskModels ?? {}).length ? "savedTasks" : "saved")}</p> : null}
      {problem ? <p role="alert">{problem}</p> : null}
      <div className="om-ai-notes">
        <p>{t("lunaNote")}</p>
        <p>{t("memoryNote")}</p>
        {providers.length ? <p>{catalogDate && !Number.isNaN(Date.parse(catalogDate)) ? t("catalogCreditDated", { date: new Date(catalogDate) }) : t("catalogCredit")} {t("priceNote")}</p> : null}
      </div>
    </section>
  );
}
