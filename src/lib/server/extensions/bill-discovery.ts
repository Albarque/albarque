import { billingDomain, knownCancellationPage, type CancellationPage } from "@/lib/extensions/bills";
import { matchText } from "@/lib/extensions/records";
import { updateLinkUrl } from "@/lib/updates-related-links";
import type { ExtensionContext } from "./runtime";
import type { StoredRecord } from "./store";
export function billDomain(bill: StoredRecord) {
  const supplied = billingDomain(bill.data.domain);
  if (supplied) return supplied;
  // A bank, app store or shared mail platform isn't the merchant's website.
  // Infer only a branded sender domain that exactly matches the billing name.
  const sender = billingDomain(bill.source?.senderDomain);
  const name = matchText(bill.data.biller);
  if (!sender || !name) return;
  const suffix = /(?:\.co\.(?:uk|jp)|\.(?:com|net|org|io|app|jp))$/.exec(sender)?.[0];
  const brand = suffix && sender.slice(0, -suffix.length).split(".").at(-1);
  if (brand && matchText(brand) === name && !["gmail", "outlook", "yahoo", "icloud", "hotmail", "live", "mail", "example"].includes(name)) {
    return `${brand}${suffix}`;
  }
}
/** Only public help articles. Never fetch an account action, token or email URL.
 * The same rule applies to every redirect and to destinations read from cache. */
export function officialHelp(value: unknown, domain: string) {
  const clean = updateLinkUrl(value);
  if (!clean || clean !== value) return false;
  const url = new URL(clean);
  if (url.protocol !== "https:" || url.search || url.hash || url.port) return false;
  if (url.hostname !== domain && !url.hostname.endsWith(`.${domain}`)) return false;
  if (/%|[a-f0-9]{24,}|\/(?:account|api|login|billing\/manage|actions?|checkout|confirm|cancel|graphql|redirect|unsubscribe)(?:\/|$)/i.test(url.pathname)) return false;
  return /^(help|support|docs)\./i.test(url.hostname) || /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(?:support|help|kb|docs|articles|faq)\//i.test(url.pathname);
}
export function cancellationFor(bill: StoredRecord, cached: Map<string, StoredRecord>, context: ExtensionContext): CancellationPage | undefined {
  const known = knownCancellationPage(bill.data.biller);
  if (known) return known;
  const domain = billDomain(bill);
  if (!domain) return;
  const url = cached.get(context.records.keyedId(`bill-help:${domain}`))?.data.url;
  if (typeof url === "string" && officialHelp(url, domain)) return { kind: "instructions", url, source: url };
}
