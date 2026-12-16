import type { SupabaseClient } from "@supabase/supabase-js";

type QueryClient = Pick<SupabaseClient, "from">;

/**
 * A database client that can call the `om_*` database functions.
 *
 * Both production clients are: the hosted Supabase client and the embedded
 * local database client (supabase-js over the in-process PostgREST emulation,
 * which serves `/rest/v1/rpc/*`). Only hand-built test fakes lack `rpc`.
 */
export type RpcCapable = QueryClient & {
  rpc: (
    fn: string,
    args?: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>;
};

export function canUseRpc(db: QueryClient): db is RpcCapable {
  return typeof (db as { rpc?: unknown }).rpc === "function";
}

/** For writes that must commit in one database transaction; there is no row-by-row fallback. */
export function assertRpcCapable(db: QueryClient): asserts db is RpcCapable {
  if (!canUseRpc(db)) throw new Error("This change needs a database client that can run transactions.");
}
