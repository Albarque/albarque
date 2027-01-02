import { conversationParent, displayEmailSegments } from "./email-conversation";
import { detectEmailLanguage } from "./email-language";
import { defaultUpdatesPreferences, matchesUpdateOutputLanguage, updatesOutputLanguage } from "./updates-policy";
import type { EmailConversationMessage } from "./types";
/** Reuse saved summaries; never infer facts from subject lines or quoted history. */
export function conversationCaption(message: EmailConversationMessage) {
  const savedSummary = message.summary?.trim();
  const current =
    displayEmailSegments(message.bodyText).find((s) => s.id === "current")
      ?.bodyText ?? message.bodyText;
  // A saved summary may be stale. Do not add an AM/PM period absent from this email.
  const body = current.normalize("NFKC").toLowerCase();
  const clocks = [
    ...(savedSummary ?? "")
      .normalize("NFKC")
      .matchAll(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/gi),
  ];
  const normalizeSubj = (v: string) =>
    v.replace(/^(?:(?:re|fw|fwd)\s*[:：]\s*)+/i, "").replace(/\s+/g, " ").trim().toLowerCase();
  const isSubjectEcho =
    !!savedSummary &&
    !!message.subject?.trim() &&
    (savedSummary.replace(/\s+/g, " ").trim().toLowerCase() ===
      message.subject.replace(/\s+/g, " ").trim().toLowerCase() ||
      normalizeSubj(savedSummary) === normalizeSubj(message.subject));
  const supported = !isSubjectEcho && clocks.every((clock) => {
    const hour = Number(clock[1]),
      minute = clock[2] || "00",
      period = clock[3].toLowerCase();
    if (hour < 1 || hour > 12) return false;
    const english = new RegExp(
      `\\b0?${hour}(?::${minute})?\\s*${period}\\b`,
      "i",
    );
    const hour24 = (hour % 12) + (period === "pm" ? 12 : 0);
    const numeric = new RegExp(`\\b0?${hour24}:${minute}\\b`);
    const marker =
      period === "am" ? "(?:午前|上午|早上|朝)" : "(?:午後|下午|晚上|夜)";
    const local = new RegExp(
      `${marker}(?:の)?\\s*0?${hour}\\s*(?:時|时|点|點|:${minute})`,
    );
    // Japanese/Chinese bare hours do not establish a period; minutes must also agree.
    return (
      english.test(body) ||
      numeric.test(body) ||
      (!clock[2] && local.test(body))
    );
  });
  const summary = supported ? savedSummary : undefined;
  const text =
    summary ||
    current
      .split(/\n/)
      .filter(
        (line) =>
          !/^\s*(?:Dear\s+[^,.!?]{1,40},?\s*$|Hi[,!]?\s*$|Hello[,!]?\s*$|皆さん[、,]?\s*$|[^\s。、,!?！？]{1,20}(?:先生|さん|様)[、,]?\s*$|[(（]\s*cc\s*[:：][^)）]+[)）]\s*$|お世話になっております[。!]?\s*$|お疲れ様です|Best[, ]|Regards[, ]|よろしくお願い)/i.test(
            line,
          ),
      )
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
  return {
    text: summary ? text : conversationExcerpt(skipOpeningCourtesy(text)),
    summary: !!summary,
  };
}
const openingCourtesyPattern = new RegExp(
  "^(?:" + [
    String.raw`I\s+hope\s+(?:you|this|all|everyone)\b[^.!?]*`,
    String.raw`Hope\s+(?:you|this|all|everyone)\b[^.!?]*`,
    String.raw`This\s+is\s+[A-Z][\w-]*(?:\s+[A-Z][\w-]*)?(?:\s+(?:here|from\s+[^,.!?]+))?(?:,\s*(?:thanks|thank\s+you)\b[^.!?]*)?`,
    String.raw`My\s+name\s+is\s+[^.!?]{1,60}`,
    String.raw`Thanks?(?:\s+you)?(?:\s+(?:so|very)\s+much)?\s+for\s+(?:organi[sz]ing|reaching\s+out|your\s+(?:email|message|reply|patience))\b[^.!?]*`,
    "いつもお世話になっております", "お世話になっております", "お疲れ様です", "ご無沙汰しております",
    String.raw`[^\s。、,.!?]{1,8}です`,
    "您好", "你好", "大家好",
  ].join("|") + ")[,.!。！、，\\s]*$",
  "i",
);
/** Folded previews skip greetings and self-introductions when real content follows. */
export function skipOpeningCourtesy(text: string) {
  const sentences = text.match(/[^。！？.!?]+(?:[。！？]|[.!?](?=\s|$)|$)/gu)?.map(s => s.trim()).filter(Boolean) ?? [];
  let start = 0;
  while (start < sentences.length - 1 && openingCourtesyPattern.test(sentences[start])) start += 1;
  if (!start) return text;
  const offset = text.indexOf(sentences[start]);
  return offset >= 0 ? text.slice(offset) : text;
}
export type ConversationGraphEntry = {
  id: string;
  message?: EmailConversationMessage;
  hidden?: string[];
  quoteHosts?: string[];
  parent?: string;
  depth: number;
  row: number;
};
/** Fold only verified, linear stretches. Keep branching points and selected messages. */
export function compactConversationGraph(
  messages: EmailConversationMessage[],
  selected: string,
  highlighted: string[],
  expanded: Set<string>,
  opened = selected,
) {
  const stored = messages.filter((m) => m.source === "stored").sort((a, b) => {
    const ta = Date.parse(a.occurredAt), tb = Date.parse(b.occurredAt);
    return (Number.isFinite(ta) ? ta : Infinity) -
      (Number.isFinite(tb) ? tb : Infinity) || a.id.localeCompare(b.id);
  });
  const parents = new Map(
    stored.map((m) => [m.id, conversationParent(m, stored)]),
  );
  const children = new Map(
    stored.map((m) => [m.id, stored.filter((s) => parents.get(s.id) === m.id)]),
  );
  const entries: ConversationGraphEntry[] = [];
  const seen = new Set<string>();
  let row = 0;
  const walk = (
    message: EmailConversationMessage,
    parent: string | undefined,
    depth: number,
  ) => {
    if (seen.has(message.id)) return;
    seen.add(message.id);
    const entry: ConversationGraphEntry = {
      id: message.id,
      message,
      parent,
      depth,
      row,
    };
    entries.push(entry);
    const next = children.get(message.id) ?? [];
    if (!next.length) {
      row++;
      return;
    }
    for (const child of next) {
      const chain: EmailConversationMessage[] = [];
      let cursor: EmailConversationMessage | undefined = child;
      while (
        cursor &&
        !seen.has(cursor.id) &&
        !chain.some((m) => m.id === cursor!.id) &&
        (children.get(cursor.id)?.length ?? 0) === 1 &&
        cursor.id !== selected &&
        cursor.id !== opened &&
        Number.isFinite(Date.parse(cursor.occurredAt)) &&
        Date.parse(cursor.occurredAt) >= Date.parse(message.occurredAt) &&
        Date.parse(children.get(cursor.id)![0].occurredAt) >= Date.parse(cursor.occurredAt) &&
        !highlighted.includes(cursor.id) &&
        !expanded.has(cursor.id)
      ) {
        chain.push(cursor);
        cursor = children.get(cursor.id)?.[0];
      }
      if (chain.length >= 3 && cursor && !seen.has(cursor.id)) {
        chain.forEach((m) => seen.add(m.id));
        const id = `fold:${chain[0].id}`;
        entries.push({
          id,
          hidden: chain.map((m) => m.id),
          parent: message.id,
          depth: depth + 1,
          row,
        });
        walk(cursor, id, depth + 2);
      } else walk(child, message.id, depth + 1);
    }
    entry.row = Math.max(entry.row, (row - 1 + entry.row) / 2);
  };
  stored
    .filter((m) => !parents.get(m.id))
    .forEach((m) => walk(m, undefined, 0));
  // Malformed cyclic references must never hide emails or fabricate an edge.
  stored.filter((m) => !seen.has(m.id)).forEach((m) => walk(m, undefined, 0));
  return entries;
}
export const conversationGraphRowHeight = 180;
export type TemporalGraphEntry = ConversationGraphEntry & {
  x: number;
  y: number;
  time?: number;
  endTime?: number;
  rangeHeight?: number;
  timestampConflict: boolean;
};
/** Time controls Y; reply topology only suggests a horizontal lane.
 * Folded nodes span their first/last clock rows; untimed sources get their own
 * area, outside the dated guides. Distances are deliberately compressed.
 */
