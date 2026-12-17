/**
 * One Today item covers everything that happened with one correspondence: the
 * emails, the User's replies, what they and the Manager said about it, and
 * every Proposal made along the way. This module holds the shapes the server
 * returns and the pure rules both the Today list and its window use.
 */

/** What became of a Proposal. `closed` means it went out of date or was replaced, not that the User refused it. */
export type TodayProposalState = "open" | "applied" | "rejected" | "closed";
export type TodayThreadEmail = {
  type: "email"; id: string; direction: "incoming" | "outgoing";
  /** Who wrote it, or for the User's own mail, who it went to. */
  person: string;
  subject: string; summary?: string; at: string;
  /** What the Manager suggested doing about it. Only the newest email still shows this. */
  nextStep?: string;
};
export type TodayThreadProposal = {
  type: "proposal"; id: string; kind: string; title: string; summary?: string; state: TodayProposalState; at: string; resolvedAt?: string;
};
/** Something already said about this correspondence in an earlier Today conversation. */
export type TodayThreadMessage = { type: "message"; id: string; role: "user" | "assistant"; body: string; at: string };
export type TodayThreadEntry = TodayThreadEmail | TodayThreadProposal | TodayThreadMessage;
/** Oldest first. `truncated` says that older entries exist but are not included. */
export type TodayThreadHistory = { entries: TodayThreadEntry[]; truncated?: boolean };

export function todayProposalState(status: string): TodayProposalState {
  if (status === "approved") return "applied";
  if (status === "rejected") return "rejected";
  if (status === "superseded") return "closed";
  return "open";
}

/** Saved titles start with the action ("Create calendar item: Dinner"); the card already names the action. */
export function proposalSubject(title: string) {
  return title.replace(/^(?:create|update|add|link|save)\s[a-z ]{3,24}:\s+(?=\S)/i, "").trim() || title;
}

/** Show a decision the User just made without waiting for the history to be read again. */
export function withProposalOutcomes(history: TodayThreadHistory, outcomes: ReadonlyMap<string, TodayProposalState>): TodayThreadHistory {
  if (!outcomes.size) return history;
  return { ...history, entries: history.entries.map(entry => {
    const state = entry.type === "proposal" ? outcomes.get(entry.id) : undefined;
    return entry.type === "proposal" && state && entry.state === "open" ? { ...entry, state } : entry;
  }) };
}

/** The newest email the other person sent: the one the item is about now. */
export function leadThreadEmail(entries: TodayThreadEntry[], targetId?: string): TodayThreadEmail | undefined {
  const incoming = entries.filter((entry): entry is TodayThreadEmail => entry.type === "email" && entry.direction === "incoming");
  return incoming.find(entry => entry.id === targetId) ?? incoming.at(-1);
}

const entryOrder = { email: 0, message: 1, proposal: 2 } as const;
export function sortThreadEntries<T extends { type: keyof typeof entryOrder; id: string; at: string }>(entries: T[]): T[] {
  return [...entries].sort((a, b) => (Date.parse(a.at) || 0) - (Date.parse(b.at) || 0) ||
    entryOrder[a.type] - entryOrder[b.type] || a.id.localeCompare(b.id));
}

/** The most one request may ask about. */
export const RELATED_EMAIL_LIMIT = 300;
/** The emails to ask about, sorted so an unchanged set reads the same. Over the limit, the oldest are left out and keep their own rows. */
export function newestEmailIds(items: Array<{ ids: string[]; at?: string }>, limit = RELATED_EMAIL_LIMIT): string[] {
  const newestFirst = [...items].sort((a, b) => (Date.parse(b.at ?? "") || 0) - (Date.parse(a.at ?? "") || 0));
  return [...new Set(newestFirst.flatMap(item => item.ids))].slice(0, limit).sort();
}

export type TodayThreadRow = { key: string; kind: "email" | "proposal"; emailIds: string[]; at: string };
/**
 * Which rows stand for the same correspondence. Returns the lead row's key with
 * the keys of every row it represents, itself first. An email leads, because it
 * is what the other person is waiting on; otherwise the newest Proposal does.
 *
 * Emails join only through `threads`, which the server decided. A Proposal that
 * cites two unrelated emails never joins those emails to each other.
 */
export function groupTodayThreadRows(rows: TodayThreadRow[], threads: string[][]): Map<string, string[]> {
  const threadOf = new Map<string, string>();
  threads.forEach((ids, index) => { for (const id of ids) if (!threadOf.has(id)) threadOf.set(id, "thread:" + index); });
  const keysFor = (row: TodayThreadRow) => row.emailIds.map(id => threadOf.get(id) ?? "email:" + id);
  const newestFirst = (a: TodayThreadRow, b: TodayThreadRow) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0) || a.key.localeCompare(b.key);
  const leadOf = new Map<string, string>(), groups = new Map<string, string[]>();
  for (const row of [...rows.filter(row => row.kind === "email").sort(newestFirst), ...rows.filter(row => row.kind === "proposal").sort(newestFirst)]) {
    const keys = keysFor(row);
    const lead = keys.map(key => leadOf.get(key)).find(Boolean) ?? row.key;
    if (lead === row.key) groups.set(row.key, [row.key]);
    else groups.get(lead)!.push(row.key);
    for (const key of keys) if (!leadOf.has(key)) leadOf.set(key, lead);
  }
  return groups;
}
