import { comparableEmailText, conversationBody } from "./email-conversation-display";
import { displayEmailSegments } from "./email-conversation-segments";
export { displayEmailSegments } from "./email-conversation-segments";
import type { EmailConversationMessage } from "./types";
export const headerId = (value?: string | null) =>
  (value ?? "").trim().replace(/^<|>$/g, "");
export function emailPeople(values: string[]) {
  const raw = values.join(", ");
  const people = Array.from(
    raw.matchAll(
      /(?:"([^"]*)"|([^,;<]*?))\s*<([^<>\s]+@[^<>\s]+)>|([\w.!#$%&'*+\/=?^`{|}~-]+@[\w.-]+)/g,
    ),
  ).map((m) => ({
    email: (m[3] || m[4]).toLowerCase(),
    label: (m[1] || m[2] || m[3] || m[4]).trim().replace(/^\s*[,;]\s*/, ""),
  }));
  return people.filter(
    (p, i) => people.findIndex((q) => q.email === p.email) === i,
  );
}
const bodyKey = comparableEmailText;
/**
 * Quoted headers are often rounded to the minute or rendered in another time
 * zone label, so a quoted turn matches its saved source within two minutes.
 */
const QUOTED_TIME_TOLERANCE_MS = 2 * 60 * 1000;
export function sameQuotedMoment(quoted: string, stored: string) {
  const a = Date.parse(quoted), b = Date.parse(stored);
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= QUOTED_TIME_TOLERANCE_MS;
}
/**
 * Clients trim signatures or trailing lines when quoting. Treat a long shared
 * prefix covering most of the longer text as the same body.
 */
export function sameQuotedBody(stored: string, quoted: string) {
  if (stored === quoted) return true;
  const [shorter, longer] = stored.length <= quoted.length ? [stored, quoted] : [quoted, stored];
  return shorter.length >= 60 && longer.startsWith(shorter) && shorter.length / longer.length >= 0.8;
}
const shadowSyncAddress = /@shadow\.outlook\.com$/i;
const hasAuthoredCurrentBody = (m: EmailConversationMessage) =>
  Boolean(m.attachments?.length || /<(?:img|video|audio|svg)\b/i.test(m.bodyHtml ?? "") ||

    bodyKey(
      displayEmailSegments(m.bodyText).find((s) => s.id === "current")?.bodyText ?? "",
    ),
  );
