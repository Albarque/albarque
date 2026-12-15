import { createHash } from "node:crypto";
/**
 * Conditional GET for JSON reads. The browser polls many read routes, and most polls return the
 * same body as the last one. Hosted functions are billed for the bytes they send to the CDN
 * (Fast Origin Transfer), so an unchanged body is answered with `304 Not Modified` and no body.
 *
 * The tag is a hash of the exact response text, so two callers only share a tag when they would
 * have received identical bytes. The function still runs; only the transfer is saved.
 * `conditionalFetch` (src/lib/api/conditional-fetch.ts) is the browser side.
 */
export async function withEtag(request: Request, response: Response): Promise<Response> {
  if (request?.method !== "GET" || response.status !== 200 || !response.body) return response;
  if (response.headers.has("etag")) return response;
  const mime = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (mime !== "application/json") return response;

  const text = await response.text();
  const tag = `"${createHash("sha256").update(text).digest("base64url").slice(0, 32)}"`;
  const headers = new Headers(response.headers);
  headers.set("ETag", tag);
  if (matchesIfNoneMatch(request.headers?.get("if-none-match"), tag)) {
    headers.delete("content-type");
    headers.delete("content-length");
    return new Response(null, { status: 304, headers });
  }
  return new Response(text, { status: response.status, statusText: response.statusText, headers });
}
function matchesIfNoneMatch(header: string | null | undefined, tag: string): boolean {
  if (!header) return false;
  return header.split(",").some(entry => {
    const value = entry.trim();
    return value === "*" || value.replace(/^W\//, "") === tag;
  });
}
