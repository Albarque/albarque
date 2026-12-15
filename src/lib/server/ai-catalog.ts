import catalog from "./ai-catalog.json";
import { offered } from "./ai-catalog-build.mjs";
import type { ModelProtocol } from "./model-call";
/**
 * The AI providers offered in the desktop app's settings, from models.dev
 * (MIT licence, (c) 2025 models.dev). The app ships a snapshot, rebuilt with
 * `npm run ai-catalog:update`; a running desktop app refreshes it once a day
 * (ai-catalog-refresh.ts), so new models and prices arrive without a release.
 */
export type CatalogProtocol = ModelProtocol;
/** US dollars per million tokens. */
export type CatalogPrice = { input: number; output: number; cacheRead?: number; cacheWrite?: number };
export type CatalogModel = { id: string; name: string; toolCall: boolean; context?: number; baseUrl?: string; protocol?: CatalogProtocol; cost?: CatalogPrice };
export type CatalogProvider = { id: string; name: string; baseUrl: string; protocol: CatalogProtocol; doc?: string; models: CatalogModel[] };
export type AiCatalog = { source: string; generatedAt: string; providers: CatalogProvider[] };
/** The snapshot bundled with this version of the app. */
export const BUNDLED_AI_CATALOG: AiCatalog = catalog as AiCatalog;
let current: AiCatalog = BUNDLED_AI_CATALOG;
let byId = new Map(current.providers.map((provider) => [provider.id, provider]));
/** Replaces the catalog in use, for the refresh and for tests. */
export function setAiCatalog(next: AiCatalog) {
  // A list cached by an earlier version may still hold a provider Albarque no longer offers.
  const providers = next.providers.filter((provider) => offered(provider.id))
    .map((provider) => ({ ...provider, models: provider.models.filter((model) => offered(provider.id, model.id)) }));
  current = { ...next, providers };
  byId = new Map(providers.map((provider) => [provider.id, provider]));
}
