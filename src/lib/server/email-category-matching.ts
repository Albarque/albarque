import type { EmailLabelSummary } from "@/lib/email-types";
import { normalizeEmailDomain as normalizeDomain } from "./email-domain";
import { domainFromAddress } from "./email-triage-message";
import type { CompiledEmailLabelPolicy, EmailLabelPolicyMessage } from "./email-triage-types";
const labelPolicyStopWords = new Set([
  "the",
  "a",
  "an",
  "and",
  "or",
  "but",
  "if",
  "then",
  "else",
  "when",
  "where",
  "why",
  "how",
  "what",
  "who",
  "which",
  "this",
  "that",
  "these",
  "those",
  "is",
  "are",
  "was",
  "were",
  "be",
  "been",
  "being",
  "have",
  "has",
  "had",
  "do",
  "does",
  "did",
  "will",
  "would",
  "could",
  "should",
  "may",
  "might",
  "can",
  "must",
  "shall",
  "to",
  "of",
  "in",
  "on",
  "at",
  "by",
  "for",
  "with",
  "from",
  "as",
  "into",
  "through",
  "during",
  "before",
  "after",
  "above",
  "below",
  "between",
  "under",
  "again",
  "further",
  "once",
  "here",
  "there",
  "all",
  "any",
  "both",
  "each",
  "few",
  "more",
  "most",
  "other",
  "some",
  "such",
  "no",
  "nor",
  "not",
  "only",
  "own",
  "same",
  "so",
  "than",
  "too",
  "very",
  "just",
  "also",
  "email",
  "emails",
  "mail",
  "message",
  "messages",
  "sender",
  "senders",
  "address",
  "addresses",
  "include",
  "includes",
  "including",
  "exclude",
  "excludes",
  "excluding",
]);
const labelPolicyDomainPattern =
  /\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}\b/gi;
function extractLabelPolicyDomains(text: string) {
  return Array.from(
    new Set(
      (text.match(labelPolicyDomainPattern) ?? [])
        .map((match) => normalizeDomain(match))
        .filter((domain): domain is string => Boolean(domain)),
    ),
  );
}
function removeLabelPolicyDomains(text: string) {
  return text.replace(labelPolicyDomainPattern, " ");
}
function extractLabelPolicyPhrases(text: string): string[][] {
  const delimiters = /[,;\.\n]+/;
  return text
    .split(delimiters)
    .map((phrase) => phrase.trim().toLowerCase())
    .filter((phrase) => phrase.length > 0)
    .map((phrase) =>
      phrase
        .split(/\s+/)
        .map((word) => word.replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, ""))
        .filter((word) => word.length > 2 && !labelPolicyStopWords.has(word)),
    )
    .filter((words) => words.length > 0);
}
function phraseMatches(text: string, phrase: string[]) {
  const searchable = ` ${text.toLowerCase()} `;
  return phrase.some((word) => searchable.includes(` ${word} `));
}
export function compileEmailLabelPolicy(
  label: EmailLabelSummary,
): CompiledEmailLabelPolicy {
  const positiveDomains = extractLabelPolicyDomains(label.routingInstructions);
  const negativeDomains = extractLabelPolicyDomains(label.counterexamples);
  return {
    positiveDomains,
    negativeDomains,
    positivePhrases: extractLabelPolicyPhrases(
      removeLabelPolicyDomains(label.routingInstructions),
    ),
    negativePhrases: extractLabelPolicyPhrases(
      removeLabelPolicyDomains(label.counterexamples),
    ),
    matchingBasis:
      positiveDomains.length > 0
        ? { kind: "sender_domain_family", domains: positiveDomains }
        : { kind: "semantic_policy" },
  };
}
function visibleSenderDomainForMessage(message: EmailLabelPolicyMessage) {
  return (
    domainFromAddress(message.normalized_from_email) ||
    domainFromAddress(message.sender)
  );
}
function domainMatchesFamily(candidate: string | undefined, expected: string) {
  return Boolean(
    candidate && (candidate === expected || candidate.endsWith(`.${expected}`)),
  );
}
export function compiledDomainPolicyMatch(
  policy: CompiledEmailLabelPolicy,
  message: EmailLabelPolicyMessage,
) {
  const senderDomain = visibleSenderDomainForMessage(message);
  const excluded = policy.negativeDomains.some((domain) =>
    domainMatchesFamily(senderDomain, domain),
  );
  const matched = policy.positiveDomains.some((domain) =>
    domainMatchesFamily(senderDomain, domain),
  );
  return { senderDomain, excluded, matched };
}
export function evaluateCompiledLabelPolicyMatch(
  label: EmailLabelSummary,
  policy: CompiledEmailLabelPolicy,
  message: EmailLabelPolicyMessage,
): { matched: boolean; confidence: number; reason: string } {
  const text = `${message.sender} ${message.subject} ${message.text_body ?? ""} ${message.html_body ?? ""}`;
  const domainMatch = compiledDomainPolicyMatch(policy, message);
  const excludedByKeywords = policy.negativePhrases.some((phrase) =>
    phraseMatches(text, phrase),
  );

  if (domainMatch.excluded || excludedByKeywords) {
    return {
      matched: false,
      confidence: 0,
      reason: `Excluded by ${label.name} counterexamples.`,
    };
  }

  if (policy.positiveDomains.length > 0) {
    if (!domainMatch.senderDomain) {
      return {
        matched: false,
        confidence: 0,
        reason: `No visible sender domain was available for ${label.name}.`,
      };
    }
    if (!domainMatch.matched) {
      return {
        matched: false,
        confidence: 0,
        reason: `Visible sender domain did not match ${label.name}.`,
      };
    }
    return {
      matched: true,
      confidence: 1,
      reason: `Matched ${label.name} visible sender domain.`,
    };
  }

  const matched = policy.positivePhrases.some((phrase) =>
    phraseMatches(text, phrase),
  );
  if (!matched) {
    return {
      matched: false,
      confidence: 0,
      reason: `No ${label.name} policy keywords matched.`,
    };
  }

  return {
    matched: true,
    confidence: 1,
    reason: `Matched ${label.name} policy keywords.`,
  };
}
