"use client";
import { useEffect, useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
type Status =
  | { configured: false }
  | {
    configured: true; noTrainingConfirmed?: boolean; provider: string; providerName: string | null; baseUrl: string; model: string; taskModels?: TaskModels; toolCall: boolean | null;
    keyHint: string | null; health: string; checkedAt: string | null; errorCode: string | null;
  };
type CatalogProvider = { id: string; name: string; baseUrl: string; local: boolean; modelCount: number; doc?: string };
export type CatalogModel = { id: string; name: string; toolCall: boolean; context?: number; cost?: { input: number; output: number } };
/** The tasks that may use their own model (TASK_MODEL_GROUPS in local-ai.ts), in the order shown. */
export const TASKS = ["manager", "email_assistance", "inbox", "work"] as const;
type Task = (typeof TASKS)[number];
type TaskModels = Partial<Record<Task, string>>;
/** What the provider's API terms say about training on what it is sent (trainingPolicy in ai-recommendations.ts). */
type Training = { policy: "none" | "paid" | "ask"; url?: string };
type ProviderModels = { provider: string; list: CatalogModel[]; recommended?: string; training?: Training };
const ENDPOINT = "/api/workspace/ai-provider";
/** Sent on the window after the provider is saved or removed. */
export const AI_PROVIDER_CHANGED = "albarque:ai-provider-changed";
/** The id that stands for an address you type in yourself. */
export const CUSTOM = "compatible";
const ERROR_CODES = new Set([
  "privacy_confirmation", "invalid_provider", "invalid_model", "invalid_address", "key_required",
  "authentication_failed", "insufficient_balance", "rate_limited", "unreachable", "invalid_output", "task_model_address",
  "request_refused", "no_answer", "thinking_limit", "unreadable_reply",
]);
/** Loads, tests, saves and removes the AI provider. Settings and first-run setup show the same state. */
export function useAiProvider() {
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
  // Kept apart from `error`, which goes away as soon as something else is tried.
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [saved, setSaved] = useState(false);

  function show(value: Status) {
    setStatus(value);
    setLoadFailed(false);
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
        // A provider can be chosen and saved without knowing what was saved before.
        if (catalogResponse.ok) {
          const catalog = (await catalogResponse.json()) as { providers?: CatalogProvider[]; generatedAt?: string };
          setProviders(catalog.providers ?? []);
          setCatalogDate(typeof catalog.generatedAt === "string" ? catalog.generatedAt : null);
        }
        if (!statusResponse.ok) throw new Error("load");
        show(await statusResponse.json());
      })
      .catch(() => { if (active) setLoadFailed(true); });
    return () => { active = false; };
  }, [attempt]);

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

  /** Tests the key and model with the provider, then keeps them. Resolves to whether they were saved. */
  async function save() {
    if (busy) return false;
    setBusy("save"); setError(""); setSaved(false);
    try {
      const response = await fetch(ENDPOINT, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider, model, apiKey, ...(noTrainingConfirmed ? {noTrainingConfirmed: true} : {}), baseUrl: provider === CUSTOM ? baseUrl : undefined, taskModels }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) { setError(messageFor(body?.error, body?.task, body?.detail)); return false; }
      show(body as Status);
      setSaved(true);
      window.dispatchEvent(new Event(AI_PROVIDER_CHANGED));
      return true;
    } catch {
      setError(t("saveError"));
      return false;
    } finally {
      setBusy("");
    }
  }

  /** Forgets the key. Resolves to whether it is gone. */
  async function remove() {
    if (!window.confirm(t("removeConfirm"))) return false;
    setBusy("remove"); setError(""); setSaved(false);
    try {
      const response = await fetch(ENDPOINT, { method: "DELETE" });
      if (!response.ok) throw new Error("remove");
      setStatus({ configured: false });
      startModel(); setApiKey(""); setBaseUrl(""); setTaskModels({});
      window.dispatchEvent(new Event(AI_PROVIDER_CHANGED));
      return true;
    } catch {
      setError(t("removeError"));
      return false;
    } finally {
      setBusy("");
    }
  }

  /** Empties the model. Loading the provider's models, again if need be, fills in the recommended one. */
  function startModel() { setModels(null); setModel(""); }
  /** A provider just chosen starts empty, and its recommended model fills in once its models load. */
  function choose(id: string) {
    setProvider(id); setApiKey(""); setNoTrainingConfirmed(false); startModel(); setTaskModels({}); setError("");
  }
  /** Shows a provider that local setup switched to. */
  function switched(value: Status) {
    show(value); setSaved(true); setError("");
    window.dispatchEvent(new Event(AI_PROVIDER_CHANGED));
  }
  const custom = provider === CUSTOM;
  const localServer = custom ? /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(baseUrl.trim()) : Boolean(chosen?.local);
  // A saved key can be kept for the same provider, and for an entered address only while it is unchanged.
  const keyKept = status?.configured && status.keyHint !== null && status.provider === provider
    && (!custom || status.baseUrl === baseUrl.trim().replace(/\/$/, ""));
  // An address the user typed may train on anything; a catalog provider's terms come with its models.
  const training: Training | undefined = custom ? { policy: "ask" } : models?.provider === provider ? models.training ?? { policy: "ask" } : undefined;
  return {
    status, hidden, providers, catalogDate, provider, choose, chosen, custom, localServer, keyKept,
    baseUrl, changeAddress(value: string) { setBaseUrl(value); setApiKey(""); setNoTrainingConfirmed(false); },
    apiKey, setApiKey, model, setModel, modelList, modelEntry, recommendedEntry, priceOf, optionLabel,
    training, noTrainingConfirmed, setNoTrainingConfirmed, taskModels, setTaskModels, ownTasks, advancedOpen, setAdvancedOpen,
    busy, setBusy, error, loadError: loadFailed ? t("loadError") : "", reload: () => setAttempt(value => value + 1), saved, save, remove, switched,
  };
}
