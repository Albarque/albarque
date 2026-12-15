import type { ChatMessage, InboxMessageListItem } from "./types";
/** Published prose is history. Lifecycle state affects actions, never visibility. */
export function isPublishedUpdate(message: ChatMessage) {
  return message.role === "assistant" && Boolean(message.proactive || message.updateFinding || message.calendarGap || message.recurringTaskMatches);
}
export function updateMessageParts(message: ChatMessage) {
  const finding = message.updateFinding ?? message.proactive?.highlight;
  if (!finding) return [{ text: message.body, placement: "summary" as const }];
  const seen = new Set<string>();
  return (["summary", "significance", "nextStep"] as const).flatMap(placement => {
    const text = finding[placement]?.trim();
    if (!text || seen.has(text)) return [];
    seen.add(text);
    return [{ text, placement }];
  });
}
/** Old findings may still carry an immediate confirmation request after the cited send. */
export function hideHistoricalFollowUp(message: ChatMessage, emails: InboxMessageListItem[]) {
  const finding = message.updateFinding;
  if (!finding?.nextStep || finding.sources.some(source => source.supportsFollowUp)) return false;
  const confirmation = /(?:follow[ -]?up|ask.{0,80}(?:confirm|receiv|accept)|confirm.{0,60}(?:recei|accept)|再度.{0,20}連絡|受領.{0,20}確認|跟进|确认.{0,20}(?:收到|收悉|接受))/iu;
  if (!confirmation.test(finding.nextStep)) return false;
  let sentAt = -Infinity, incomingAt = -Infinity;
  for (const source of finding.sources) {
    if (source.type !== "email" || !source.quotes?.some(quote => quote.trim().length >= 8 && source.body.includes(quote))) continue;
    const email = emails.find(email => email.id === source.id);
    const date = Date.parse(email?.receivedAt ?? source.receivedAt ?? source.body.match(/^received_at: (.+)$/m)?.[1] ?? "");
    if (!Number.isFinite(date)) continue;
    const direction = source.direction ?? source.body.match(/^direction: (outgoing|incoming)$/m)?.[1];
    if (direction === "outgoing") sentAt = Math.max(sentAt, date);
    else incomingAt = Math.max(incomingAt, date);
  }
  return Number.isFinite(sentAt) && Number.isFinite(incomingAt) && sentAt > incomingAt;
}
type Copy = (en: string, zh: string, ja: string) => string;
// A quote only supports a claim when it is substantial; shorter ones are context, not citation.
const substantialQuote = (quote: string) => quote.trim().length >= 8;
/**
 * The emails an Update cites as support, once each, for display. Strict: retrieval candidates stored
 * with a finding, and quotes too short to support anything, are context and are left out.
 */
export function sourcesForUpdate(message: ChatMessage, l: Copy) {
  const evidence = (message.proactive?.highlight?.evidence ?? []).filter(ref => substantialQuote(ref.quote));
  const cited = new Set(evidence.map(ref => ref.messageId));
  const scheduleSources = new Set((message.updateFinding?.scheduleRisks ?? []).flatMap(risk =>
    [risk.first, risk.second].filter(event => event.type === "email").map(event => `${event.id}:${event.version}`)));
  return [...new Map([
    ...(message.todayReview ? (message.citations ?? []).map(source => ({ id: source.id, title: source.label })) : []),
    ...(message.calendarGap ? [{ id: message.calendarGap.sourceId, title: message.calendarGap.sourceTitle || message.citations?.find(c => c.id === message.calendarGap!.sourceId)?.label || l("Original email", "原始邮件", "元のメール") }] : []),
    ...(message.proactive?.sourceMessageId && cited.has(message.proactive.sourceMessageId) ? [{ id: message.proactive.sourceMessageId, title: message.proactive.highlight?.sourceReferences?.find(s => s.messageId === message.proactive!.sourceMessageId)?.label ?? l("Original email", "原始邮件", "元のメール") }] : []),
    ...(message.proactive?.highlight?.sourceReferences ?? []).filter(s => cited.has(s.messageId)).map(s => ({ id: s.messageId, title: s.label })),
    // Stored packets contain retrieval candidates as well as cited support. Empty
    // quotes mean context only, including on already-published historical Updates.
    ...(message.updateFinding?.sources.filter(s => s.type === "email" && (scheduleSources.has(`${s.id}:${s.version}`) ||
      s.quotes?.some(quote => substantialQuote(quote) && s.body.includes(quote)))).map(s => ({ id: s.id, title: s.title })) ?? []),
  ].map(s => [s.id, s])).values()];
}
/**
 * Whether an Update cites any email at all. Deliberately more permissive than `sourcesForUpdate`: it
 * only decides whether offering to write an email is worth it, so any citation or quote counts.
 */
export function updateCitesEmail(message: ChatMessage | undefined) {
  return Boolean(message?.citations?.some(source => source.sourceType === "email") ||
    message?.updateFinding?.sources.some(source => source.type === "email" && source.quotes?.length) ||
    message?.proactive?.highlight?.evidence?.length);
}
export function updateMessageText(message: ChatMessage) {
  return updateMessageParts(message).map(part => part.text).join("\n\n");
}
export function orderedUpdates(messages: ChatMessage[]) {
  return messages.filter(isPublishedUpdate).sort((a, b) =>
    (b.createdAt ?? "").localeCompare(a.createdAt ?? "") || b.id.localeCompare(a.id));
}
