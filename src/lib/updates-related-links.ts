/** Structured destinations are resolved by the server; generated prose stays inert. */
export type UpdateLinkPlacement = "summary" | "significance" | "nextStep";
export type UpdateRelatedLink = {
  url: string;
  label: string;
  /** Exact words already present in the corresponding message paragraph. */
  anchorText?: string;
  placement: UpdateLinkPlacement;
  provenance: {
    kind: "source" | "web";
    sourceType: string;
    sourceId: string;
    sourceVersion: string;
    discoveredUrl?: string;
    quote?: string;
  };
  verifiedAt: string;
};
export function updateLinkUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 2000 || /[\u0000-\u0020\u007f\\]/.test(value)) return;
  try {
    const u = new URL(value);
    if (!["http:", "https:"].includes(u.protocol) || u.username || u.password || !["", "80", "443"].includes(u.port)) return;
    const h = u.hostname.toLowerCase().replace(/\.$/, "");
    u.hostname=h;
    if(h.length>253 || h.split(".").some(label=>!label || label.length>63 || !/^[a-z0-9-]+$/.test(label)) || h.endsWith(".home.arpa")) return;
    // Public domain names only. DNS/redirect checks also run in the fetch transport.
    if (!h.includes(".") || h.includes(":") || /^\d+\.\d+\.\d+\.\d+$/.test(h) || /(?:^|\.)(?:localhost|local|internal|test|invalid|example)$/.test(h)) return;
    if (/unsubscribe|opt.?out|one.?click|\/logout\b|\/delete\b|\/confirm[-_/]?(?:delete|unsubscribe)|\.(?:gif|png|jpe?g|webp|svg)(?:$|\?)/i.test(u.pathname + u.search)) return;
    for (const key of [...u.searchParams.keys()]) if (/^(?:utm_.+|fbclid|gclid|mc_cid|mc_eid)$/i.test(key)) u.searchParams.delete(key);
    return u.toString();
  } catch { return; }
}
/** Source destinations may be opened deliberately, but never send private links to a fetcher. */
export function updateLinkCanFetch(value: string) {
  const normalized = updateLinkUrl(value);
  if (!normalized) return false;
  const u = new URL(normalized);
  return !u.search && !u.hash && !/\b(?:token|magic|verify|activate|reset|confirm|signout|logout|cancel|accept|decline)\b|[a-f0-9]{24,}|[A-Za-z0-9_-]{40,}/i.test(u.pathname);
}
export function validUpdateRelatedLinks(value: unknown): UpdateRelatedLink[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.filter((v): v is UpdateRelatedLink => {
    if (!v || typeof v !== "object") return false;
    const link = v as UpdateRelatedLink, p = link.provenance;
    const url = updateLinkUrl(link.url);
    if (!url || seen.has(url) || typeof link.label !== "string" || !link.label.trim() || link.label.length > 100 || /https?:|[<>\[\]\n\r]/i.test(link.label)) return false;
    if (link.anchorText !== undefined && (typeof link.anchorText !== "string" || !link.anchorText.trim() || link.anchorText.length > 200)) return false;
    if (!["summary", "significance", "nextStep"].includes(link.placement) || !p || !["source", "web"].includes(p.kind)) return false;
    if (![p.sourceType,p.sourceId,p.sourceVersion].every(s => typeof s === "string" && s.length > 0) || !Number.isFinite(Date.parse(link.verifiedAt))) return false;
    if (p.kind === "web" && (!p.quote || !updateLinkCanFetch(link.url))) return false;
    seen.add(url); return true;
  }).slice(0, 3).map(link => ({ ...link, url: updateLinkUrl(link.url)! }));
}
