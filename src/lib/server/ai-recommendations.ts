import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import bundled from "../../../website/ai-recommendations.json";
import type { CatalogModel } from "./ai-catalog";
/**
 * The model the AI provider settings suggest first for each provider: a
 * cheap, fast one, since sorting mail and drafting replies need no top model.
 * The list is website/ai-recommendations.json. The desktop app downloads it
 * from the website once a day (nothing about the user is sent), keeps a copy
 * in the data folder, and falls back to the copy built into this version.
 * Changing a pick is then a website change, not an app release.
 *
 * A pick only ever names a model of the provider's catalog entry, so the list
 * can't send requests anywhere new. Of a provider's picks, the first one its
 * catalog entry still lists wins; the built-in picks come after the
 * downloaded ones.
 *
 * The same file says, under "training", what each provider's API terms say
 * about training on what it is sent (trainingPolicy below), so the settings
 * can skip the "not used for training" confirmation where the terms already
 * promise it. A provider the file doesn't name needs the confirmation.
 */

export const RECOMMENDATIONS_URL = "https://albarque.com/ai-recommendations.json";
export const REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const RETRY_AFTER_MS = 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 15_000;
const MAX_BYTES = 256 * 1024;
const CACHE_FILE = "ai-recommendations.json";
export type AiRecommendations = Record<string, string[]>;
/**
 * "none": the provider's API terms say it doesn't train on API data by default.
 * "paid": only on its paid tier (Gemini), so the user confirms their key is paid.
 * "ask": unknown or allowed, so the user confirms they checked their account.
 */
export type TrainingPolicyKind = "none" | "paid" | "ask";
export type TrainingPolicy = { policy: TrainingPolicyKind; url?: string };
export type TrainingPolicies = Record<string, TrainingPolicy>;
type Cached = { fetchedAt: string; providers: AiRecommendations; training?: TrainingPolicies };
type Downloaded = { providers: AiRecommendations; training: TrainingPolicies };
const PROVIDER_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;
/** The providers' picks from a downloaded file, or null when it is not one. */
export function parseRecommendations(value: unknown): AiRecommendations | null {
  const providers = (value as { providers?: unknown } | null)?.providers;
  if (!providers || typeof providers !== "object" || Array.isArray(providers)) return null;
  const result: AiRecommendations = {};
  for (const [id, models] of Object.entries(providers).slice(0, 1000)) {
    if (!PROVIDER_ID.test(id) || !Array.isArray(models)) continue;
    const ids = models.filter((model): model is string => typeof model === "string" && model.length > 0 && model.length <= 200).slice(0, 10);
    if (ids.length) result[id] = ids;
  }
  return Object.keys(result).length ? result : null;
}
/** The providers' training policies from a downloaded file; entries that don't parse are left out. */
export function parseTrainingPolicies(value: unknown): TrainingPolicies {
  const training = (value as { training?: unknown } | null)?.training;
  const result: TrainingPolicies = {};
  if (!training || typeof training !== "object" || Array.isArray(training)) return result;
  for (const [id, entry] of Object.entries(training).slice(0, 1000)) {
    if (!PROVIDER_ID.test(id) || !entry || typeof entry !== "object") continue;
    const { policy, url } = entry as { policy?: unknown; url?: unknown };
    if (policy !== "none" && policy !== "paid" && policy !== "ask") continue;
    const link = policyUrl(url);
    result[id] = { policy, ...(link ? { url: link } : {}) };
  }
  return result;
}
function policyUrl(value: unknown) {
  if (typeof value !== "string" || value.length > 500) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}
export const BUNDLED_AI_RECOMMENDATIONS: AiRecommendations = parseRecommendations(bundled) ?? {};
export const BUNDLED_TRAINING_POLICIES: TrainingPolicies = parseTrainingPolicies(bundled);
let downloaded: Downloaded = { providers: {}, training: {} };
/**
 * The suggested model for a provider, from its catalog models: the first pick
 * the catalog lists and that can call tools. Undefined when there is none.
 */
