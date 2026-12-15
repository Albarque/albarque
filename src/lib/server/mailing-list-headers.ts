import type { MailingListMetadata } from "@/lib/mailing-lists";
type Header = { key?: string | null; name?: string | null; value?: string | null };
// Only original MIME/metadata fetched through an authenticated provider may supply
// authentication evidence. Forwarded mail and arbitrary IMAP servers stay manual.
export function mailingListHeaders(headers: Header[], transport?: string, includeNewsletterProof = false): MailingListMetadata & { signedNewsletterSender?: true } {
  const values = (name: string) => headers.filter(h => (h.key ?? h.name ?? "").toLowerCase() === name).map(h => (h.value ?? "").replace(/\r?\n[ \t]+/g, " ").trim());
  const first = (name: string) => values(name)[0] ?? null;
  const unsubscribe = first("list-unsubscribe");
  const unsubscribePost = first("list-unsubscribe-post");
  const authentication = first("authentication-results");
  const trusted = transport === "gmail_api" && /^mx\.google\.com\s*;/i.test(authentication ?? "");
  const passes = [...(authentication ?? "").matchAll(/(?:^|;)\s*dkim=pass\b([^;]*)/gi)];
  const signatures = values("dkim-signature");
  const listIds = values("list-id");
  const listId = listIds[0]?.replace(/^.*<([^>]+)>.*$/, "$1").trim().toLowerCase() ?? null;
  const from = values("from");
  const sender = /^(?:[^<>]*<([^<>]+)>|([^<>,]+))$/.exec(from[0] ?? "");
  const senderDomain = /^[^@\s,<>]+@([a-z0-9.-]+)$/i.exec((sender?.[1] ?? sender?.[2] ?? "").trim())?.[1].toLowerCase();
  const verifiedSignatures = trusted ? passes.flatMap(pass => {
    const domain = /header\.d=([^\s;]+)/i.exec(pass[1])?.[1] ?? /header\.i=[^\s@]*@([^\s;]+)/i.exec(pass[1])?.[1];
    const selector = /header\.s=([^\s;]+)/i.exec(pass[1])?.[1];
    const digest = /header\.b=["']?([^\s;"']+)/i.exec(pass[1])?.[1];
    const candidates=signatures.map(signature=>Object.fromEntries(signature.split(";").map(part=>{
      const index=part.indexOf("=");return [part.slice(0,index).trim().toLowerCase(),part.slice(index+1).trim()];
    }))).filter(tags=>domain && selector && digest && digest.length>=8 &&
      tags.d?.toLowerCase()===domain.toLowerCase() && tags.s===selector && tags.b?.replace(/\s/g,"").startsWith(digest));
    // Authentication-Results exposes only a signature prefix. Ambiguous matches
    // cannot prove which signature (and signed-header set) the provider verified.
    if(candidates.length!==1)return [];
    const signed=(candidates[0].h ?? "").toLowerCase().split(":").map(value=>value.trim());
    return [{ signed, tags: candidates[0] }];
  }) : [];
  const oneClickVerified = verifiedSignatures.some(({ signed }) =>
    signed.includes("list-unsubscribe") && signed.includes("list-unsubscribe-post")) && values("list-unsubscribe").length === 1 &&
    values("list-unsubscribe-post").length === 1 && unsubscribePost === "List-Unsubscribe=One-Click";
  const signedNewsletterSender = includeNewsletterProof && from.length === 1 && values("subject").length === 1 &&
    values("authentication-results").filter(value => /^mx\.google\.com\s*;/i.test(value)).length === 1 &&
    values("list-unsubscribe").length === 1 && Boolean(unsubscribe &&
      /<(?:https:\/\/[^<>\s]+|mailto:[^<>\s]+)>/i.test(unsubscribe) && senderDomain &&
      verifiedSignatures.some(({ signed, tags }) => tags.d?.toLowerCase() === senderDomain && tags.l === undefined &&
        ["from", "subject", "list-unsubscribe"].every(header => signed.includes(header))));
  return {
    listId, unsubscribe, unsubscribePost, authentication, oneClickVerified,
    ...(signedNewsletterSender ? { signedNewsletterSender: true as const } : {})
  };
}
/** The page for opting out by hand: the one the message itself names. No sender gets a special case. */
export function manualUnsubscribeWebsite(_sender: string, website?: string) {
  return website;
}
export function unsubscribeTargets(metadata: MailingListMetadata) {
  const links = [...(metadata.unsubscribe ?? "").matchAll(/<([^<>\r\n]+)>/g)].map(m => m[1]);
  let website: string | undefined;
  let email: { to: string; subject: string; text: string; url: string } | undefined;
  for (const link of links) {
    if (link.length > 8192) continue;
    try {
      const url = new URL(link);
      if (url.protocol === "https:" && !url.username && !url.password && (!url.port || url.port === "443"))
        website ??= url.href;
      if (url.protocol === "mailto:") {
        const to = decodeURIComponent(url.pathname);
        const subject = url.searchParams.get("subject") ?? "unsubscribe";
        const text = url.searchParams.get("body") ?? "";
        if (/^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(to) &&
          !/[\r\n]/.test(to + subject) && subject.length <= 998 && text.length <= 10000 &&
          [...url.searchParams.keys()].every(key => ["subject","body"].includes(key.toLowerCase())))
          email ??= {to, subject, text, url: url.href};
      }
    } catch { /* Malformed destinations are never executable. */ }
  }
  return { website, email, oneClick: metadata.oneClickVerified ? website : undefined };
}
