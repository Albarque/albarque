import { isSnoozed } from "./snooze";
import { isRoutineScheduledBillingText } from "./billing-notice";
import { emailSenderKind } from "./manual-email-sender-kind";
import type { InboxMessageListItem } from "./types";
const DAY = 86_400_000;
/** How long an unresolved request keeps its Today row, so the feed drains without the User clearing it. */
export const QUIET_DAYS = 7;
export const QUIET_TASK_DAYS = 5;
export const OVERDUE_DAYS = 3;
/** How long a request that left Today stays in the older-item review. */
export const OLDER_REVIEW_DAYS = 14;
export type EmailAgingKind = "quiet" | "deadline" | "expired";
export type ConfirmedEmailExpiry = { confirmedAt: string; revision: string };
export type EmailAttentionState = {
  done: Record<string, unknown>;
  dismissed: Record<string, unknown>;
  pinned?: Record<string, unknown>;
  expired?: Record<string, ConfirmedEmailExpiry>;
};
export function emailPresentationKey(message: InboxMessageListItem) {
  return `email:${message.deliveryKey ? `delivery:${message.deliveryKey}` : message.id}`;
}
export function emailPresentationKeys(message: InboxMessageListItem) {
  return [...new Set([emailPresentationKey(message), `email:${message.id}`,
    ...(message.deliveryCopies ?? []).map(copy => `email:${copy.id}`)])];
}
export function emailHasState(message: InboxMessageListItem, flags?: Record<string, unknown>) {
  if (emailPresentationKeys(message).some(key => Boolean(flags?.[key]))) return true;
  const sourceIds = new Set([message.id, ...(message.deliveryCopies ?? []).map(copy => copy.id)]);
  // Body/attachment hydration can change the fingerprint; saved source IDs
  // still identify the user's action without unsafe subject matching.
  return Object.values(flags ?? {}).some(value => {
    if (!value || typeof value !== "object") return false;
    const saved = value as { emailId?: string; emailIds?: string[] };
    return Boolean(saved.emailId && sourceIds.has(saved.emailId)) ||
      Boolean(saved.emailIds?.some(id => sourceIds.has(id)));
  });
}
/**
 * When the User marked this mail Done or Dismissed: `undefined` if they never
 * did, `Infinity` for a saved decision that carries no time.
 */
