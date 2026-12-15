// Types for ai-catalog-build.mjs.
type Protocol = "openai" | "openai-responses" | "anthropic";
export type BuiltPrice = { input: number; output: number; cacheRead?: number; cacheWrite?: number };
export type BuiltModel = { id: string; name: string; toolCall: boolean; context?: number; baseUrl?: string; protocol?: Protocol; cost?: BuiltPrice };
export type BuiltProvider = { id: string; name: string; baseUrl: string; protocol: Protocol; doc?: string; models: BuiltModel[] };
export type BuiltCatalog = { source: string; license: string; generatedAt: string; providers: BuiltProvider[] };
export function buildCatalog(source: Record<string, unknown>): BuiltCatalog;
export function priceOf(cost: Record<string, unknown> | undefined): { cost?: BuiltPrice };
export function offered(providerId: string, modelId?: string): boolean;
