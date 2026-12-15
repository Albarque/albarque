import { headerId } from "@/lib/email-conversation";
import { automatedSenderAddress, emailSenderKind, roleSenderAddress, senderFieldsFromRow } from "@/lib/manual-email-sender-kind";
import { extractEmailAddress } from "./email-routing";
import type { EmailMessageRow } from "./email-service-types";
/**
 * Finds other mail threads that continue the same conversation as the open one.
 *
 * Only structural, user-agnostic signals are used. There are no topic keyword
 * lists, no name patterns and no AI output, so the result is the same for every
 * user and the same with or without an AI provider:
 *
 * 1. Header link: one thread's In-Reply-To or References names a message in
 *    the other thread (a reply whose changed subject split the provider thread).
 * 2. Same person and similar subject: both threads involve the same outside
 *    person's address, their subjects share at least two distinctive words, the
 *    words they share carry most of the weight of both subjects (words that are
 *    rare in the recent mailbox count more), and the threads are close in time.
 *
 * Mail from automated or bulk senders (no-reply, notifications, role addresses,
 * List-Id, List-Unsubscribe, bulk headers, promotions) never links, so many
 * notices from one service or repository stay apart. A false link is worse than
 * a missed one: each rule is deliberately strict.
 */

const SUBJECT_PREFIX = /^(?:(?:re|fw|fwd|aw|sv|vs|wg|tr|rif|antw|返信|転送|回复|转发|回覆|轉寄)\s*(?:\[\d+\])?\s*[:：]\s*)+/i;
/** Threads further apart than this never link by subject. */
export const RELATED_THREAD_MAX_GAP_DAYS = 120;
/** Weighted share of both subjects that the shared words must carry. */
export const RELATED_THREAD_MIN_SUBJECT_SIMILARITY = 0.6;
export function normalizeSubject(subject: string) {
  return subject.normalize("NFKC").replace(SUBJECT_PREFIX, "").replace(/\s+/g, " ").trim().toLowerCase();
}
const address = (value: string | null | undefined) => {
  const found = extractEmailAddress(value ?? "").trim().toLowerCase();
  return found.includes("@") ? found : "";
};
/**
 * Subject words. Space-separated scripts give words of three or more characters
 * (or shorter ones with a digit, such as "q3"). Han and Katakana runs give
 * character pairs, which work for Chinese and Japanese without a dictionary.
 * Hiragana is skipped because it mostly carries grammar.
 */
