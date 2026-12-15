import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { buildCatalog } from "./ai-catalog-build.mjs";
import { BUNDLED_AI_CATALOG, setAiCatalog, type AiCatalog, type CatalogModel, type CatalogProvider } from "./ai-catalog";
/**
 * Keeps the AI provider catalog current in the desktop app. Once a day the
 * app fetches models.dev's public list (no key, nothing about the user is
 * sent), keeps a copy in the data folder, and merges it over the snapshot the
 * app shipped with. New models then appear in Settings with their prices
 * without a new release. Offline, or when models.dev fails, the last good
 * copy, or the bundled snapshot, stays in use.
 *
 * The list comes from outside, so the merge never changes where an existing
 * provider's requests go: a provider in the bundled snapshot keeps its address
 * and format, its known models keep theirs, and a new model may only point at
 * a host that provider already uses. Otherwise a bad list could send an API
 * key somewhere else. New providers are taken as listed, since a user has to
 * choose one and enter a key for it.
 */

export const MODELS_DEV_URL = "https://models.dev/api.json";
export const REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1000;
/** After a failed fetch, wait this long before trying again. */
export const RETRY_AFTER_MS = 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 30_000;
const MAX_BYTES = 32 * 1024 * 1024;
/** A list much shorter than this is broken, not a real catalog. */
const MIN_PROVIDERS = 20;
const CACHE_FILE = "ai-catalog.json";
type CachedCatalog = { fetchedAt: string; catalog: AiCatalog };
function hostOf(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}
function safeDoc(doc: unknown) {
  return typeof doc === "string" && doc.startsWith("https://") ? doc : undefined;
}
function cleanProvider(provider: CatalogProvider): CatalogProvider {
  const { doc, ...rest } = provider;
  const safe = safeDoc(doc);
  return { ...rest, ...(safe ? { doc: safe } : {}) };
}
/** The fresh list over the bundled one, keeping every bundled address. See the file comment. */
export function mergeCatalog(bundled: AiCatalog, fresh: AiCatalog): AiCatalog {
  const known = new Map(bundled.providers.map((provider) => [provider.id, provider]));
  const providers = new Map<string, CatalogProvider>();
  for (const next of fresh.providers) {
    const base = known.get(next.id);
    if (!base) {
      providers.set(next.id, cleanProvider(next));
      continue;
    }
    const baseModels = new Map(base.models.map((model) => [model.id, model]));
    const hosts = new Set([base.baseUrl, ...base.models.flatMap((model) => (model.baseUrl ? [model.baseUrl] : []))].map(hostOf));
    const models: CatalogModel[] = [];
    for (const model of next.models) {
      const { baseUrl, protocol, ...facts } = model;
      const existing = baseModels.get(model.id);
      if (existing) {
        models.push({ ...facts, ...(existing.baseUrl ? { baseUrl: existing.baseUrl } : {}), ...(existing.protocol ? { protocol: existing.protocol } : {}) });
      } else if (!baseUrl || hosts.has(hostOf(baseUrl))) {
        models.push({ ...facts, ...(baseUrl ? { baseUrl } : {}), ...(protocol ? { protocol } : {}) });
      }
    }
    const doc = safeDoc(next.doc) ?? base.doc;
    providers.set(next.id, { id: base.id, name: next.name || base.name, baseUrl: base.baseUrl, protocol: base.protocol, ...(doc ? { doc } : {}), models });
  }
  // A provider models.dev stopped listing stays as the app shipped it.
  for (const base of bundled.providers) if (!providers.has(base.id)) providers.set(base.id, base);
  return {
    source: fresh.source || bundled.source,
    generatedAt: fresh.generatedAt,
    providers: [...providers.values()].sort((a, b) => a.name.localeCompare(b.name)),
  };
}
function isCatalog(value: unknown): value is AiCatalog {
  const catalog = value as AiCatalog | null;
  return Boolean(catalog && typeof catalog.generatedAt === "string" && Array.isArray(catalog.providers) && catalog.providers.length >= MIN_PROVIDERS);
}
function cachePath(dataDir: string) {
  return path.join(dataDir, CACHE_FILE);
}
/** The last good list saved in the data folder, or null. */
export function readCachedCatalog(dataDir: string): CachedCatalog | null {
  try {
    const parsed = JSON.parse(readFileSync(cachePath(dataDir), "utf8")) as CachedCatalog;
    return typeof parsed.fetchedAt === "string" && isCatalog(parsed.catalog) ? parsed : null;
  } catch {
    return null;
  }
}
function writeCachedCatalog(dataDir: string, cached: CachedCatalog) {
  mkdirSync(dataDir, { recursive: true });
  const file = cachePath(dataDir);
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify(cached));
  renameSync(temporary, file);
}
/** Fetches models.dev and builds a catalog from it. Throws on any failure. */
export async function fetchModelsDevCatalog(fetchImpl: typeof fetch = fetch): Promise<AiCatalog> {
  const response = await fetchImpl(MODELS_DEV_URL, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`models.dev answered ${response.status}`);
  if (Number(response.headers.get("content-length") ?? 0) > MAX_BYTES) throw new Error("models.dev list is too large");
  const text = await response.text();
  if (text.length > MAX_BYTES) throw new Error("models.dev list is too large");
  const built = buildCatalog(JSON.parse(text) as Record<string, unknown>) as AiCatalog;
  if (!isCatalog(built)) throw new Error("models.dev list is incomplete");
  return built;
}
type RefreshState = { loaded: boolean; fetchedAt: number; lastAttempt: number; inflight: Promise<boolean> | null };
const state: RefreshState = { loaded: false, fetchedAt: 0, lastAttempt: 0, inflight: null };
/** For tests: forget what this process has loaded and fetched. */
export function resetAiCatalogRefresh() {
  Object.assign(state, { loaded: false, fetchedAt: 0, lastAttempt: 0, inflight: null });
  setAiCatalog(BUNDLED_AI_CATALOG);
}
type Options = { dataDir?: string; fetchImpl?: typeof fetch; now?: () => number; enabled?: boolean };
function enabled(options: Options) {
  return options.enabled ?? (process.env.ALBARQUE_DESKTOP === "1" && process.env.ALBARQUE_AI_CATALOG_REFRESH !== "0");
}
/**
 * Makes sure the catalog in use is no more than a day old. The first call
 * loads the saved copy; when that is missing or stale it starts one fetch in
 * the background and returns. The promise, for callers that want to wait,
 * resolves true when a fresh list was applied.
 */
