import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { isPublicMailAddress } from "./mail-network";
import type { UnsubscribeOutcome } from "@/lib/mailing-lists";
export async function postOneClick(destination: string): Promise<UnsubscribeOutcome> {
  const url = URL.parse(destination);
  if (!url || url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) return {status:"failed",reason:"destination"};
  const answers = await lookup(url.hostname, {all: true}).catch(() => null);
  if (!answers) return {status:"failed",reason:"dns"};
  if (!answers.length || answers.some(a => !isPublicMailAddress(a.address))) return {status:"failed",reason:"destination"};
  const address = answers.find(a => a.family === 4) ?? answers[0];
  return new Promise(resolve => {
    let transmitted = false;
    let timedOut = false;
    const body = "List-Unsubscribe=One-Click";
    // Pin DNS to the checked address; preserve the original hostname for TLS/SNI.
    const req = request(url, {
      method: "POST", agent: false, servername: url.hostname,
      lookup: (_hostname, options, callback) => {
        // Node requests an array when autoSelectFamily enables lookup(all: true).
        // Keep both callback forms pinned to the already validated address.
        if (options.all) callback(null, [address]);
        else callback(null, address.address, address.family);
      },
      headers: {"content-type": "application/x-www-form-urlencoded", "content-length": Buffer.byteLength(body)}
    }, res => {
      const httpStatus = res.statusCode;
      res.destroy();
      if (!httpStatus) resolve({status:"unknown",reason:"connection"});
      else if (httpStatus >= 200 && httpStatus < 300) resolve({status:"request_sent"});
      else resolve({status:httpStatus >= 500 ? "unknown" : "failed",reason:"http",httpStatus});
    });
    const timer = setTimeout(() => {
      timedOut = true;
      req.destroy(new Error("Unsubscribe timed out."));
    }, 12000);
    req.once("close", () => clearTimeout(timer));
    req.on("finish", () => { transmitted = true; });
    req.on("error", () => resolve({status:transmitted ? "unknown" : "failed",reason:timedOut ? "timeout" : "connection"}));
    req.end(body);
  });
}
