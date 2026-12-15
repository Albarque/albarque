import { conditionalFetch } from "./conditional-fetch";
export { conditionalFetch };
export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}
/**
 * Parse a JSON API response. Throws `ApiError` when the response is not ok,
 * preferring the server's `error` field and otherwise `fallbackMessage`.
 *
 * On the success path the body is parsed strictly by default; pass
 * `lenientSuccess` for call sites whose pre-consolidation code caught parse
 * errors and treated a broken 2xx body as `{}`.
 */
export async function readApiJson<T>(
  response: Response,
  fallbackMessage = "Request failed.",
  options?: { lenientSuccess?: boolean },
): Promise<T> {
  if (!response.ok) {
    const payload = (await response.json().catch(() => ({}))) as {
      error?: string;
    };
    const status = typeof response.status === "number" ? response.status : 0;
    throw new ApiError(status, payload.error ?? fallbackMessage);
  }
  if (options?.lenientSuccess) {
    return (await response.json().catch(() => ({}))) as T;
  }
  return (await response.json()) as T;
}
/** Build a JSON RequestInit the way the existing call sites do. */
function jsonInit(method: string, body?: unknown): RequestInit {
  if (body === undefined) return { method };
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}
/**
 * GET `path` and parse the JSON body, throwing `ApiError` on failure.
 *
 * Arity matters: tests assert exact fetch call shapes, so `fetch` gets a
 * second argument only when the caller supplied the `init` parameter (even
 * as `undefined`).
 */
export async function apiGet<T>(
  path: string,
  fallbackMessage?: string,
  init?: RequestInit,
): Promise<T> {
  const response =
    arguments.length >= 3 ? await conditionalFetch(path, init) : await conditionalFetch(path);
  return readApiJson<T>(response, fallbackMessage);
}
/** POST/PATCH/etc. with a JSON body, throwing `ApiError` on failure. */
export async function apiSend<T>(
  path: string,
  method: string,
  body?: unknown,
  fallbackMessage?: string,
  init?: RequestInit,
  options?: { lenientSuccess?: boolean },
): Promise<T> {
  const json = jsonInit(method, body);
  const headers = { ...json.headers, ...init?.headers };
  const finalInit: RequestInit = {
    ...init,
    ...json,
    ...(Object.keys(headers).length > 0 ? { headers } : {}),
  };
  return readApiJson<T>(await fetch(path, finalInit), fallbackMessage, options);
}
/**
 * GET with the lenient success-parse contract (a broken 2xx body yields {}),
 * for call sites whose pre-consolidation code caught parse errors. Always a
 * one-argument fetch, matching those call sites.
 */
export async function apiGetLenient<T>(
  path: string,
  fallbackMessage?: string,
): Promise<T> {
  return readApiJson<T>(await conditionalFetch(path), fallbackMessage, {
    lenientSuccess: true,
  });
}
/**
 * Best-effort GET: `null` on any HTTP failure, never throws for HTTP status.
 * Success bodies parse strictly by default (matching the health-check call
 * sites); pass `lenientSuccess` for the polling call sites that caught parse
 * errors. `options.init` is forwarded to fetch only when defined, preserving
 * each call site's original fetch arity.
 */
export async function apiGetOrNull<T>(
  path: string,
  options?: { init?: RequestInit; lenientSuccess?: boolean },
): Promise<T | null> {
  const response =
    options?.init !== undefined
      ? await conditionalFetch(path, options.init)
      : await conditionalFetch(path);
  if (!response.ok) return null;
  if (options?.lenientSuccess) {
    return (await response.json().catch(() => ({}))) as T;
  }
  return (await response.json()) as T;
}