export function temporalConversationGraph(
  messages: EmailConversationMessage[],
  selected: string,
  opened: string,
  highlighted: string[],
  expanded: Set<string> = new Set(messages.map(message => message.id)),
) {
  const byId = new Map(messages.map(m => [m.id, m]));
  // Only display excerpts with a visible saved host, including shared excerpts.
  const quoted: ConversationGraphEntry[] = [];
  const quoteEndpoints: string[] = [];
  for (const m of messages) {
    if (m.source === "quoted") {
      const hosts = m.quotedInIds ?? (m.quotedInId ? [m.quotedInId] : []);
      const quoteHosts = hosts.filter(id => byId.get(id)?.source === "stored");
      if (!quoteHosts.length) continue;
      quoted.push({ id: m.id, message: m, depth: 0, row: 0, quoteHosts });
      quoteEndpoints.push(...quoteHosts);
    } else if (m.quotedMessageIds?.length) {
      quoteEndpoints.push(m.id, ...m.quotedMessageIds);
    }
  }
  const saved = compactConversationGraph(messages, selected, [...highlighted, ...quoteEndpoints], expanded, opened);
  const entries = [...saved, ...quoted].map(entry => {
      const dates = (entry.message ? [entry.message] : entry.hidden!.map(id => byId.get(id)!))
        .map(m => Date.parse(m.occurredAt)).filter(Number.isFinite).sort((a, b) => a - b);
      const parentId = entry.message && conversationParent(entry.message, messages);
      const parentTime = parentId ? Date.parse(byId.get(parentId)!.occurredAt) : NaN;
      return {
        ...entry,
        time: dates[0],
        endTime: entry.hidden ? dates.at(-1) : undefined,
        timestampConflict: !!entry.message && Number.isFinite(parentTime) && parentTime > dates[0],
      };
    }).sort((a, b) => (a.time ?? Infinity) - (b.time ?? Infinity) || a.id.localeCompare(b.id));
  const times = [...new Set(entries.flatMap(e => [e.time, e.endTime])
    .filter((n): n is number => n !== undefined))].sort((a, b) => a - b);
  const ranks = new Map(times.map((time, i) => [time, i]));
  const lanes = new Map<number, Array<[number, number]>>();
  let maxLane = -1;
  const timed: TemporalGraphEntry[] = entries.filter(e => e.time !== undefined).map(e => {
    const start = ranks.get(e.time!)!, end = ranks.get(e.endTime ?? e.time!)!;
    let lane = Math.round(e.row);
    while (lanes.get(lane)?.some(([a, b]) => start <= b && end >= a)) lane++;
    lanes.set(lane, [...(lanes.get(lane) ?? []), [start, end]]);
    maxLane = Math.max(maxLane, lane);
    return { ...e, x: 160 + lane * 360, y: 48 + start * conversationGraphRowHeight,
      rangeHeight: e.hidden ? Math.max(150, (end - start) * conversationGraphRowHeight + 150) : undefined };
  });
  const timedWidth = Math.max(460, (maxLane + 1) * 360 + 160);
  const untimedX = timed.length ? timedWidth + 60 : 160;
  const untimed: TemporalGraphEntry[] = entries.filter(e => e.time === undefined).map((e, i) => ({
    ...e, x: untimedX, y: 48 + i * conversationGraphRowHeight,
  }));
  return {
    entries: [...timed, ...untimed],
    guides: times.map(time => ({ time, y: ranks.get(time)! * conversationGraphRowHeight + 16 })),
    timedWidth, untimedX, untimedCount: untimed.length,
  };
}
function conversationExcerpt(text: string) {
  const end = text.search(/[。！？]|[.!?](?=\s|$)/u);
  const sentence = end >= 0 ? text.slice(0, end + 1) : text;
  return sentence.length > 220 ? `${sentence.slice(0, 219)}…` : sentence;
}
const routineCourtesyPattern =
  /^(?:承知(?:いた)?しました|了解(?:いた)?しました|かしこまりました|ありがとうございます|ありがとうございました|ご確認ありがとうございます|ご連絡ありがとうございます|thank you(?:\s+very\s+much)?|thanks(?:\s+so\s+much)?|got it|acknowledged|received|ok|okay|sounds good)[。.!！\s]*$/i;
