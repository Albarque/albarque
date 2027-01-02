"use client";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { AI_PROVIDER_CHANGED } from "./use-ai-provider";
type Status = { allowChatSearch?: boolean; mode: "key" | "openai" | "anthropic" | "none"; keyProvider: "brave" | "tavily" | null; keyHint: string | null };
const ENDPOINT = "/api/workspace/web-search";
const ERROR_CODES = new Set(["invalid_key", "authentication_failed", "rate_limited", "unreachable", "search_unavailable"]);
function isStatus(value: Partial<Status> | null): value is Status {
  return !!value && (value.allowChatSearch === undefined || typeof value.allowChatSearch === "boolean") &&
    (value.mode === "none" || value.mode === "openai" || value.mode === "anthropic" ||
      (value.mode === "key" && (value.keyProvider === "brave" || value.keyProvider === "tavily")));
}
/** The web search in use and whether Alba may use it in chat. Settings and first-run setup share it. */
export function useWebSearch() {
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

  return {
    status, hidden, provider, apiKey, setApiKey, pending, busy, error,
    chooseProvider(value: "brave" | "tavily") { setProvider(value); setApiKey(""); },
    allowChat: (allowed: boolean) => send({ method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ allowChatSearch: allowed }) }),
    saveKey: () => send({ method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider, apiKey }) }),
    removeKey: () => send({ method: "DELETE" }),
    retry: () => setRefreshKey(value => value + 1),
  };
}