/** Keep unique rich resources when preferring a saved source over its quote. */
function retainQuotedPresentation(existing: EmailConversationMessage, html: string | undefined, parseHtml: boolean) {
  if (!html) return;
  const resources = (value: string) => new Set(Array.from(value.matchAll(/\b(?:href|src)=["']([^"']+)["']/gi), m => m[1]));
  const current = conversationBody(existing, parseHtml);
  const previous = resources(current.html ?? "");
  const incoming = resources(html);
  if (current.html && [...incoming].every(url => previous.has(url))) return;
  // Only enrich a display clone when its existing resources and history are safe.
  if (current.quotes.length || ![...previous].every(url => incoming.has(url))) return;
  existing.bodyHtml = html;
}
const forwardSubject = /^(?:fw|fwd)\s*[:：]\s*/i;
function forwardedHeader(header = "") {
  const subject = header.match(/^[ \t>]*Subject:[ \t]*(.+)$/im)?.[1];
  const to = header.match(/^[ \t>]*To:[ \t]*(.+)$/im)?.[1];
  return subject && forwardSubject.test(subject) && to && emailPeople([to]).length ? { subject, to } : undefined;
}
function parseQuotedHeaderMeta(headerText?: string) {
  if (!headerText) return { toEmails: [] as string[], ccEmails: undefined, subject: undefined };
  const cleanField = (line?: string) => line?.replace(/^\*+|\*+$/g, "").trim();
  const toLine = cleanField(headerText.match(/^[ \t>]*\*?To\*?:[ \t]*(.+)$/im)?.[1]);
  const ccLine = cleanField(headerText.match(/^[ \t>]*\*?Cc\*?:[ \t]*(.+)$/im)?.[1]);
  const subjectLine = cleanField(headerText.match(/^[ \t>]*\*?Subject\*?:[ \t]*(.+)$/im)?.[1]);
  const formatRecipients = (line?: string) =>
    line
      ? emailPeople([line.replace(/\*+|(?<![A-Za-z0-9.+-])_+|_+(?![A-Za-z0-9.+-])/g, "")])
          .map((p) => (p.label === p.email ? p.email : `${p.label} <${p.email}>`))
      : [];
  const toEmails = formatRecipients(toLine);
  const ccEmails = formatRecipients(ccLine);
  return {
    toEmails,
    ccEmails: ccEmails.length ? ccEmails : undefined,
    subject: subjectLine || undefined,
  };
}
function parseDateLabelMs(dateLabel?: string): number {
  if (!dateLabel) return NaN;
  const cleaned = dateLabel
    .replace(/[（(](?:月|火|水|木|金|土|日)[）)]/g, " ")
    .replace(/\bat\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  const direct = Date.parse(cleaned);
  if (Number.isFinite(direct)) return direct;
  const cjk = cleaned.match(
    /(\d{4})年(\d{1,2})月(\d{1,2})日.*?(\d{1,2}):(\d{2})(?::(\d{2}))?/,
  );
  if (cjk) {
    return new Date(
      Number(cjk[1]),
      Number(cjk[2]) - 1,
      Number(cjk[3]),
      Number(cjk[4]),
      Number(cjk[5]),
      Number(cjk[6] ?? 0),
    ).getTime();
  }
  return NaN;
}
function sameQuotedDate(quote: EmailConversationMessage, segment: { occurredAt?: string; dateLabel?: string }) {
  if (quote.occurredAt && segment.occurredAt) {
    const minute = (value: string) => Math.floor(Date.parse(value) / 60_000);
    return minute(quote.occurredAt) === minute(segment.occurredAt);
  }
  if (quote.dateLabel === segment.dateLabel) return true;
  const wallTime = (label?: string) => parseDateLabelMs(label?.replace(/\s*(?:UTC|GMT|[ECMP][SD]T|JST|[+-]\d{2}:?\d{2}|(?<=\d)Z)\s*$/i, ""));
  return wallTime(quote.dateLabel) === wallTime(segment.dateLabel);
}
// A sent draft and its saved outgoing message can have different Message-IDs.
// Resolve the explicit link again after paging, before expanding quoted history.
export function withoutSentDraftCopies(items: EmailConversationMessage[]) {
  const saved = new Set(items.flatMap(m =>
    m.source === "stored" && m.kind === "sent" && m.outgoingDraftId ? [m.outgoingDraftId] : [],
  ));
  return items.filter(m => m.source !== "stored" || m.kind !== "sent" || !saved.has(m.id));
}
export function conversationMessages(
  items: EmailConversationMessage[],
  selectedMessageId?: string,
  parseHtml = false,
) {
  const pickPreferredHeaderWinner = (matches: EmailConversationMessage[]) =>
    matches.find((q) => q.id === selectedMessageId) ??
    matches.find((q) => !shadowSyncAddress.test(q.fromEmail) && hasAuthoredCurrentBody(q)) ??
    matches.find((q) => !shadowSyncAddress.test(q.fromEmail)) ??
    matches.find((q) => hasAuthoredCurrentBody(q)) ??
    matches[0];

  const unique = Array.from(
    new Map(withoutSentDraftCopies(items).map((m) => [m.id, { ...m }])).values(),
  ).filter(
    (m, _i, all) =>
      !m.messageHeaderId ||
      pickPreferredHeaderWinner(
        all.filter((q) => q.messageHeaderId && headerId(q.messageHeaderId) === headerId(m.messageHeaderId)),
      )?.id === m.id,
  );
  const stored = unique.filter(
    (m) =>
      m.source !== "quoted" &&
      (m.id === selectedMessageId || !shadowSyncAddress.test(m.fromEmail) || hasAuthoredCurrentBody(m)),
  );
  const bodyById = new Map<string, ReturnType<typeof conversationBody>>();
  const candidateKeysById = new Map<string, { display: string; current: string }>();
  const getStoredBody = (m: EmailConversationMessage) => {
    let cached = bodyById.get(m.id);
    if (!cached) {
      cached = conversationBody(m, parseHtml);
      bodyById.set(m.id, cached);
    }
    return cached;
  };
  const getCandidateKeys = (m: EmailConversationMessage) => {
    let cached = candidateKeysById.get(m.id);
    if (!cached) {
      cached = {
        display: bodyKey(getStoredBody(m).text),
        current: bodyKey(
          displayEmailSegments(m.bodyText).find((part) => part.id === "current")?.bodyText ??
            m.bodyText,
        ),
      };
      candidateKeysById.set(m.id, cached);
    }
    return cached;
  };

  const quotes: EmailConversationMessage[] = [];
  for (const item of stored) {
    if (item.source === "draft") continue;
    const body = getStoredBody(item);
    const storedForward = item.source === "stored" && forwardSubject.test(item.subject);
    // Outlook HTML often leaves headers inline. Project explicit forwards from
    // the text while retaining the original rich body for reading.
    const excerpts = body.quotes.length ? body.quotes : displayEmailSegments(item.bodyText)
      .filter(s => s.id !== "current" && s.fromEmail && s.dateLabel && (storedForward || forwardedHeader(s.headerText)))
      .map(s => ({ ...s, bodyHtml: undefined }));
    for (const s of excerpts) {
      const forward = s.fromEmail && s.dateLabel ? forwardedHeader(s.headerText) : undefined;
      const explicitForward = Boolean(
        forward ||
        /forwarded message|転送されたメッセージ|转发的邮件/i.test(s.headerText ?? ""),
      );
      if (s === body.quotes[0] && s.fromEmail && !explicitForward && !storedForward) {
        item.hasQuotedReply = true;
      }
      const meta = parseQuotedHeaderMeta(s.headerText);
      const email = (s.fromEmail ?? "").toLowerCase();
      const label = (s.fromLabel ?? "").trim().toLowerCase();
      const targetBody = bodyKey(s.bodyText);
      const candidates = stored.filter(
        (m) => {
          if (
            m.source !== "stored" || m.id === item.id ||
            (email.length > 0
              ? m.fromEmail.toLowerCase() !== email
              : !(label.length > 0 && m.fromLabel.trim().toLowerCase() === label)) ||
            (s.occurredAt && !sameQuotedMoment(s.occurredAt, m.occurredAt)) ||
            (forward && bodyKey(forward.subject.replace(forwardSubject, "")) !== bodyKey(m.subject.replace(forwardSubject, "")))
          ) {
            return false;
          }
          const keys = getCandidateKeys(m);
          return sameQuotedBody(keys.display, targetBody) || sameQuotedBody(keys.current, targetBody);
        },
      );
      const parentId = candidates.length > 1 ? conversationParent(item, stored) : undefined;
      const existing = candidates.length === 1 ? candidates[0] : candidates.find(m => m.id === parentId);
      if (existing && storedForward) {
        item.quotedMessageIds = [...new Set([...(item.quotedMessageIds ?? []), existing.id])];
      }
      if (existing) {
        if (getCandidateKeys(existing).current === targetBody) retainQuotedPresentation(existing, s.bodyHtml, parseHtml);
        if (existing.fromLabel === existing.fromEmail && s.fromLabel)
          existing.fromLabel = s.fromLabel;
        continue;
      }
      const resolvedTo = meta.toEmails.length ? meta.toEmails : forward ? [forward.to] : [];
      const resolvedSubject = meta.subject ?? forward?.subject ?? item.subject;
      const duplicate = quotes.find(
          (q) =>
            (email
              ? q.fromEmail.toLowerCase() === email
              : !!s.fromLabel && !q.fromEmail && q.fromLabel === s.fromLabel) &&
            sameQuotedBody(bodyKey(q.bodyText), targetBody) && sameQuotedDate(q, s),
        );
      if (duplicate) {
        if (bodyKey(duplicate.bodyText) === targetBody) retainQuotedPresentation(duplicate, s.bodyHtml, parseHtml);
        if (!duplicate.toEmails.length && resolvedTo.length) {
          duplicate.toEmails = resolvedTo;
          duplicate.subject = resolvedSubject;
        }
        duplicate.ccEmails ??= meta.ccEmails;
        if (explicitForward && !duplicate.quotedForward) {
          duplicate.quotedForward = true;
          duplicate.quotedInId = item.id;
        }
        duplicate.quotedInIds = [...new Set([...(duplicate.quotedInIds ?? []), item.id])];
        continue;
      }
      quotes.push({
        id: `quote:${item.id}:${s.id}`,
        kind: "inbound",
        source: "quoted",
        quotedInId: item.id,
        quotedInIds: [item.id],
        ...(explicitForward ? { quotedForward: true } : {}),
        fromLabel: s.fromLabel || s.fromEmail || "",
        fromEmail: s.fromEmail || "",
        toEmails: resolvedTo,
        ...(meta.ccEmails ? { ccEmails: meta.ccEmails } : {}),
        subject: resolvedSubject,
        bodyText: s.bodyText,
        bodyHtml: s.bodyHtml,
        occurredAt: s.occurredAt || "",
        dateLabel: s.dateLabel,
      });
    }
  }
  const names = new Map(
    stored
      .filter((m) => m.fromLabel && m.fromLabel !== m.fromEmail)
      .map((m) => [m.fromEmail.toLowerCase(), m.fromLabel]),
  );
  for (const m of stored)
    if (m.fromLabel === m.fromEmail && names.has(m.fromEmail.toLowerCase()))
      m.fromLabel = names.get(m.fromEmail.toLowerCase())!;
  return [...stored, ...quotes].sort((a, b) => {
    const ta = Date.parse(a.occurredAt),
      tb = Date.parse(b.occurredAt);
    if (Number.isFinite(ta) && Number.isFinite(tb))
      return ta - tb || a.id.localeCompare(b.id);
    if (a.source === "quoted" && b.source !== "quoted") return -1;
    if (b.source === "quoted" && a.source !== "quoted") return 1;
    return b.id.localeCompare(a.id, undefined, { numeric: true });
  });
}
export function conversationParent(
  item: EmailConversationMessage,
  all: EmailConversationMessage[],
) {
  if (item.source !== "stored") return undefined;
  const parent = headerId(item.inReplyTo) || headerId(item.references?.at(-1));
  return parent
    ? all.find(
        (m) =>
          m.source === "stored" &&
          m.id !== item.id &&
          headerId(m.messageHeaderId) === parent,
      )?.id
    : undefined;
}
export function conversationReplies(
  ancestor: EmailConversationMessage,
  email: string,
  all: EmailConversationMessage[],
) {
  return all.filter((m) => {
    if (
      m.id === ancestor.id ||
      m.source !== "stored" ||
      m.kind === "draft" ||
      m.fromEmail.toLowerCase() !== email.toLowerCase()
    )
      return false;
    if (
      ancestor.messageHeaderId &&
      m.references?.some(
        (ref) => headerId(ref) === headerId(ancestor.messageHeaderId),
      )
    )
      return true;
    const seen = new Set<string>();
    let parent = conversationParent(m, all);
    while (parent && !seen.has(parent)) {
      if (parent === ancestor.id) return true;
      seen.add(parent);
      const item = all.find((s) => s.id === parent);
      parent = item ? conversationParent(item, all) : undefined;
    }
    return false;
  });
}
/** Anchor is always the clicked source, independent of graph/expansion state.
 * Places stored and extracted quoted turns into one unified chronological
 * timeline (`earlier` / `later`), using quoted timestamps clamped by host order.
 */
export function conversationTimeline(
  messages: EmailConversationMessage[],
  selectedMessageId: string,
) {
  const anchor = messages.find((m) => m.id === selectedMessageId);
  const anchorTime = Date.parse(anchor?.occurredAt ?? "");
  const effectiveTimes = new Map<string, number>();

  for (const m of messages) {
    if (m.source !== "quoted") {
      effectiveTimes.set(m.id, Date.parse(m.occurredAt));
    }
  }

  const byId = new Map(messages.map((m) => [m.id, m]));
  const quoteSegOrder = (id: string) => {
    const match = id.match(/:(?:quoted|segment)-(\d+)$/);
    return match ? Number(match[1]) : 1;
  };
  const quotesByHost = new Map<string, EmailConversationMessage[]>();
  const unhostedQuotes: EmailConversationMessage[] = [];
  for (const m of messages) {
    if (m.source !== "quoted") continue;
    if (m.quotedInId && byId.has(m.quotedInId)) {
      const list = quotesByHost.get(m.quotedInId) ?? [];
      list.push(m);
      quotesByHost.set(m.quotedInId, list);
    } else {
      unhostedQuotes.push(m);
    }
  }

  for (const [hostId, list] of quotesByHost) {
    list.sort((a, b) => quoteSegOrder(a.id) - quoteSegOrder(b.id));
    let upperBound = effectiveTimes.get(hostId) ?? NaN;
    for (const q of list) {
      const raw = Number.isFinite(Date.parse(q.occurredAt))
        ? Date.parse(q.occurredAt)
        : parseDateLabelMs(q.dateLabel);
      let eff = raw;
      if (Number.isFinite(upperBound)) {
        eff = Number.isFinite(raw) && raw < upperBound ? raw : upperBound - 1000;
        upperBound = eff;
      }
      effectiveTimes.set(q.id, eff);
    }
  }

  for (const q of unhostedQuotes) {
    const raw = Number.isFinite(Date.parse(q.occurredAt))
      ? Date.parse(q.occurredAt)
      : parseDateLabelMs(q.dateLabel);
    effectiveTimes.set(q.id, raw);
  }

  const earlier: EmailConversationMessage[] = [];
  const later: EmailConversationMessage[] = [];
  const undated: EmailConversationMessage[] = [];
  const quotes: EmailConversationMessage[] = [];
  const drafts: EmailConversationMessage[] = [];
  for (const m of messages) {
    if (m.id === anchor?.id) continue;
    if (m.source === "draft") drafts.push(m);
    else {
      const time = effectiveTimes.get(m.id) ?? NaN;
      if (!Number.isFinite(time) || !Number.isFinite(anchorTime)) undated.push(m);
      else if (time > anchorTime) later.push(m);
      else earlier.push(m);
    }
  }
  const newestFirst = (a: EmailConversationMessage, b: EmailConversationMessage) =>
    (effectiveTimes.get(b.id) ?? 0) - (effectiveTimes.get(a.id) ?? 0) ||
    a.id.localeCompare(b.id);
  earlier.sort(newestFirst);
  later.sort(newestFirst);
  return { anchor, earlier, later, undated, quotes, drafts };
}
export type ConversationMessageRelation = "reply" | "forward" | "topic" | "original";
export function conversationRelation(
  item: EmailConversationMessage,
  all: EmailConversationMessage[],
): ConversationMessageRelation {
  if (
    item.quotedForward ||
    forwardSubject.test(item.subject) ||
    Boolean(item.quotedMessageIds?.length)
  ) {
    return "forward";
  }
  if (
    item.relatedTopic &&
    !conversationParent(item, all) &&
    !/^re\s*[:：]/i.test(item.subject)
  ) {
    return "topic";
  }
  if (
    Boolean(conversationParent(item, all)) ||
    Boolean(item.inReplyTo) ||
    Boolean(item.references?.length) ||
    /^re\s*[:：]/i.test(item.subject) ||
    item.source === "quoted"
  ) {
    return "reply";
  }
  return "original";
}
export function conversationDepth(
  item: EmailConversationMessage,
  all: EmailConversationMessage[],
): number {
  if (item.source === "quoted") {
    const match = item.id.match(/:(?:quoted|segment)-(\d+)$/);
    const segIndex = match ? Number(match[1]) : 1;
    return Math.min(3, Math.max(1, segIndex));
  }
  const byId = new Map(all.map((m) => [m.id, m]));
  const seen = new Set<string>();
  let depth = 0;
  let parentId = conversationParent(item, all);
  while (parentId && !seen.has(parentId) && depth < 3) {
    seen.add(parentId);
    depth++;
    const parent = byId.get(parentId);
    parentId = parent ? conversationParent(parent, all) : undefined;
  }
  return depth;
}