export function ensureAiCatalog(options: Options = {}): Promise<boolean> {
  if (!enabled(options)) return Promise.resolve(false);
  const dataDir = options.dataDir ?? process.env.ALBARQUE_DATA_DIR;
  if (!dataDir) return Promise.resolve(false);
  const now = (options.now ?? Date.now)();
  if (!state.loaded) {
    state.loaded = true;
    const cached = readCachedCatalog(dataDir);
    if (cached) {
      setAiCatalog(mergeCatalog(BUNDLED_AI_CATALOG, cached.catalog));
      state.fetchedAt = Date.parse(cached.fetchedAt) || 0;
    }
  }
  if (now - state.fetchedAt < REFRESH_INTERVAL_MS) return Promise.resolve(false);
  if (state.inflight) return state.inflight;
  if (now - state.lastAttempt < RETRY_AFTER_MS) return Promise.resolve(false);
  state.lastAttempt = now;
  state.inflight = fetchModelsDevCatalog(options.fetchImpl)
    .then((fresh) => {
      setAiCatalog(mergeCatalog(BUNDLED_AI_CATALOG, fresh));
      state.fetchedAt = now;
      try {
        writeCachedCatalog(dataDir, { fetchedAt: new Date(now).toISOString(), catalog: fresh });
      } catch {
        // The list is in use for this session; it is fetched again next start.
      }
      console.info(`[ai-catalog] refreshed: ${fresh.providers.length} providers`);
      return true;
    })
    .catch((error: unknown) => {
      console.info(`[ai-catalog] refresh failed, keeping the current list: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    })
    .finally(() => {
      state.inflight = null;
    });
  return state.inflight;
}