type ConversationSummaryLanguage = {
  locale?: string;
  languageMode?: "product" | "source" | "designated";
  designatedLanguage?: string;
};
function conversationSummaryCaption(
  message: EmailConversationMessage,
  options?: ConversationSummaryLanguage,
): ReturnType<typeof conversationCaption> | undefined {
  if (!message || message.source === "draft" || message.omitGraphSummary) {
    return undefined;
  }
  const caption = conversationCaption(message);
  const text = caption.text.trim();
  if (!text) return undefined;
  const currentText = displayEmailSegments(message.bodyText).find(s => s.id === "current")?.bodyText;
  if (routineCourtesyPattern.test(currentText?.trim() ?? "") || routineCourtesyPattern.test(text) ||
      (!caption.summary && text.length < 10)) {
    return undefined;
  }
  if (options?.locale) {
    const sourceLang = detectEmailLanguage(
      { subject: message.subject, text: currentText ?? "" },
      options.locale,
    );
    const targetLocale = updatesOutputLanguage(
      {
        ...defaultUpdatesPreferences,
        languageMode: options.languageMode ?? "product",
        language: options.designatedLanguage ?? defaultUpdatesPreferences.language,
      },
      options.locale,
      [sourceLang],
    );
    if (!matchesUpdateOutputLanguage(text, targetLocale)) {
      if (caption.summary && options.languageMode === "source") {
        const fallback = conversationCaption({ ...message, summary: undefined }).text.trim();
        if (
          fallback &&
          !routineCourtesyPattern.test(fallback) &&
          fallback.length >= 10 &&
          matchesUpdateOutputLanguage(fallback, targetLocale)
        ) {
          return { text: fallback, summary: false };
        }
      }
      return undefined;
    }
  }
  return caption;
}
/** Folded caption plus whether it came from a saved summary or the email text. */
export function conversationFoldCaption(message: EmailConversationMessage, options?: ConversationSummaryLanguage) {
  const caption = conversationSummaryCaption(message, options);
  return caption ? { text: conversationExcerpt(caption.text), summary: caption.summary } : undefined;
}
/** Group adjacent actions when their sources share a verified link. */
export function conversationStory(
  entries: TemporalGraphEntry[],
  links: { source: string; target: string }[],
  options?: ConversationSummaryLanguage,
) {
  const sourcesByTarget = new Map<string, Set<string>>();
  for (const link of links) {
    const sources = sourcesByTarget.get(link.target) ?? new Set<string>();
    sources.add(link.source);
    sourcesByTarget.set(link.target, sources);
  }
  type Action = { message: EmailConversationMessage; time?: number; caption: ReturnType<typeof conversationCaption> };
  const groups: Action[][] = [];
  for (const { message, time } of entries) {
    if (message?.source !== "stored" || message.omitGraphSummary) continue;
    const caption = conversationSummaryCaption(message, options);
    if (!caption) continue;
    const previous = groups.at(-1);
    const first = previous?.[0];
    const action = { message, time, caption };
    if (previous?.length === 1 && first?.time !== undefined && time !== undefined &&
      (sourcesByTarget.get(message.id)?.has(first.message.id) ||
        sourcesByTarget.get(first.message.id)?.has(message.id))) {
      previous.push(action);
    } else {
      groups.push([action]);
    }
  }
  return groups;
}

