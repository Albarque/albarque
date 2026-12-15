import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseAdmin } from "./supabase-admin";
export type FixedWindowRateLimitResult = {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
};
export type FixedWindowRateLimitOptions = {
  scope: string;
  key: string;
  limit: number;
  windowSeconds: number;
  now?: Date;
  supabase?: Pick<SupabaseClient, "rpc">;
};
type RateLimitRpcRow = {
  allowed: boolean;
  remaining: number;
  retry_after_seconds: number;
};
export class RateLimitExceededError extends Error {
  readonly retryAfterSeconds: number;

  constructor(retryAfterSeconds: number) {
    super("Too many requests.");
    this.name = "RateLimitExceededError";
    this.retryAfterSeconds = retryAfterSeconds;
  }
}
export function ipFromHeaders(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]?.trim() || "unknown";
  return headers.get("x-real-ip")?.trim() || "unknown";
}
export function hashRateLimitKey(key: string) {
  return createHash("sha256").update(key).digest("hex");
}
export async function checkFixedWindowRateLimit({
  scope,
  key,
  limit,
  windowSeconds,
  now = new Date(),
  supabase = createSupabaseAdmin()
}: FixedWindowRateLimitOptions): Promise<FixedWindowRateLimitResult> {
  if (!scope.trim()) {
    throw new Error("Rate limit scope is required.");
  }

  if (!key.trim()) {
    throw new Error("Rate limit key is required.");
  }

  if (!Number.isInteger(limit) || limit <= 0) {
    throw new Error("Rate limit must be a positive integer.");
  }

  if (!Number.isInteger(windowSeconds) || windowSeconds <= 0) {
    throw new Error("Rate limit window must be a positive integer.");
  }

  const { data, error } = await supabase.rpc("om_check_rate_limit", {
    p_scope: scope,
    p_key_hash: hashRateLimitKey(key),
    p_limit: limit,
    p_window_seconds: windowSeconds,
    p_now: now.toISOString()
  });

  if (error) {
    throw new Error(error.message);
  }

  const row = readSingleRpcRow<RateLimitRpcRow>(data);
  if (!row) {
    throw new Error("Rate limit RPC returned no result.");
  }

  return {
    allowed: row.allowed,
    remaining: row.remaining,
    retryAfterSeconds: row.retry_after_seconds
  };
}
export async function enforceFixedWindowRateLimit(options: FixedWindowRateLimitOptions) {
  const result = await checkFixedWindowRateLimit(options);
  if (!result.allowed) {
    throw new RateLimitExceededError(result.retryAfterSeconds);
  }
  return result;
}
function readSingleRpcRow<T>(data: unknown): T | null {
  if (Array.isArray(data)) {
    return (data[0] as T | undefined) ?? null;
  }

  return (data as T | null) ?? null;
}