export function subjectTokens(subject: string) {
  const text = normalizeSubject(subject);
  const tokens = new Set<string>();
  for (const match of text.matchAll(/[\p{Script=Han}\p{Script=Katakana}ー]+|\p{Script=Hangul}+|\p{Script=Hiragana}+|(?:(?![\p{Script=Han}\p{Script=Katakana}\p{Script=Hiragana}\p{Script=Hangul}])[\p{L}\p{N}])+/gu)) {
    const run = match[0];
    if (/[\p{Script=Han}\p{Script=Katakana}]/u.test(run)) {
      const chars = [...run];
      for (let i = 0; i + 1 < chars.length; i++) tokens.add(chars[i] + chars[i + 1]);
    } else if (/[\p{Script=Hangul}]/u.test(run)) {
      if (run.length >= 2) tokens.add(run);
    } else if (/[\p{Script=Hiragana}]/u.test(run)) {
      continue;
    } else if (run.length >= 3 || (run.length >= 2 && /\d/.test(run))) {
      tokens.add(run);
    }
  }
  return tokens;
}
/** True when the message comes from, or is sent to, a system rather than a person. */
export function isAutomatedOrBulk(row: EmailMessageRow) {
  // Triage output is left out so the answer does not depend on AI.
  if (row.direction === "outgoing") return false;
  const fields = senderFieldsFromRow({ ...row, triage_flags: null, triage_queue: null });
  return emailSenderKind(fields) !== "person";
}
export function ownerAddresses(rows: EmailMessageRow[]) {
  return new Set(rows.filter(row => row.direction === "outgoing").map(row => address(row.sender)).filter(Boolean));
}
/** People the user wrote with in a thread: senders of received mail and recipients of sent mail. */
export function correspondents(rows: EmailMessageRow[], owners: Set<string>) {
  const people = new Set<string>();
  for (const row of rows) {
    const values = row.direction === "outgoing" ? [...(row.recipients ?? []), ...(row.cc ?? [])] : [row.sender];
    for (const value of values) {
      const found = address(value);
      if (found && !owners.has(found) && !automatedSenderAddress(found) && !roleSenderAddress(found)) {
        people.add(found);
      }
    }
  }
  return people;
}
export function headerLinked(a: EmailMessageRow[], b: EmailMessageRow[]) {
  const ids = new Set(a.map(row => headerId(row.message_id)).filter(Boolean));
  return b.some(row => [row.in_reply_to, ...(row.references_header ?? [])].some(ref => {
    const id = headerId(ref);
    return Boolean(id) && ids.has(id);
  }));
}
export function closestGapDays(a: EmailMessageRow[], b: EmailMessageRow[]) {
  let best = Infinity;
  for (const x of a) {
    const tx = Date.parse(x.received_at);
    for (const y of b) {
      const gap = Math.abs(tx - Date.parse(y.received_at));
      if (gap < best) best = gap;
    }
  }
  return best / 86_400_000;
}
/** One provider thread: the Gmail thread id, else the first message of the reply chain. */
export function rowThreadKey(row: EmailMessageRow, fallback?: string) {
  if (row.gmail_thread_id?.trim()) return `gmail:${row.gmail_thread_id.trim()}`;
  const ref =
    headerId(row.references_header?.[0]) ||
    headerId(row.in_reply_to) ||
    headerId(row.message_id);
  return ref ? `header:${ref}` : fallback || `msg:${row.id}`;
}
/** Both threads involve the same outside person's address (never the user's own, a role or a system address). */
export function sharesOutsidePerson(a: EmailMessageRow[], b: EmailMessageRow[]) {
  const owners = ownerAddresses([...a, ...b]);
  const people = correspondents(b, owners);
  return [...correspondents(a, owners)].some(person => people.has(person));
}
type Group = { rows: EmailMessageRow[]; tokens: Set<string> };
/**
 * Returns the indexes of `candidateGroups` (each one provider thread) that
 * continue `primaryRows`. Word rarity is measured over all the given threads.
 */
export function findRelatedThreadGroups(primaryRows: EmailMessageRow[], candidateGroups: EmailMessageRow[][]) {
  if (!primaryRows.length || primaryRows.some(isAutomatedOrBulk)) return [];
  const primary: Group = { rows: primaryRows, tokens: subjectTokens(primaryRows[0].subject) };
  const groups: Group[] = candidateGroups.map(rows => ({ rows, tokens: subjectTokens(rows[0]?.subject ?? "") }));

  const documentFrequency = new Map<string, number>();
  for (const group of [primary, ...groups]) {
    for (const token of group.tokens) documentFrequency.set(token, (documentFrequency.get(token) ?? 0) + 1);
  }
  const total = groups.length + 1;
  const weight = (token: string) => Math.log((total + 1) / (documentFrequency.get(token) ?? 1));
  // A word in more than a tenth of recent threads (and more than three) is not distinctive.
  const distinctive = (token: string) => (documentFrequency.get(token) ?? 0) <= Math.max(3, Math.ceil(total / 10));

  const primarySubject = normalizeSubject(primaryRows[0].subject);
  const related: number[] = [];
  groups.forEach((group, index) => {
    if (!group.rows.length || group.rows.some(isAutomatedOrBulk)) return;
    if (headerLinked(primary.rows, group.rows) || headerLinked(group.rows, primary.rows)) {
      related.push(index);
      return;
    }

    // Same subject in a separate thread is usually a recurring message, not a continuation.
    const subject = normalizeSubject(group.rows[0].subject);
    if (!subject || !primarySubject || subject === primarySubject) return;

    if (!sharesOutsidePerson(primary.rows, group.rows)) return;
    if (closestGapDays(primary.rows, group.rows) > RELATED_THREAD_MAX_GAP_DAYS) return;

    const shared = [...primary.tokens].filter(token => group.tokens.has(token));
    if (shared.filter(distinctive).length < 2) return;
    const union = new Set([...primary.tokens, ...group.tokens]);
    const sum = (tokens: Iterable<string>) => [...tokens].reduce((acc, token) => acc + weight(token), 0);
    const unionWeight = sum(union);
    if (unionWeight > 0 && sum(shared) / unionWeight >= RELATED_THREAD_MIN_SUBJECT_SIMILARITY) related.push(index);
  });
  return related;
}
