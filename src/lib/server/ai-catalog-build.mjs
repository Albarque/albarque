// @ts-check
/**
 * Turns models.dev's api.json (MIT licence, (c) 2025 models.dev) into the AI
 * provider catalog. Used by scripts/update-ai-catalog.mjs, which rebuilds the
 * copy bundled with the app, and by ai-catalog-refresh.ts, which refreshes it
 * in a running app.
 *
 * Only providers Albarque can call are kept: those with an OpenAI-compatible
 * or Anthropic API at a fixed address. Providers that need their own SDK or
 * cloud credentials (Azure, Bedrock, Vertex and the like) are left out, as are
 * deprecated models and models that don't produce text. Each model keeps its
 * price per million tokens when models.dev lists one.
 */

/** Providers whose SDK hides an OpenAI-compatible address that models.dev leaves out. */
const KNOWN_ADDRESS = {
  openai: { baseUrl: "https://api.openai.com/v1", protocol: "openai-responses" },
  anthropic: { baseUrl: "https://api.anthropic.com/v1", protocol: "anthropic" },
  google: { baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", protocol: "openai" },
  groq: { baseUrl: "https://api.groq.com/openai/v1", protocol: "openai" },
  mistral: { baseUrl: "https://api.mistral.ai/v1", protocol: "openai" },
  xai: { baseUrl: "https://api.x.ai/v1", protocol: "openai" },
  togetherai: { baseUrl: "https://api.together.xyz/v1", protocol: "openai" },
  deepinfra: { baseUrl: "https://api.deepinfra.com/v1/openai", protocol: "openai" },
  cerebras: { baseUrl: "https://api.cerebras.ai/v1", protocol: "openai" },
  perplexity: { baseUrl: "https://api.perplexity.ai", protocol: "openai" },
};
/** SDK packages that speak the OpenAI chat API at the provider's address. */
const OPENAI_STYLE = new Set(["@ai-sdk/openai-compatible", "@openrouter/ai-sdk-provider"]);
/**
 * Providers that refuse an app like Albarque. OpenCode Go is a subscription for
 * coding agents and refuses any request without an OpenCode session header
 * (https://opencode.ai/docs/console/go/#where-can-i-use-it); OpenCode's
 * pay-as-you-go service ("opencode") takes other clients.
 */
const UNSUPPORTED = new Set(["opencode-go"]);
/** Models a provider serves only to its own client: OpenCode's free models need OpenCode itself. */
const OWN_CLIENT_ONLY = { opencode: /-free$/ };
/**
 * Whether Albarque offers this provider, or this model of it. Also applied to
 * a catalog cached by an earlier version, which may still list them.
 * @param {string} providerId @param {string} [modelId]
 */
export function offered(providerId, modelId) {
  if (UNSUPPORTED.has(providerId)) return false;
  const ownClientOnly = OWN_CLIENT_ONLY[/** @type {keyof typeof OWN_CLIENT_ONLY} */ (providerId)];
  return !(modelId && ownClientOnly?.test(modelId));
}
/** Servers on this computer that models.dev doesn't list. */
const EXTRA = [
  { id: "ollama", name: "Ollama", baseUrl: "http://localhost:11434/v1", protocol: "openai", doc: "https://ollama.com/library", models: [] },
];

/**
 * A fixed https address, or plain http to this computer. Some entries hold a
 * template such as `${ACCOUNT_ID}` for the user to fill in; those are dropped.
 * @param {string | undefined} url
 */
function usableAddress(url) {
  if (!url || /[${}\s]/.test(url)) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || (parsed.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname));
  } catch {
    return false;
  }
}

/** @param {string | undefined} npm @param {string | undefined} api */
function protocolOf(npm, api) {
  if (npm === "@ai-sdk/anthropic") return api ? "anthropic" : null;
  if (npm === "@ai-sdk/openai") return api ? "openai-responses" : null;
  if (npm && OPENAI_STYLE.has(npm)) return api ? "openai" : null;
  return null;
}

/**
 * The price in US dollars per million tokens, as models.dev lists it, so the
 * usage page can estimate what each task cost.
 * @param {Record<string, unknown> | undefined} cost
 */
export function priceOf(cost) {
  const usd = (/** @type {unknown} */ value) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined);
  const input = usd(cost?.input), output = usd(cost?.output);
  if (input === undefined || output === undefined) return {};
  const cacheRead = usd(cost?.cache_read), cacheWrite = usd(cost?.cache_write);
  return { cost: { input, output, ...(cacheRead !== undefined ? { cacheRead } : {}), ...(cacheWrite !== undefined ? { cacheWrite } : {}) } };
}

/** @param {Record<string, any>} source */
export function buildCatalog(source) {
  const providers = [];
  for (const provider of Object.values(source)) {
    if (!offered(provider.id)) continue;
    const known = KNOWN_ADDRESS[/** @type {keyof typeof KNOWN_ADDRESS} */ (provider.id)];
    const protocol = known?.protocol ?? protocolOf(provider.npm, provider.api);
    const baseUrl = known?.baseUrl ?? provider.api;
    if (!protocol || !usableAddress(baseUrl)) continue;
    const models = [];
    for (const model of Object.values(provider.models ?? {})) {
      if (model.status === "deprecated" || (model.type && model.type !== "chat")) continue;
      if (!model.modalities?.output?.includes("text")) continue;
      if (!offered(provider.id, model.id)) continue;
      const entry = {
        id: model.id,
        name: model.name,
        toolCall: Boolean(model.tool_call),
        ...(model.limit?.context ? { context: model.limit.context } : {}),
        ...priceOf(model.cost),
      };
      // Some gateways (OpenCode Go among them) serve a model in another provider's format.
      if (model.provider?.api && model.provider.api.replace(/\/$/, "") !== baseUrl.replace(/\/$/, "")) {
        const own = protocolOf(model.provider.npm ?? provider.npm, model.provider.api);
        if (!own || !usableAddress(model.provider.api)) continue;
        Object.assign(entry, { baseUrl: model.provider.api.replace(/\/$/, ""), protocol: own });
      } else if (model.provider?.npm && protocolOf(model.provider.npm, baseUrl) !== protocol) {
        const own = protocolOf(model.provider.npm, baseUrl);
        if (!own) continue;
        Object.assign(entry, { protocol: own });
      }
      models.push(entry);
    }
    models.sort((a, b) => a.name.localeCompare(b.name));
    providers.push({ id: provider.id, name: provider.name, baseUrl: baseUrl.replace(/\/$/, ""), protocol, ...(provider.doc ? { doc: provider.doc } : {}), models });
  }
  for (const extra of EXTRA) if (!providers.some((p) => p.id === extra.id)) providers.push(extra);
  providers.sort((a, b) => a.name.localeCompare(b.name));
  return {
    source: "https://models.dev",
    license: "MIT License, Copyright (c) 2025 models.dev",
    generatedAt: new Date().toISOString(),
    providers,
  };
}
