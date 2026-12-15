import { gunzipSync, inflateSync, brotliDecompressSync } from "node:zlib";
import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { isPublicMailAddress } from "./mail-network";
/** Read bounded public HTTPS data from the exact address that passed validation.
 * Preserve the hostname for SNI/certificate verification and never follow redirects. */
export async function readPublicHttps(value: string, { maxBytes = 256 * 1024, timeoutMs = 8000, accept = "text/html,text/plain,application/json;q=0.8" } = {}): Promise<Response> {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.port && url.port !== "443") throw new Error("Only public HTTPS destinations on port 443 are allowed.");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || /\.(?:localhost|local|internal)\.?$/i.test(host)) throw new Error("Private HTTPS hosts are not allowed.");
  const deadline = AbortSignal.timeout(timeoutMs);
  const addresses = await new Promise<Array<{ address: string; family: number }>>((resolve, reject) => {
    const abort = () => reject(new Error("HTTPS destination resolution timed out."));
    deadline.addEventListener("abort", abort, { once: true });
    lookup(host, { all: true, verbatim: true }).then(resolve, reject).finally(() => deadline.removeEventListener("abort", abort));
    if (deadline.aborted) abort();
  });
  if (!addresses.length || addresses.some(answer => !isPublicMailAddress(answer.address))) throw new Error("The HTTPS host must resolve only to public addresses.");
  const address = addresses.find(answer => answer.family === 4) ?? addresses[0];
  return new Promise((resolve, reject) => {
    const req = request(url, { method: "GET", agent: false, servername: host, signal: deadline,
      lookup: (_host, options, callback) => { if (options.all) callback(null, [address]); else callback(null, address.address, address.family); },
      headers: { "User-Agent": "Albarque-Public-Verification/1.0", Accept: accept },
    }, res => {
      const status = res.statusCode ?? 502;
      const headers = new Headers();
      for (const [key, value] of Object.entries(res.headers)) if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(", ") : value);
      if (status >= 300 && status < 400) { res.destroy(); resolve(new Response(null, { status, headers })); return; }
      const chunks: Buffer[] = []; let size = 0;
      if (Number(res.headers["content-length"] ?? 0) > maxBytes) { req.destroy(new Error("The verification page is too large.")); return; }
      res.on("data", (chunk: Buffer) => { size += chunk.length; if (size > maxBytes) req.destroy(new Error("The verification page is too large.")); else chunks.push(chunk); });
      res.on("error", reject);
      res.on("end", () => {
        try {
          let body = Buffer.concat(chunks);
          const encoding = res.headers["content-encoding"]?.toLowerCase();
          if (encoding === "gzip") body = gunzipSync(body, { maxOutputLength: maxBytes });
          else if (encoding === "deflate") body = inflateSync(body, { maxOutputLength: maxBytes });
          else if (encoding === "br") body = brotliDecompressSync(body, { maxOutputLength: maxBytes });
          else if (encoding && encoding !== "identity") throw new Error("Unsupported verification content encoding.");
          headers.delete("content-encoding"); headers.delete("content-length");
          resolve(new Response([204,205,304].includes(status) ? null : new Uint8Array(body), { status, headers }));
        } catch (error) { reject(error); }
      });
    });
    req.on("error", reject); req.end();
  });
}
