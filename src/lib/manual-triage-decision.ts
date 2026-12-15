import type { EmailTriagePatch, EmailTriageV2 } from "./types";
/**
 * The Triage Decision vocabulary and the correspondence between Mail status
 * and disposition/queue.
 *
 * Two normalization tiers share one value set on purpose. The Agent may
 * propose a disposition but never Trash, because Trash is a User lifecycle
 * action. The Workspace may hold Trash, because the User, their Personal
 * rules and provider placement may all set it.
 */

export type EmailTriagePriority = "high" | "medium" | "low";
export type EmailTriageQueue =
  "needs_reply" | "to_do" | "review" | "waiting" | "fyi";
export type EmailTriageDisposition =
  "inbox" | "archived" | "spam" | "trash" | "system_hidden";
export type EmailTriageFlag =
  "risk" | "deadline" | "security" | "vip" | "marketing";
// Status values are also used by existing Inbox URLs, APIs, and saved triage rules.
export type MailStatus =
  "suggestions" | "important" | "waiting" | "fyi" | "done" | "spam" | "trash";
const TRIAGE_QUEUES = new Set<EmailTriageQueue>([
  "needs_reply",
  "to_do",
  "review",
  "waiting",
  "fyi",
]);
// "marketing" is part of the flag vocabulary but is not an accepted triage
// flag, so it never survives normalization.
const TRIAGE_FLAGS = new Set<EmailTriageFlag>([
  "risk",
  "deadline",
  "security",
  "vip",
]);
const STORED_DISPOSITIONS = new Set<EmailTriageDisposition>([
  "inbox",
  "archived",
  "spam",
  "trash",
  "system_hidden",
]);
/** What the Workspace may hold, including Trash. */
export function normalizeStoredDisposition(
  value: unknown,
): EmailTriageDisposition | undefined {
  return typeof value === "string" && STORED_DISPOSITIONS.has(value as EmailTriageDisposition)
    ? (value as EmailTriageDisposition)
    : undefined;
}
export function normalizeTriageQueue(value: unknown): EmailTriageQueue | undefined {
  return typeof value === "string" && TRIAGE_QUEUES.has(value as EmailTriageQueue)
    ? (value as EmailTriageQueue)
    : undefined;
}
export function normalizeTriageFlags(value: unknown): EmailTriageFlag[] {
  if (!Array.isArray(value)) return [];
  return Array.from(
    new Set(
      value.filter(
        (item): item is EmailTriageFlag =>
          typeof item === "string" && TRIAGE_FLAGS.has(item as EmailTriageFlag),
      ),
    ),
  );
}
/**
 * Where a message stands in triage. Mail status derives from disposition and
 * queue only; priority is a separate axis and never selects a Mail status.
 */
export function mailStatusFor(
  triage: Pick<EmailTriageV2, "queue" | "disposition">,
): MailStatus {
  if (triage.disposition === "archived") return "done";
  if (triage.disposition === "spam" || triage.disposition === "trash") {
    return triage.disposition;
  }
  if (triage.queue === "needs_reply" || triage.queue === "to_do") {
    return "suggestions";
  }
  return triage.queue === "review" ? "important" : triage.queue;
}
/**
 * The queues a Mail status can mean. Suggestions covers both the reply queue
 * and the action queue, so each caller states which one it means.
 */
export function queuesForMailStatus(status: MailStatus): EmailTriageQueue[] {
  if (status === "suggestions") return ["needs_reply", "to_do"];
  if (status === "important") return ["review"];
  if (status === "waiting") return ["waiting"];
  if (status === "fyi") return ["fyi"];
  return [];
}
/**
 * The patch that moves a message to a Mail status. Suggestions names the queue
 * explicitly, so a caller cannot silently drop the reply/action distinction.
 */
export function patchForMailStatus(
  status: Exclude<MailStatus, "suggestions">,
): EmailTriagePatch;
export function patchForMailStatus(
  status: "suggestions",
  queue: Extract<EmailTriageQueue, "needs_reply" | "to_do">,
): EmailTriagePatch;
export function patchForMailStatus(
  status: MailStatus,
  queue?: EmailTriageQueue,
): EmailTriagePatch {
  if (status === "done") return { disposition: "archived" };
  if (status === "spam" || status === "trash") return { disposition: status };
  if (status === "suggestions") {
    return { disposition: "inbox", queue: queue ?? "to_do" };
  }
  return { disposition: "inbox", queue: status === "important" ? "review" : status };
}
/**
 * The review state of a Triage Decision, given the review job that produced
 * it. A rule or a manual edit is authoritative and is never overwritten by a
 * job outcome.
 */
export function reviewStateWithJob(
  triage: EmailTriageV2,
  job?: { status: string; delayed: boolean; updatedAt: string },
  now: number = Date.now(),
): EmailTriageV2["reviewState"] {
  const state = jobReviewState(triage, job);
  if (state !== "delayed") return state;
  // A review that is still queued or running is being retried, so "delayed" stays true however
  // old it is. Once nothing will retry it, the mark only helps while the failure is recent.
  if (job && (job.status === "pending" || job.status === "running")) return state;
  const times = [triage.updatedAt, job?.updatedAt].map((value) => Date.parse(value ?? "")).filter(Number.isFinite);
  if (!times.length) return state;
  return now - Math.max(...times) > STALE_DELAYED_REVIEW_MS ? "initial" : state;
}
/**
 * How long a delayed review that nothing will retry keeps its "delayed" mark. After this the
 * message shows its initial classification instead, and Reanalyze stays available.
 */
export const STALE_DELAYED_REVIEW_MS = 7 * 24 * 60 * 60 * 1000;
function jobReviewState(
  triage: EmailTriageV2,
  job?: { status: string; delayed: boolean; updatedAt: string },
): EmailTriageV2["reviewState"] {
  const state = triage.reviewState;
  if (!job || ["rule", "organization_rule", "edited"].includes(state ?? "")) return state;
  if (job.status === "succeeded") return state === "pending" ? "initial" : state;
  if (state === "completed" && triage.updatedAt && Date.parse(job.updatedAt) <= Date.parse(triage.updatedAt)) return state;
  if (job.delayed) return "delayed";
  return job.status === "pending" || job.status === "running" ? "pending" : state;
}
