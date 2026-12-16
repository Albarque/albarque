"use client";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Check, ChevronRight, ShieldCheck } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { LocalModelSetup } from "./LocalModelSetup";
import { AiProviderPicker } from "./AiProviderPicker";
type Status =
  | { configured: false }
  | {
    configured: true; noTrainingConfirmed?: boolean; provider: string; providerName: string | null; baseUrl: string; model: string; taskModels?: TaskModels; toolCall: boolean | null;
    keyHint: string | null; health: string; checkedAt: string | null; errorCode: string | null;
  };
type CatalogProvider = { id: string; name: string; baseUrl: string; local: boolean; modelCount: number; doc?: string };
type CatalogModel = { id: string; name: string; toolCall: boolean; context?: number; cost?: { input: number; output: number } };
/** The tasks that may use their own model (TASK_MODEL_GROUPS in local-ai.ts), in the order shown. */
const TASKS = ["manager", "email_assistance", "inbox", "work"] as const;
type Task = (typeof TASKS)[number];
type TaskModels = Partial<Record<Task, string>>;
/** What the provider's API terms say about training on what it is sent (trainingPolicy in ai-recommendations.ts). */
type Training = { policy: "none" | "paid" | "ask"; url?: string };
type ProviderModels = { provider: string; list: CatalogModel[]; recommended?: string; training?: Training };
const ENDPOINT = "/api/workspace/ai-provider";
/** Sent on the window after the provider is saved or removed. */
export const AI_PROVIDER_CHANGED = "albarque:ai-provider-changed";
const CUSTOM = "compatible";
const ERROR_CODES = new Set([
  "privacy_confirmation", "invalid_provider", "invalid_model", "invalid_address", "key_required",
  "authentication_failed", "insufficient_balance", "rate_limited", "unreachable", "invalid_output", "task_model_address",
  "request_refused", "no_answer", "thinking_limit", "unreadable_reply",
]);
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
  const locale = useLocale();
  const [status, setStatus] = useState<Status | null>(null);
  const [providers, setProviders] = useState<CatalogProvider[]>([]);
  const [catalogDate, setCatalogDate] = useState<string | null>(null);
  const [models, setModels] = useState<ProviderModels | null>(null);
  const [hidden, setHidden] = useState(false);
  const [provider, setProvider] = useState("openai");
  const [baseUrl, setBaseUrl] = useState("");
  const [noTrainingConfirmed, setNoTrainingConfirmed] = useState(false);
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState("");
  const [taskModels, setTaskModels] = useState<TaskModels>({});
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [busy, setBusy] = useState<"" | "save" | "remove" | "switch">("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  function show(value: Status) {
    setStatus(value);
    setNoTrainingConfirmed(value.configured && value.noTrainingConfirmed === true);
    if (value.configured) {
      setProvider(value.provider);
      setBaseUrl(value.provider === CUSTOM ? value.baseUrl : "");
      setModel(value.model);
      setTaskModels(value.taskModels ?? {});
      if (Object.keys(value.taskModels ?? {}).length) setAdvancedOpen(true);
    }
    setApiKey("");
  }

  useEffect(() => {
    let active = true;
    Promise.all([fetch(ENDPOINT, { cache: "no-store" }), fetch(`${ENDPOINT}/catalog`)])
      .then(async ([statusResponse, catalogResponse]) => {
        if (!active) return;
        if (statusResponse.status === 404) { setHidden(true); return; }
        if (!statusResponse.ok) throw new Error("load");
        if (catalogResponse.ok) {
          const catalog = (await catalogResponse.json()) as { providers?: CatalogProvider[]; generatedAt?: string };
          setProviders(catalog.providers ?? []);
          setCatalogDate(typeof catalog.generatedAt === "string" ? catalog.generatedAt : null);
        }
        show(await statusResponse.json());
      })
      .catch(() => { if (active) setError(t("loadError")); });
    return () => { active = false; };
  }, [t]);

  // The chosen provider's models, for the model suggestions and the tool-call warning.
  useEffect(() => {
    if (provider === CUSTOM || models?.provider === provider || !providers.some((entry) => entry.id === provider)) return;
    let active = true;
    fetch(`${ENDPOINT}/catalog?provider=${encodeURIComponent(provider)}`)
      .then(async (response) => {
        if (!active || !response.ok) return;
        const body = (await response.json()) as { models?: CatalogModel[]; recommended?: string; training?: Training };
        setModels({ provider, list: body.models ?? [], recommended: body.recommended, training: body.training });
        // A provider just chosen starts on its recommended model; a saved or typed one stays.
        if (body.recommended) setModel((current) => current || body.recommended!);
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, [provider, providers, models?.provider]);

  const chosen = providers.find((entry) => entry.id === provider);
  const recommendedId = models?.provider === provider ? models.recommended : undefined;
  const modelList = useMemo(() => {
    if (models?.provider !== provider) return [];
    const total = (entry: CatalogModel) => entry.cost ? entry.cost.input + entry.cost.output : Number.POSITIVE_INFINITY;
    // The recommended model first, then cheapest first; models without a price last, in the catalog's order.
    return [...models.list].sort((a, b) => Number(b.id === models.recommended) - Number(a.id === models.recommended) || total(a) - total(b));
  }, [models, provider]);
  const modelEntry = modelList.find((entry) => entry.id === model.trim());
  const recommendedEntry = modelList.find((entry) => entry.id === recommendedId);
  const ownTasks = TASKS.filter((task) => taskModels[task]?.trim() && taskModels[task]!.trim() !== model.trim()).length;
  const usd = useMemo(() => new Intl.NumberFormat(locale, { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 3 }), [locale]);
  function priceOf(entry: CatalogModel) {
    if (!entry.cost) return null;
    if (entry.cost.input === 0 && entry.cost.output === 0) return t("modelFree");
    return t("modelPrice", { input: usd.format(entry.cost.input), output: usd.format(entry.cost.output) });
  }
  function optionLabel(entry: CatalogModel) {
    const name = entry.toolCall ? entry.name : t("modelNoTools", { name: entry.name });
    const price = priceOf(entry);
    if (!price) return name;
    return t(entry.id === recommendedId ? "modelOptionRecommended" : "modelOption", { name, price });
  }

  function messageFor(code: unknown, task?: unknown, detail?: unknown) {
    let message = typeof code === "string" && ERROR_CODES.has(code) ? t(`errors.${code}`) : t("saveError");
    // The provider's own words, already shortened and cleaned on the server.
    const said = detail && typeof detail === "object" ? detail as { message?: unknown; httpStatus?: unknown } : {};
    const status = typeof said.httpStatus === "number" ? said.httpStatus : undefined;
    if (typeof said.message === "string" && said.message) {
      message = t("providerSaid", { message, said: said.message, status: status ? String(status) : "none" });
    } else if (status) {
      message = t("providerStatus", { message, status: String(status) });
    }
    return typeof task === "string" && (TASKS as readonly string[]).includes(task) ? t("taskError", { task: t(`tasks.${task}`), message }) : message;
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy("save"); setError(""); setSaved(false);
    try {
      const response = await fetch(ENDPOINT, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider, model, apiKey, ...(noTrainingConfirmed ? {noTrainingConfirmed: true} : {}), baseUrl: provider === CUSTOM ? baseUrl : undefined, taskModels }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) { setError(messageFor(body?.error, body?.task, body?.detail)); return; }
      show(body as Status);
      setSaved(true);
      window.dispatchEvent(new Event(AI_PROVIDER_CHANGED));
    } catch {
      setError(t("saveError"));
    } finally {
      setBusy("");
    }
  }

  async function remove() {
    if (!window.confirm(t("removeConfirm"))) return;
    setBusy("remove"); setError(""); setSaved(false);
    try {
      const response = await fetch(ENDPOINT, { method: "DELETE" });
      if (!response.ok) throw new Error("remove");
      setStatus({ configured: false });
      setModel(""); setApiKey(""); setBaseUrl(""); setTaskModels({});
      window.dispatchEvent(new Event(AI_PROVIDER_CHANGED));
    } catch {
      setError(t("removeError"));
    } finally {
      setBusy("");
    }
  }

  if (hidden || (!status && !error)) return null;
  const custom = provider === CUSTOM;
  const localServer = custom ? /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(baseUrl.trim()) : Boolean(chosen?.local);
  // A saved key can be kept for the same provider, and for an entered address only while it is unchanged.
  const keyKept = status?.configured && status.keyHint !== null && status.provider === provider
    && (!custom || status.baseUrl === baseUrl.trim().replace(/\/$/, ""));
  const unhealthy = status?.configured && (status.health === "authentication_failed" || status.health === "insufficient_balance");
  const savedNoTools = status?.configured && status.toolCall === false;
  // An address the user typed may train on anything; a catalog provider's terms come with its models.
  const training: Training | undefined = custom ? { policy: "ask" } : models?.provider === provider ? models.training ?? { policy: "ask" } : undefined;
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
        onSwitch={value => {
          show(value); setSaved(true); setError("");
          window.dispatchEvent(new Event(AI_PROVIDER_CHANGED));
        }} />}
      <form onSubmit={(event) => void save(event)} aria-label={t("title")}>
        <AiProviderPicker providers={providers} value={provider} customId={CUSTOM} disabled={Boolean(busy)}
          onChange={(id) => { setProvider(id); setApiKey(""); setNoTrainingConfirmed(false); setModel(""); setTaskModels({}); }}>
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
              onChange={(event) => { setBaseUrl(event.target.value); setApiKey(""); setNoTrainingConfirmed(false); }} />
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
      {error ? <p role="alert">{error}</p> : null}
      <div className="om-ai-notes">
        <p>{t("lunaNote")}</p>
        <p>{t("memoryNote")}</p>
        {providers.length ? <p>{catalogDate && !Number.isNaN(Date.parse(catalogDate)) ? t("catalogCreditDated", { date: new Date(catalogDate) }) : t("catalogCredit")} {t("priceNote")}</p> : null}
      </div>
    </section>
  );
}
