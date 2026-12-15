/**
 * The result of one product request, for operations whose callers branch on the failure itself
 * (a status, a machine-readable `code`, a retry hint in the body) rather than on one message.
 * A lost response (network failure, abort) still rejects; an HTTP failure is a value.
 *
 * Client-safe: no server-only imports.
 */
export type Outcome<T> =
  | { ok: true; status: number; value: T }
  | { ok: false; status: number; code?: string; error?: string; body: Record<string, unknown> };
/** Make a request and describe the answer. A body that is not JSON counts as `{}`. */
export async function requestOutcome<T = Record<string, unknown>>(url: string, init?: RequestInit): Promise<Outcome<T>> {
  const response = init === undefined ? await fetch(url) : await fetch(url, init);
  const body = await response.json().catch(() => ({})) as Record<string, unknown>;
  const status = typeof response.status === "number" ? response.status : 0;
  if (!response.ok) {
    return { ok: false, status, body, ...(typeof body.code === "string" ? { code: body.code } : {}), ...(typeof body.error === "string" ? { error: body.error } : {}) };
  }
  return { ok: true, status, value: body as T };
}
/** A JSON request init the way the existing call sites build one. */
export function jsonRequest(method: string, body?: unknown, extra?: RequestInit): RequestInit {
  return { method, ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), ...extra };
}
/** What the route said, whether or not it succeeded, for call sites that read an `error` message off the body. */
export function bodyOf<T>(outcome: Outcome<T>): Partial<T> & { error?: string } {
  return (outcome.ok ? outcome.value : outcome.body) as Partial<T> & { error?: string };
}
