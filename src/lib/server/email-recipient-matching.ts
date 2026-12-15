import { normalizeEmailDomain } from "./email-domain";
export type EmailRecipientFields = {
  recipients?: string[] | null;
  cc?: string[] | null;
  bcc?: string[] | null;
};
/** Match provider-supplied recipient metadata, never sender identity or body mentions. */
export function recipientConditionMatches(type: "exact_recipient" | "recipient_domain", value: string, message: EmailRecipientFields) {
  const expected = type === "recipient_domain" ? normalizeEmailDomain(value) : normalizeRecipientAddress(value);
  if (!expected) return false;
  return [...(message.recipients ?? []), ...(message.cc ?? []), ...(message.bcc ?? [])].some(raw => {
    const address = normalizeRecipientAddress(raw);
    return type === "exact_recipient" ? address === expected : address?.split("@")[1] === expected;
  });
}
export function normalizeRecipientAddress(value: string) {
  const candidate = (/<([^>]+)>/.exec(value)?.[1] ?? value).trim().replace(/^mailto:/i, "").toLowerCase();
  return /^[^\s@<>]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/i.test(candidate) ? candidate : undefined;
}
// Coordinated directions share their following identity: "sent and from", "to/from", etc.
const BIDIRECTIONAL_CUE = String.raw`(?:(?:sent(?:\s+to)?|to)\s*(?:and|or|/|&)\s*(?:received\s+)?from|from\s*(?:and|or|/|&)\s*(?:sent\s+)?to)`;
/** Only consume a complete, unqualified identity definition; richer policies stay with the compiler. */
export function parseBidirectionalIdentityDefinition(definition: string) {
  const match = new RegExp(String.raw`^(?:all\s+)?(?:e-?mails?|messages?|mail)\s+${BIDIRECTIONAL_CUE}\s+(?:the\s+)?(?:domain\s+)?([^\s]+?)\s*[.!]?$`, "i").exec(definition.trim());
  if (!match) return undefined;
  const literal = match[1];
  if (!/^(?:[a-z0-9._%+-]+@)?(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/i.test(literal)) return undefined;
  const value = literal.includes("@") ? normalizeRecipientAddress(literal) : normalizeEmailDomain(literal);
  if (!value) return undefined;
  return {
    value,
    senderType: value.includes("@") ? "exact_sender" as const : "visible_domain_family" as const,
    recipientType: value.includes("@") ? "exact_recipient" as const : "recipient_domain" as const
  };
}
/** The nearest directional cue distinguishes recipients from senders and content. */
export function hasRecipientContext(definition: string, value: string) {
  return hasDirectionalContext(definition, value, "recipient");
}
export function hasSenderContext(definition: string, value: string) {
  return hasDirectionalContext(definition, value, "sender");
}
function hasDirectionalContext(definition: string, value: string, direction: "recipient" | "sender") {
  const text = definition.toLowerCase();
  let start = 0;
  while (start < text.length) {
    const index = text.indexOf(value.toLowerCase(), start);
    if (index < 0) break;
    const prefix = text.slice(Math.max(0, index - 180), index).split(/[\n;]/).at(-1) ?? "";
    if (new RegExp(String.raw`${BIDIRECTIONAL_CUE}\s+(?:the\s+)?(?:domain\s+)?$`, "i").test(prefix)) return true;
    const cues = [...prefix.matchAll(/\b(?:(?:sent|addressed|delivered)\s+to|recipients?|to|cc|bcc|from|senders?|sent\s+by|mention(?:s|ing)?|subject|body)\b/g)];
    const cue = cues.at(-1)?.[0];
    if (cue && (direction === "recipient"
      ? /^(?:(?:sent|addressed|delivered)\s+to|recipients?|to|cc|bcc)$/.test(cue)
      : /^(?:from|senders?|sent\s+by)$/.test(cue))) return true;
    start = index + value.length;
  }
  return false;
}
export function recipientContextLiterals(definition: string) {
  const addresses = [...new Set(definition.match(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,63}\b/gi) ?? [])]
    .filter(value => hasRecipientContext(definition, value)).map(value => value.toLowerCase());
  const domains = [...definition.matchAll(/(?:^|[^@a-z0-9.-])([a-z0-9](?:[a-z0-9-]{0,62}\.)+[a-z]{2,63})\b/gi)]
    .map(match => match[1].toLowerCase()).filter(value => hasRecipientContext(definition, value));
  return { addresses: [...new Set(addresses)], domains: [...new Set(domains)] };
}