export function emailStateTime(message: InboxMessageListItem, flags?: Record<string, unknown>) {
  if (!emailHasState(message, flags)) return undefined;
  const keys = new Set(emailPresentationKeys(message));
  const sourceIds = new Set([message.id, ...(message.deliveryCopies ?? []).map(copy => copy.id)]);
  const times = Object.entries(flags ?? {}).flatMap(([key, value]) => {
    if (!value) return [];
    const saved = (typeof value === "object" ? value : {}) as { emailId?: string; emailIds?: string[]; completedAt?: string; dismissedAt?: string };
    if (!keys.has(key) && !(saved.emailId && sourceIds.has(saved.emailId)) && !saved.emailIds?.some(id => sourceIds.has(id))) return [];
    const time = Date.parse(saved.completedAt ?? saved.dismissedAt ?? "");
    return [Number.isFinite(time) ? time : Infinity];
  });
  return Math.max(...times);
}
/** Latest conversation activity. A snooze that ended counts, so mail woken today is recent. */
export function emailActivity(message: InboxMessageListItem) {
  const activity = message.conversationActivityAt ?? message.receivedAt;
  return message.wokenAt && Date.parse(message.wokenAt) > Date.parse(activity) ? message.wokenAt : activity;
}
export function emailAttentionRevision(message: InboxMessageListItem) {
  return `${emailActivity(message)}|${message.triage.dueAt ?? ""}`;
}
/** Group only server-verified identical messages delivered to different accounts. */
export function groupEmailDeliveries(messages: InboxMessageListItem[]) {
  const groups = new Map<string, InboxMessageListItem[]>();
  for (const message of messages) {
    const key = message.deliveryKey ?? `single:${message.id}`;
    const copies = groups.get(key) ?? [];
    if (!copies.some(copy => copy.id === message.id)) copies.push(message);
    groups.set(key, copies);
  }
  return [...groups.values()].flatMap(copies => {
    const accounts = new Set(copies.map(copy => copy.accountId));
    if (accounts.has(undefined) || accounts.size !== copies.length) return copies;
    const deliveries = new Map<string, NonNullable<InboxMessageListItem["deliveryCopies"]>[number]>();
    for (const copy of copies) for (const delivery of copy.deliveryCopies ?? []) deliveries.set(delivery.id, delivery);
    for (const copy of copies) deliveries.set(copy.id, {
      id: copy.id, accountId: copy.accountId!, accountEmail: copy.accountEmail,
      isUnread: Boolean(copy.isUnread), workflowState: copy.workflowState,
    });
    if (deliveries.size < 2) return copies;
    const order = ["suggestions", "important", "waiting", "fyi", "done", "spam", "trash"];
    const representative = [...copies].sort((a, b) => order.indexOf(a.workflowState) - order.indexOf(b.workflowState))[0];
    const activity = copies.map(emailActivity).sort().at(-1)!;
    return [{
      ...representative,
      conversationActivityAt: activity,
      isUnread: [...deliveries.values()].some(copy => copy.isUnread),
      isPinned: copies.some(copy => copy.isPinned),
      triage: {
        ...representative.triage,
        priority: copies.some(copy => copy.triage.priority === "high") ? "high" as const : representative.triage.priority,
        flags: [...new Set(copies.flatMap(copy => copy.triage.flags))],
      },
      deliveryCopies: [...deliveries.values()],
    }];
  });
}
function deadlineTime(value?: string) {
  if (!value) return NaN;
  return /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? new Date(`${value}T23:59:59.999`).getTime() : Date.parse(value);
}
function recentUntil(message: InboxMessageListItem) {
  const date = new Date(emailActivity(message));
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 2).getTime();
}
export function emailAging(message: InboxMessageListItem, now: Date, state?: EmailAttentionState) {
  if (!["suggestions", "important", "waiting", "fyi"].includes(message.workflowState)) return undefined;
  const expiry = state?.expired?.[emailPresentationKey(message)];
  if (expiry?.revision === emailAttentionRevision(message)) {
    const since = Date.parse(expiry.confirmedAt);
    return { kind: "expired" as const, since, until: since + 7 * DAY, visible: now.getTime() >= since && now.getTime() < since + 7 * DAY };
  }
  const activity = Date.parse(emailActivity(message));
  const deadline = deadlineTime(message.triage.dueAt);
  if (Number.isFinite(deadline) && deadline >= now.getTime()) return undefined;
  const overdueSince = Math.max(deadline + OVERDUE_DAYS * DAY, recentUntil(message));
  const urgent = message.triage.priority === "high" || message.triage.flags.some(flag => flag === "risk" || flag === "security");
  // Someone waiting on a reply, or an urgent request, keeps its place for a week.
  // Other undated work that sat untouched for a work week was handled elsewhere or never mattered.
  const quietDays = urgent || message.triage.queue === "needs_reply" ? QUIET_DAYS : QUIET_TASK_DAYS;
  const quietSince = activity + quietDays * DAY;
  // A dated obligation uses its deadline. A new substantive reply grants a fresh review window.
  const since = Number.isFinite(deadline) && deadline < now.getTime() ? overdueSince : quietSince;
  const kind: EmailAgingKind = Number.isFinite(deadline) && deadline < now.getTime() ? "deadline" : "quiet";
  if (!Number.isFinite(since) || since > now.getTime()) return undefined;
  return { kind, since, until: since + OLDER_REVIEW_DAYS * DAY, visible: now.getTime() < since + OLDER_REVIEW_DAYS * DAY };
}
export function emailEligibleToday(message: InboxMessageListItem, now: Date, state?: EmailAttentionState) {
  if (!["suggestions", "important", "waiting", "fyi"].includes(message.workflowState)) return false;
  if (emailHasState(message, state?.done) || emailHasState(message, state?.dismissed)) return false;
  if (isSnoozed(message.snoozedUntil, now.getTime())) return false;
  // A muted conversation stays off Today even if it is moved back to Inbox.
  if (message.mutedAt) return false;
  if (message.isPinned || emailHasState(message, state?.pinned)) return true;
  if (message.workflowState !== "suggestions") return false;
  if (emailAging(message, now, state)) return false;
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  if (deadlineTime(message.triage.dueAt) < tomorrow) return true;
  if (message.triage.priority === "high" || message.triage.flags.some(flag => flag === "risk" || flag === "security")) return true;
  return message.recommendedAction !== "none" && recentUntil(message) > now.getTime();
}
/** Both Today mail lists exclude automated billing reminders without an actionable exception. */
export function routineScheduledBilling(mail: InboxMessageListItem) {
  if (mail.isPinned || mail.triage.userLockedFields?.includes("queue") ||
      mail.triage.flags.some(flag => flag === "risk" || flag === "security")) return false;
  if (emailSenderKind(mail) !== "automated") return false;
  const evidence = `${mail.subject}\n${mail.preview ?? ""}`;
  if (/\b(?:please|you must|you need to) (?:update|confirm|verify) your (?:billing|payment|bank)\b|(?:支払方法|引落口座|支払口座).{0,12}(?:更新|再登録)してください|请(?:更新|确认|验证)(?:您的)?(?:付款方式|银行账户)/i.test(evidence)) return false;
  return isRoutineScheduledBillingText({
    subject: mail.subject,
    body: mail.preview ?? "",
    suggestedAction: mail.triage.suggestedAction ?? "",
  });
}
/** The secondary Today review is only for aged Needs action mail, never other Inbox queues. */
export function emailNeedsOlderReview(message: InboxMessageListItem, now: Date, state?: EmailAttentionState) {
  return message.workflowState === "suggestions" && !routineScheduledBilling(message) && Boolean(emailAging(message, now, state)?.visible) &&
    !emailEligibleToday(message, now, state) && !emailHasState(message, state?.done) && !emailHasState(message, state?.dismissed);
}
