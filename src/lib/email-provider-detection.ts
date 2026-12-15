import type { EmailProvider } from "./types";
const GMAIL_DOMAINS = new Set(["gmail.com", "googlemail.com"]);
const OUTLOOK_DOMAINS = new Set([
  "outlook.com",
  "hotmail.com",
  "hotmail.co.uk",
  "live.com",
  "msn.com"
]);
export function detectProviderFromEmail(email: string | null | undefined): EmailProvider | null {
  if (!email) {
    return null;
  }
  const at = email.lastIndexOf("@");
  if (at === -1) {
    return null;
  }
  const domain = email.slice(at + 1).toLowerCase().trim();
  if (GMAIL_DOMAINS.has(domain)) {
    return "gmail";
  }
  if (OUTLOOK_DOMAINS.has(domain)) {
    return "outlook";
  }
  return null;
}
export function isInfluencerOrWorkEmail(email: string | null | undefined): boolean {
  if (!email) {
    return false;
  }
  const trimmed = email.trim().toLowerCase();
  const personalPrefixes = [
    "personal.",
    "my.",
    "private.",
    "me.",
    "home.",
    "mom.",
    "dad.",
    "family."
  ];
  return !personalPrefixes.some((prefix) => trimmed.startsWith(prefix));
}
