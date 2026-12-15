import { matchesNotificationPattern } from "./email-notification-pattern";
import { normalizeEmailDomain as normalizeDomain } from "./email-domain";
import type { EmailTriageRuleMatchType, EmailTriageUserLockedField, InboundEmailEvent } from "@/lib/types";
import type { EmailMessageTriageRow, SupabaseLike } from "./email-triage-types";
/** Text searched by explicit rules, with HTML markup removed. */
export function ruleSearchTextForMessage(
  message: Pick<EmailMessageTriageRow, "subject" | "text_body" | "html_body">,
  matchType: "subject_contains" | "text_contains",
) {
  return normalizeRuleSearchText(matchType === "subject_contains"
    ? message.subject
    : [message.subject, message.text_body, message.html_body].join(" "));
}
export function normalizeRuleSearchText(value: string) {
  return value
    .replace(/<style[\s\S]*?<\/style\b[^>]*>/gi, " ")
    .replace(/<script[\s\S]*?<\/script\b[^>]*>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(?:nbsp|amp|lt|gt|quot|#8202|#x200b);/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}
export function hasAuthenticatedSender(
  message: Pick<
    EmailMessageTriageRow,
    "dkim_domain" | "spf_result" | "dmarc_result"
  >,
) {
  return Boolean(
    normalizeDomain(message.dkim_domain) ||
    message.spf_result === "pass" ||
    message.dmarc_result === "pass",
  );
}
export function normalizeAddress(value?: string | null) {
  if (!value) return undefined;
  const angle = /<([^>]+)>/.exec(value)?.[1] ?? value;
  const normalized = angle
    .trim()
    .replace(/^mailto:/i, "")
    .toLowerCase();
  return normalized.includes("@") ? normalized : undefined;
}
export function domainFromAddress(value?: string | null) {
  const address = normalizeAddress(value);
  return address?.split("@")[1];
}
export function matchValueForMessage(
  message: EmailMessageTriageRow | null,
  matchType: EmailTriageRuleMatchType,
) {
  if (!message) return undefined;
  if (matchType === "exact_sender") {
    return message.normalized_from_email || normalizeAddress(message.sender);
  }
  if (matchType === "list_id") {
    return message.list_id?.trim().toLowerCase() || undefined;
  }
  if (matchType === "subject_contains" || matchType === "text_contains") {
    return ruleSearchTextForMessage(message, matchType);
  }
  if (matchType === "authenticated_sender") {
    if (!hasAuthenticatedSender(message)) return undefined;
    return message.normalized_from_email || normalizeAddress(message.sender);
  }
  // The rule-set-only types have no single value; literalConditionHolds compares them.
  if (matchType !== "authenticated_domain") return undefined;
  if (!hasAuthenticatedSender(message)) return undefined;
  return (
    normalizeDomain(message.dkim_domain) ||
    domainFromAddress(message.return_path) ||
    domainFromAddress(message.normalized_from_email)
  );
}
function domainInFamily(domain: string | undefined, expected: string) {
  return Boolean(domain && (domain === expected || domain.endsWith(`.${expected}`)));
}
function senderDisplayName(sender: string) {
  const angle = sender.indexOf("<");
  return (angle > 0 ? sender.slice(0, angle) : "").replace(/["']/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
}
/** An image shown inside the message (a signature logo, newsletter art), not a file sent along. */
function isEmbeddedImage(item: unknown) {
  if (!item || typeof item !== "object") return false;
  const { contentType, contentId, disposition } = item as { contentType?: unknown; contentId?: unknown; disposition?: unknown };
  if (typeof contentType !== "string" || !contentType.toLowerCase().startsWith("image/")) return false;
  return (typeof contentId === "string" && contentId.trim() !== "") ||
    (typeof disposition === "string" && /^\s*inline\b/i.test(disposition));
}
function hasAttachments(value: unknown) {
  return Array.isArray(value) && value.some(item => !isEmbeddedImage(item));
}
/**
 * Whether one rule condition holds for a message, before negation. Meaning conditions are never
 * literal and return false here. Values are compared in the normalized form the rule stores.
 */
export function literalConditionHolds(
  message: EmailMessageTriageRow,
  condition: { matchType: EmailTriageRuleMatchType; matchValue: string },
) {
  const value = normalizeRuleMatchValue(condition.matchType, condition.matchValue);
  if (!value) return false;
  switch (condition.matchType) {
    case "notification_pattern":
      return matchesNotificationPattern(message, value);
    case "semantic_matches":
      return false;
    case "sender_domain":
      return domainInFamily(domainFromAddress(message.normalized_from_email) ?? domainFromAddress(message.sender), value);
    case "recipient": {
      const addresses = [...(message.recipients ?? []), ...(message.cc ?? [])].map(normalizeAddress).filter((item): item is string => Boolean(item));
      return value.includes("@")
        ? addresses.includes(value)
        : addresses.some((address) => domainInFamily(address.split("@")[1], value));
    }
    case "account":
      return Boolean(message.account_id && message.account_id.toLowerCase() === value);
    case "sender_name_contains":
      return senderDisplayName(message.sender ?? "").includes(value);
    case "has_attachment":
      return hasAttachments(message.attachment_summaries);
    default: {
      const matchValue = matchValueForMessage(message, condition.matchType);
      return Boolean(matchValue && ruleMatchesMessageValue({ match_type: condition.matchType, match_value: value }, { matchType: condition.matchType, matchValue }));
    }
  }
}
/** A rule-set condition, with "Except when" conditions inverted. */
export function conditionMatchesMessage(
  message: EmailMessageTriageRow,
  condition: { matchType: EmailTriageRuleMatchType; matchValue: string; negated?: boolean },
) {
  const holds = literalConditionHolds(message, condition);
  return condition.negated ? !holds : holds;
}
export function ruleMatchesMessageValue(
  rule: { match_type: EmailTriageRuleMatchType; match_value: string },
  match: { matchType: EmailTriageRuleMatchType; matchValue: string },
) {
  if (rule.match_type !== match.matchType) return false;
  if (
    rule.match_type === "subject_contains" ||
    rule.match_type === "text_contains"
  ) {
    return match.matchValue.includes(rule.match_value);
  }
  return match.matchValue === rule.match_value;
}
export function normalizeRuleMatchValue(
  matchType: EmailTriageRuleMatchType,
  value: string,
) {
  if (matchType === "semantic_matches") return value.trim().slice(0, 300);
  if (matchType === "subject_contains" || matchType === "text_contains") {
    return normalizeRuleSearchText(value).slice(0, 300);
  }
  if (matchType === "authenticated_domain" || matchType === "sender_domain") {
    return normalizeDomain(value.trim().replace(/^@/, "")) ?? value.trim().toLowerCase();
  }
  if (matchType === "recipient") {
    const trimmed = value.trim().toLowerCase().replace(/^@/, "");
    return trimmed.includes("@") ? normalizeAddress(trimmed) ?? trimmed : normalizeDomain(trimmed) ?? trimmed;
  }
  if (matchType === "sender_name_contains") return value.replace(/["']/g, " ").replace(/\s+/g, " ").trim().toLowerCase().slice(0, 300);
  if (matchType === "has_attachment") return "yes";
  return value.trim().toLowerCase();
}
export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
export function uniqueStringArray(values: unknown[]) {
  return Array.from(
    new Set(values.filter((id): id is string => typeof id === "string")),
  );
}
export function messageRowToInboundEmailEvent(
  row: EmailMessageTriageRow,
  userId: string,
): InboundEmailEvent {
  return {
    userId,
    provider: row.provider ?? undefined,
    resendEmailId: "",
    routeKey: row.route_key ?? "",
    from: row.sender,
    to: row.recipients ?? [],
    cc: row.cc ?? [],
    bcc: row.bcc ?? [],
    subject: row.subject,
    text: row.text_body ?? "",
    html: row.html_body ?? undefined,
    messageId: row.message_id,
    references: row.references_header ?? [],
    inReplyTo: row.in_reply_to ?? undefined,
    receivedAt: row.received_at,
    attachments: Array.isArray(row.attachment_summaries)
      ? row.attachment_summaries
      : [],
    verificationMatched: Boolean(row.verification_matched),
    normalizedFromEmail: row.normalized_from_email ?? undefined,
    returnPath: row.return_path ?? undefined,
    dkimDomain: row.dkim_domain ?? undefined,
    spfResult: row.spf_result ?? undefined,
    dmarcResult: row.dmarc_result ?? undefined,
    listId: row.list_id ?? undefined,
    listUnsubscribe: row.list_unsubscribe ?? undefined,
    gmailLabels: row.gmail_labels ?? undefined,
    direction: row.direction ?? undefined,
    bulkIndicators: Array.isArray(row.bulk_indicators)
      ? row.bulk_indicators
      : [],
    forwardingSource:
      row.forwarding_source === "automatic_forward" ||
      row.forwarding_source === "manual_forward" ||
      row.forwarding_source === "direct" ||
      row.forwarding_source === "unknown"
        ? row.forwarding_source
        : "unknown",
  };
}
export function emailLabelIntentMessageFromRow(row: EmailMessageTriageRow) {
  return {
    sender: row.sender,
    recipients: row.recipients,
    cc: row.cc,
    bcc: row.bcc,
    subject: row.subject,
    text: row.text_body,
    normalizedFromEmail: row.normalized_from_email,
    returnPath: row.return_path,
    dkimDomain: row.dkim_domain,
    spfResult: row.spf_result,
    dmarcResult: row.dmarc_result,
    listId: row.list_id,
  };
}
export function normalizeLockedFields(
  values?: string[] | null,
): EmailTriageUserLockedField[] {
  const allowed = new Set([
    "queue",
    "priority",
    "disposition",
    "flags",
    "due_at",
    "labels",
  ]);
  return Array.from(
    new Set(
      (values ?? []).filter((value): value is EmailTriageUserLockedField =>
        allowed.has(value),
      ),
    ),
  );
}
/**
 * True when an incoming message was sent by one of the user's own connected accounts to at least
 * one external recipient (e.g., cross-account CC/reply arriving as an inbound copy). Self-only notes
 * sent exclusively to the user's own addresses remain false so they still triage normally.
 */
export async function isOwnSentCrossAccountCopy(
  userId: string,
  message: {
    sender: string;
    normalized_from_email?: string | null;
    recipients?: string[] | null;
    cc?: string[] | null;
    triage_user_locked_fields?: string[] | null;
    matched_rule_id?: string | null;
    matched_organization_rule_id?: string | null;
  },
  db: Pick<SupabaseLike, "from">,
): Promise<boolean> {
  if (
    message.triage_user_locked_fields?.some((field) => field === "queue" || field === "disposition") ||
    message.matched_rule_id ||
    message.matched_organization_rule_id
  ) {
    return false;
  }
  const senderEmail = message.normalized_from_email?.trim().toLowerCase() || normalizeAddress(message.sender);
  if (!senderEmail) return false;
  try {
    const query = db.from("email_accounts").select("email").eq("user_id", userId);
    if (!query || typeof (query as PromiseLike<unknown>).then !== "function") return false;
    const result = await query;
    const rows = Array.isArray(result?.data) ? result.data : [];
    if (result?.error || !rows.length) return false;
    const ownAddresses = new Set(
      rows
        .map((row) => normalizeAddress(String((row as { email?: unknown })?.email ?? "")))
        .filter((address): address is string => Boolean(address)),
    );
    if (!ownAddresses.has(senderEmail)) return false;
    const recipientAddresses = [...(message.recipients ?? []), ...(message.cc ?? [])]
      .map((entry) => normalizeAddress(entry))
      .filter((address): address is string => Boolean(address));
    return recipientAddresses.some((address) => !ownAddresses.has(address));
  } catch {
    return false;
  }
}