// Graph-only fallback for address-only Japanese business mail. Require both
// a self-introduction and a matching full name in the author's own footer.
function signedName(text: string) {
  if (!text.includes("です") && !text.includes("と申します")) return;
  const current = displayEmailSegments(text).find(s => s.id === "current")?.bodyText;
  if (!current) return;
  const parts = current.slice(-600).split(/^[-_=]{5,}[ \t]*$/m);
  const footer = parts.slice(1).findLast(part => part.trim());
  if (!footer) return;
  const names = [...footer.matchAll(/^[ \t]*([\p{Script=Han}々]{1,5})[ \t\u3000]+[\p{Script=Han}々]{1,5}[ \t]*$/gmu)];
  if (names.length !== 1) return;
  const [fullName, surname] = names[0];
  const opening = current.slice(0, 300).split(/^[-_=]{5,}/m)[0];
  const introductions = opening.matchAll(/(?:^|[、。！!\sの])([\p{Script=Han}々]{1,5})(?:です|と申します)(?=[。！!\s]|$)/gu);
  if ([...introductions].some(match => match[1] === surname)) return fullName.trim();
}

export function graphParticipantLabel(messages: EmailConversationMessage[]) {
  const names = new Map<string, string>();
  const signatures = new Map<string, string | null>();
  for (const m of messages) {
    if (!m.fromEmail || m.source !== "stored") continue;
    const email = m.fromEmail.toLowerCase();
    if (m.fromLabel && m.fromLabel.toLowerCase() !== email) {
      names.set(email, m.fromLabel);
      continue;
    }
    if (m.kind !== "inbound" || names.has(email)) continue;
    const name = signedName(m.bodyText);
    if (name) {
      // Shared mailboxes can have more than one author.
      signatures.set(email, signatures.has(email) && signatures.get(email) !== name ? null : name);
    }
  }
  return (email: string, label: string) => {
    const key = email.toLowerCase();
    if (label && label.toLowerCase() !== key) return label;
    return names.get(key) ?? signatures.get(key) ?? (label || email);
  };
}