export function recommendedModel(providerId: string, models: readonly CatalogModel[]): string | undefined {
  const picks = [...(downloaded.providers[providerId] ?? []), ...(BUNDLED_AI_RECOMMENDATIONS[providerId] ?? [])];
  return picks.find((id) => models.some((model) => model.id === id && model.toolCall));
}
/**
 * What a provider's API terms say about training on what it is sent. The
 * downloaded list wins over the built-in one, so a provider whose terms change
 * can be moved without a release. Anything not listed, including an address
 * the user typed ("compatible"), is "ask".
 */
export function trainingPolicy(providerId: string): TrainingPolicy {
  return downloaded.training[providerId] ?? BUNDLED_TRAINING_POLICIES[providerId] ?? { policy: "ask" };
}
function cachePath(dataDir: string) {
  return path.join(dataDir, CACHE_FILE);
}
function readCached(dataDir: string): Cached | null {
  try {
    const parsed = JSON.parse(readFileSync(cachePath(dataDir), "utf8")) as Cached;
    const providers = parseRecommendations(parsed);
    return typeof parsed.fetchedAt === "string" && providers ? { fetchedAt: parsed.fetchedAt, providers, training: parseTrainingPolicies(parsed) } : null;
  } catch {
    return null;
  }
}
function writeCached(dataDir: string, cached: Cached) {
  mkdirSync(dataDir, { recursive: true });
  const file = cachePath(dataDir);
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify(cached));
  renameSync(temporary, file);
}
/** Downloads the list from the website. Throws on any failure. */
export async function fetchRecommendations(fetchImpl: typeof fetch = fetch): Promise<Downloaded> {
  const response = await fetchImpl(RECOMMENDATIONS_URL, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`the website answered ${response.status}`);
  const text = await response.text();
  if (text.length > MAX_BYTES) throw new Error("the list is too large");
  const parsed: unknown = JSON.parse(text);
  const providers = parseRecommendations(parsed);
  if (!providers) throw new Error("the list is empty");
  return { providers, training: parseTrainingPolicies(parsed) };
}
type State = { loaded: boolean; fetchedAt: number; lastAttempt: number; inflight: Promise<boolean> | null };
const state: State = { loaded: false, fetchedAt: 0, lastAttempt: 0, inflight: null };
/** For tests: forget the downloaded list. */
export function resetAiRecommendations() {
  Object.assign(state, { loaded: false, fetchedAt: 0, lastAttempt: 0, inflight: null });
  downloaded = { providers: {}, training: {} };
}
type Options = { dataDir?: string; fetchImpl?: typeof fetch; now?: () => number; enabled?: boolean };
/**
 * Makes sure the list in use is no more than a day old, like the model
 * catalog (ai-catalog-refresh.ts), and switched off with it. Resolves true
 * when a fresh list was applied.
 */
export function ensureAiRecommendations(options: Options = {}): Promise<boolean> {
  const on = options.enabled ?? (process.env.ALBARQUE_DESKTOP === "1" && process.env.ALBARQUE_AI_CATALOG_REFRESH !== "0");
  const dataDir = options.dataDir ?? process.env.ALBARQUE_DATA_DIR;
  if (!on || !dataDir) return Promise.resolve(false);
  const now = (options.now ?? Date.now)();
  if (!state.loaded) {
    state.loaded = true;
    const cached = readCached(dataDir);
    if (cached) {
      downloaded = { providers: cached.providers, training: cached.training ?? {} };
      state.fetchedAt = Date.parse(cached.fetchedAt) || 0;
    }
  }
  if (now - state.fetchedAt < REFRESH_INTERVAL_MS) return Promise.resolve(false);
  if (state.inflight) return state.inflight;
  if (now - state.lastAttempt < RETRY_AFTER_MS) return Promise.resolve(false);
  state.lastAttempt = now;
  state.inflight = fetchRecommendations(options.fetchImpl)
    .then((list) => {
      downloaded = list;
      state.fetchedAt = now;
      try {
        writeCached(dataDir, { fetchedAt: new Date(now).toISOString(), ...list });
      } catch {
        // In use for this session; downloaded again next start.
      }
      return true;
    })
    .catch((error: unknown) => {
      console.info(`[ai-recommendations] refresh failed, keeping the current list: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    })
    .finally(() => {
      state.inflight = null;
    });
  return state.inflight;
}
