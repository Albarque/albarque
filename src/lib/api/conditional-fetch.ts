/**
 * Browser side of conditional GET (see src/lib/server/conditional-response.ts).
 *
 * Reads keep `cache: "no-store"`, so nothing is written to the browser's HTTP cache. Instead the
 * last body and tag of each read URL are held in memory for this tab. The next read of that URL
 * sends `If-None-Match`; a `304` is answered from memory as the same `200` the caller would
 * otherwise have parsed. Only the shared read helpers call this, so every request is a GET.
 *
 * This module is in every page's first load and the route budgets are tight: keep it minimal.
 * Client-safe: no server-only imports.
 */

/** URL -> [etag, body]. Cleared when it passes 100 URLs. */
const memo = new Map<string, [string, string]>();
/** `fetch` for a read whose response may carry an `ETag`. Arity is preserved when nothing is remembered. */
export async function conditionalFetch(path: string, init?: RequestInit): Promise<Response> {
  const hit = memo.get(path);
  let response: Response;
  if (hit) {
    const headers = new Headers(init?.headers);
    headers.set("If-None-Match", hit[0]);
    response = await fetch(path, { ...init, headers });
    if (response.status === 304) return new Response(hit[1], { headers: { etag: hit[0] } });
  } else {
    response = arguments.length > 1 ? await fetch(path, init) : await fetch(path);
  }
  memo.delete(path);
  const etag = response.ok && response.headers?.get?.("etag");
  if (!etag) return response;
  const body = await response.text();
  if (memo.size > 99) memo.clear();
  memo.set(path, [etag, body]);
  return new Response(body, { status: response.status, headers: response.headers });
}
