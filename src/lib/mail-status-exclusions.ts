import type { ExcludableMailStatus } from "./email-types";
import { mailStatusFor, type EmailTriageDisposition, type EmailTriageQueue, type MailStatus } from "./manual-triage-decision";
/**
 * "Never put in" rules keep mail out of a Mail status. When triage (AI or the
 * no-AI fallback) would place a message in an excluded status, it moves to the
 * nearest status that is still allowed. Replacements stay in Inbox, so an
 * exclusion never archives mail on its own.
 */
export const EXCLUDABLE_MAIL_STATUSES: readonly ExcludableMailStatus[] = ["suggestions", "important", "waiting", "fyi", "done"];
export function isExcludableMailStatus(value: unknown): value is ExcludableMailStatus {
  return typeof value === "string" && (EXCLUDABLE_MAIL_STATUSES as readonly string[]).includes(value);
}
/** Nearest first: less urgent before more urgent, and never Archived. */
const REPLACEMENTS: Record<ExcludableMailStatus, Array<"suggestions" | "important" | "fyi">> = {
  suggestions: ["important", "fyi"],
  important: ["fyi", "suggestions"],
  waiting: ["important", "fyi", "suggestions"],
  fyi: ["important", "suggestions"],
  done: ["fyi", "important", "suggestions"],
};
const PLACEMENT: Record<"suggestions" | "important" | "fyi", { queue: EmailTriageQueue; disposition: EmailTriageDisposition }> = {
  suggestions: { queue: "to_do", disposition: "inbox" },
  important: { queue: "review", disposition: "inbox" },
  fyi: { queue: "fyi", disposition: "inbox" },
};
/** The status to use instead of `status`, or undefined when it is allowed (or nothing else is). */
export function replacementMailStatus(status: MailStatus, excluded: Iterable<ExcludableMailStatus>) {
  const blocked = new Set<MailStatus>(excluded);
  if (!isExcludableMailStatus(status) || !blocked.has(status)) return undefined;
  return REPLACEMENTS[status].find((candidate) => !blocked.has(candidate));
}
/**
 * Where a message must move so that it is not in an excluded status, given the
 * stored placement and what the classifier proposes. Undefined means it may stay.
 */
export function mailStatusExclusionPlacement(input: {
  stored: { queue?: EmailTriageQueue | null; disposition?: EmailTriageDisposition | null };
  proposed?: { queue?: EmailTriageQueue | null; disposition?: EmailTriageDisposition | null };
  excluded: Iterable<ExcludableMailStatus>;
}) {
  const queue = input.proposed?.queue ?? input.stored.queue ?? "fyi";
  const disposition = input.proposed?.disposition ?? input.stored.disposition ?? "inbox";
  const from = mailStatusFor({ queue, disposition });
  const to = replacementMailStatus(from, input.excluded);
  if (!to) return undefined;
  return { from: from as ExcludableMailStatus, to, ...PLACEMENT[to] };
}
