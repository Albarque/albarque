import { emailActivity, emailAging, emailHasState, emailStateTime, type EmailAttentionState } from "./email-attention";
import type { ChatMessage, InboxMessageListItem, ReviewPacketSummary } from "./types";
import { actionsForUpdate, type SharedUpdateAction } from "./shared-update-actions";
import { scheduleRiskStillSupported } from "./updates-schedule";
import { calendarBlocksTime } from "./calendar-time-meaning";
import { routineUpdateNotice, updateDueToday } from "./manual-updates-importance";
import { calendarTitle, sameProposedOccurrence } from "./manual-updates-calendar-revision";
import { sameBookedTravelOccurrence } from "./manual-booked-travel-occurrence";
import type { CalendarComparison } from "./manual-calendar-consistency";
import { eventAlreadyPassed as eventPassed, expiredOneTimeWindow as expiredOneTime, type RequestExpiryInput } from "./request-expiry";
import { automatedSenderAddress, senderEarnsToday } from "./manual-email-sender-kind";
import { routineScheduledBilling } from "./email-attention";
export const todayActionKinds = ["all", "reply", "proposal", "conflict", "task"] as const;
export type TodayActionKind = Exclude<typeof todayActionKinds[number], "all">;
const nonAction = /^(?:review when you have context|read if useful|no action (?:is )?(?:needed|required)|wait for|archive when done|if you (?:requested|initiated)|(?:use|enter) (?:this|the|the latest) code)\b/i;
const conditionalAttendance = /^if (?:attending|you(?:'re|’re| are)? (?:attending|going|(?:planning|plan) to (?:attend|go|join)|attend|join))\b/i;
const placeholderAction =/^(?:draft or send a reply|complete the requested action or turn it into a task)[.!。]?$/i;
const asksForReply = /\b(?:reply|respond|write back|send|email|answer)\b|返信|返事|回复|回信/i;
const startsWithWork = /^(?:open|submit|enter|input|log|upload|complete|update|review|check|change|install|register|pay)\b/i;
const directRequest = /^(?:please\b|(?:could|can|would|will) you\b|お願いします|请)/i;
/**
 * The AI review of this mail failed (and is retrying or gave up), so only the rule-based guess exists.
 * A guess of needs reply, to-do or review may hide a real request, so Today shows it for the owner to
 * check instead of filtering on the placeholder action. Mail still waiting for its first review, and
 * mail whose review was skipped or paused, is not included.
 */
export function triageFailedNeedsCheck(mail: InboxMessageListItem) {
  return mail.triage.source === "fallback" && mail.triage.reviewState === "delayed" &&
    (mail.triage.queue === "needs_reply" || mail.triage.queue === "to_do" || mail.triage.queue === "review");
}
export function emailPrimaryAction(mail: InboxMessageListItem): "reply" | "task" | undefined {
  if (mail.triage.disposition !== "inbox" || ["done", "spam", "trash", "waiting", "fyi"].includes(mail.workflowState) ||
      mail.replyState === "sending") return;
  if (["delivery_problem", "failed", "draft_ready"].includes(mail.replyState)) return "reply";
  // A newer FYI or waiting message does not close an earlier request in the same thread.
  if (mail.openRequest) return mail.openRequest.queue === "needs_reply" ? "reply" : "task";
  if (mail.triage.queue === "waiting") return;
  if (triageFailedNeedsCheck(mail)) {
    if (mail.verificationMatched || routineScheduledBilling(mail)) return;
    if (mail.triage.queue === "needs_reply" && mail.replyState !== "sent") return "reply";
    if (["applied", "approved"].includes(mail.workState) || ["done", "deferred"].includes(mail.workQueueStatus ?? "") ||
        mail.replyState === "sent") return;
    return "task";
  }

  const action = mail.triage.suggestedAction?.trim() ?? "";
  if (nonAction.test(action) || routineUpdateNotice(mail.subject + "\n" + action) || mail.verificationMatched) return;
  // "If attending, ..." makes an optional event's follow-up conditional. When triage still routed the mail to
  // Needs reply, or found a deadline, someone is waiting on an answer, so the condition does not make it a notice.
  if (conditionalAttendance.test(action) && mail.triage.queue !== "needs_reply" && !mail.triage.dueAt) return;
  if (receiptForRecords.test(mail.preview ?? "") && /\b(?:pay|payment|amount (?:due|owed)|outstanding)\b/i.test(action)) return;
  if (routineScheduledBilling(mail)) return;
  const directMailRequest = directRequest.test(mail.preview?.trim() ?? "");
  const clearFallbackAction = mail.triage.source === "fallback" && directMailRequest &&
    (mail.triage.queue === "needs_reply" || mail.triage.queue === "to_do");
  if (placeholderAction.test(action) && !clearFallbackAction) return;
  const reply = mail.triage.queue === "needs_reply" || mail.recommendedAction === "reply";
  if (reply && mail.replyState !== "sent") {
    if (!action) return directMailRequest ? "reply" : undefined;
    if (!startsWithWork.test(action) || asksForReply.test(action)) return "reply";
  }
  if (["applied", "approved"].includes(mail.workState) || ["done", "deferred"].includes(mail.workQueueStatus ?? "")) return;
  if (mail.workQueueStatus === "active" || (action && (mail.triage.queue === "to_do" ||
      (reply && mail.replyState !== "sent" && startsWithWork.test(action) && !asksForReply.test(action))))) return "task";
}
// Billing mail "for your records" documents a charge already made.
const receiptForRecords = /\bfor your records\b|お控え|控えとして|领收|領収書/i;
function expiryInput(mail: InboxMessageListItem): RequestExpiryInput {
  return { subject: mail.subject, activityAt: emailActivity(mail), dueAt: mail.triage.dueAt, suggestedAction: mail.triage.suggestedAction };
}
const expiredOneTimeWindow = (mail: InboxMessageListItem, now: Date) => expiredOneTime(expiryInput(mail), now);
const eventAlreadyPassed = (mail: InboxMessageListItem, now: Date) => eventPassed(expiryInput(mail), now);
// "Pay any amount owed", "update it if needed", "verify if you requested this": the mail asks for
// nothing unless a condition the User already knows holds. Without a deadline or urgency it is a
// notice, so it stays in Inbox and does not take a Today row.
const conditionalAction = /\bif (?:needed|necessary|required|applicable|relevant|you (?:still )?(?:initiated|requested|made|intend|want|wish|have not|haven't)|(?:it|this|login|sign[- ]?in|the problem) (?:still )?(?:applies|fails|persists))\b|\bany (?:amount|balance|outstanding)\b|\bwhat applies\b|\botherwise ignore\b|必要(?:なら|に応じて|であれば|な場合)|心当たりが(?:ない|なければ)|如有需要|如需|若有必要/i;
function onlyIfNeeded(mail: InboxMessageListItem) {
  if (mail.triage.dueAt || mail.triage.priority === "high" ||
      mail.triage.flags.some(flag => flag === "risk" || flag === "security" || flag === "deadline")) return false;
  return conditionalAction.test((mail.triage.suggestedAction ?? "").normalize("NFKC"));
}
function needsAttentionToday(mail: InboxMessageListItem, now: Date, state?: EmailAttentionState) {
  if (mail.isPinned || emailHasState(mail, state?.pinned) || mail.workQueueStatus === "active" ||
      ["delivery_problem", "failed", "draft_ready"].includes(mail.replyState)) return true;
  if (emailAging(mail, now, state) || expiredOneTimeWindow(mail, now) || eventAlreadyPassed(mail, now)) return false;
  // The open request, not the newest message's wording, decides whether the thread still needs the owner.
  if (mail.openRequest) return true;
  if (onlyIfNeeded(mail)) return false;
  // An unresolved request stays visible through its quiet-age window, whether it
  // asks for a reply or for work. Only callers that found a primary action get here.
  const activity = new Date(emailActivity(mail));
  const recent = new Date(activity.getFullYear(), activity.getMonth(), activity.getDate() + 2);
  // A low-priority request is still a request: it shows while new, then ages out unless the
  // owner pins it. Older low-priority mail stays in Inbox rather than holding a Today row.
  if ((mail.triage.priority !== "low" || now < recent) && (mail.triage.queue === "to_do" || triageFailedNeedsCheck(mail) ||
      (mail.triage.queue === "needs_reply" && mail.replyState !== "sent"))) return true;
  const deadline = mail.triage.dueAt;
  const tomorrowEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 2).getTime();
  if (deadline && Date.parse(deadline.length === 10 ? deadline + "T23:59:59" : deadline) < tomorrowEnd) return true;
  const urgent = mail.triage.priority === "high" || mail.triage.flags.some(flag => flag === "risk" || flag === "security");
  return urgent || (mail.triage.priority !== "low" && now < recent);
}
const normalize = (value: string) => value.normalize("NFKC").toLowerCase().trim();
const actionStopWords = new Set(["the", "and", "for", "with", "your", "please", "request", "before", "then"]);
const actionWords = (value: string) => new Set((normalize(value).match(/[\p{L}\p{N}]+/gu) ?? [])
  .filter(word => word.length > 1 && !actionStopWords.has(word)));
function sameObligation(a: InboxMessageListItem, b: InboxMessageListItem, sameThread: boolean | "topic") {
  if (a.triage.dueAt && b.triage.dueAt && a.triage.dueAt.slice(0, 10) !== b.triage.dueAt.slice(0, 10)) return false;
  const maxGap = (sameThread === "topic" ? 14 : sameThread ? 7 : 1) * 86_400_000;
  if (!(Math.abs(Date.parse(a.receivedAt) - Date.parse(b.receivedAt)) < maxGap)) return false;
  const actionA = normalize(a.triage.suggestedAction ?? "");
  const actionB = normalize(b.triage.suggestedAction ?? "");
  if (!actionA || !actionB || placeholderAction.test(actionA) || placeholderAction.test(actionB)) return false;
  if (actionA === actionB) return true;
  const wordsA = actionWords(actionA);
  const wordsB = actionWords(actionB);
  const numbersA = [...wordsA].filter(word => /^\d+$/.test(word));
  const numbersB = [...wordsB].filter(word => /^\d+$/.test(word));
  if (numbersA.length && numbersB.length &&
      (numbersA.some(word => !numbersB.includes(word)) || numbersB.some(word => !numbersA.includes(word)))) return false;
  const common = [...wordsA].filter(word => wordsB.has(word)).length;
  return common >= 4 && common >= Math.min(wordsA.size, wordsB.size) * 0.6;
}
/** The quoted procedure or item a notice is about, such as 「国民年金保険料学生…」. */
function subjectTopic(mail: InboxMessageListItem) {
  const topic = mail.subject.normalize("NFKC").match(/「([^」]{4,})」|“([^”]{4,})”|"([^"]{4,})"/);
  return topic ? normalize(topic[1] ?? topic[2] ?? topic[3]) : "";
}
/** Group on source evidence plus a matching action. A subject alone can name many requests. */
export function selectTodayEmailObligations(messages: InboxMessageListItem[], now: Date, state?: EmailAttentionState, savedTask?: (mail: InboxMessageListItem) => boolean) {
  const groups = new Set<InboxMessageListItem[]>();
  const candidates = new Map<string, Set<InboxMessageListItem[]>>();
  const thread = (mail: InboxMessageListItem) => mail.accountId && (mail.conversationHeadId || mail.gmailThreadId)
    ? JSON.stringify([mail.accountId, mail.conversationHeadId || mail.gmailThreadId]) : "";
  for (const mail of messages) {
    if (!emailPrimaryAction(mail)) continue;
    // Company and system notices stay in Inbox unless they carry a deadline with a consequence;
    // list mail needs a reply request or a deadline. A pinned email always stays.
    if (!senderEarnsToday(mail) && !mail.isPinned && !emailHasState(mail, state?.pinned)) continue;
    const sender = normalize(mail.normalizedFromEmail ?? mail.fromEmail);
    const subject = normalize(mail.subject).replace(/^(?:(?:re|fwd?|fw)\s*:\s*)+/i, "");
    const threadKey = thread(mail);
    const topicKey = sender && subjectTopic(mail) ? JSON.stringify(["topic", sender, subjectTopic(mail)]) : "";
    const keys = [threadKey, topicKey, sender && subject ? JSON.stringify(["sender", sender, subject]) : ""].filter(Boolean);
    const matches = [...new Set(keys.flatMap(key => [...(candidates.get(key) ?? [])]))];
    // One sender's notices about the same named procedure are one obligation, like a thread.
    const related = (item: InboxMessageListItem): boolean | "topic" => Boolean(threadKey && thread(item) === threadKey) ||
      (Boolean(topicKey && normalize(item.normalizedFromEmail ?? item.fromEmail) === sender && subjectTopic(item) === subjectTopic(mail)) && "topic");
    const group = matches.find(rows => rows.every(item => sameObligation(item, mail, related(item)))) ?? [];
    group.push(mail);
    groups.add(group);
    for (const key of keys) {
      const indexed = candidates.get(key) ?? new Set<InboxMessageListItem[]>();
      indexed.add(group);
      candidates.set(key, indexed);
    }
  }
  const rank = (mail: InboxMessageListItem) => ["draft_ready", "failed", "delivery_problem"].includes(mail.replyState) ? 3
    : mail.isPinned || emailHasState(mail, state?.pinned) ? 2
    : emailPrimaryAction(mail) === "reply" && asksForReply.test(mail.triage.suggestedAction) ? 1 : 0;
  return [...groups].flatMap(group => {
    // Done or Dismissed settles the obligation as it stood. The same request
    // arriving again afterwards is a new reminder, not the settled one.
    const settledAt = Math.max(-Infinity, ...group.flatMap(mail =>
      [emailStateTime(mail, state?.done), emailStateTime(mail, state?.dismissed)].filter(time => time !== undefined)));
    const open = group.filter(mail => !emailHasState(mail, state?.done) && !emailHasState(mail, state?.dismissed) &&
      (settledAt === -Infinity || Date.parse(mail.receivedAt) > settledAt));
    const representedByTask = open.some(mail => emailPrimaryAction(mail) === "task" && savedTask?.(mail));
    return open.filter(mail => (!representedByTask || emailPrimaryAction(mail) !== "task") && needsAttentionToday(mail, now, state)).sort((a, b) =>
      rank(b) - rank(a) || emailActivity(b).localeCompare(emailActivity(a))).slice(0, 1);
  });
}
function calendarEventDateKey(startsAt: string): string | undefined {
  if (/^\d{4}-\d{2}-\d{2}(?:$|T.*[+-]\d{2}:\d{2}$)/.test(startsAt)) return startsAt.slice(0, 10);
  const parsed = new Date(startsAt);
  if (Number.isNaN(parsed.getTime())) return undefined;
  return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, "0")}-${String(parsed.getDate()).padStart(2, "0")}`;
}
export function calendarProposalEventKey(packet: ReviewPacketSummary): string | undefined {
  if (packet.identityConflicts?.length || packet.conflicts?.length || packet.mutations.length !== 1) return undefined;
  const mutation = packet.mutations[0];
  if (mutation.kind !== "create_calendar_item" || !mutation.calendarItem?.title || !mutation.calendarItem?.startsAt) return undefined;
  const title = calendarTitle(mutation.calendarItem.title);
  const date = calendarEventDateKey(mutation.calendarItem.startsAt);
  if (!title || !date) return undefined;
  return `${title}::${date}`;
}
export function calendarProposalScore(packet: ReviewPacketSummary, pinned: boolean): number[] {
  const item = packet.mutations[0]?.calendarItem as
    | (NonNullable<ReviewPacketSummary["mutations"][number]["calendarItem"]> & { endsAt?: string; notes?: string })
    | undefined;
  return [
    pinned ? 1 : 0,
    packet.userEditedFields?.length ? 1 : 0,
    item && !item.allDay ? 1 : 0,
    item?.endsAt ? 1 : 0,
    item?.location?.trim() ? 1 : 0,
    item?.notes?.trim() ? 1 : 0,
    Date.parse(packet.updatedAt) || 0,
  ];
}
export function proposalPrimaryAction(packet: ReviewPacketSummary): "conflict" | "proposal" {
  return packet.identityConflicts?.length || packet.conflicts?.length ? "conflict" : "proposal";
}
function futureCalendarOccurrence(event: { startsAt?: string; allDay?: boolean }, now: Date) {
  if (!event.startsAt) return false;
  if (!event.allDay) return Date.parse(event.startsAt) > now.getTime();
  const date = event.startsAt.slice(0, 10);
  return Date.parse(date + "T00:00:00") > new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime();
}
type ActivityOccurrence = Parameters<typeof sameProposedOccurrence>[0];
function sameRoomAndBuilding(left = "", right = "") {
  const parts = (location: string) => {
    const text = calendarTitle(location);
    const room = text.match(/\broom \d\w*\b/)?.[0];
    const building = text.match(/\bbuilding \d+\b/)?.[0];
    if (!room || !building) return;
    const qualifiers = text.replace(room, "").replace(building, "").split(" ").filter(word => word && word !== "of");
    return { room, building, qualifiers };
  };
  const a = parts(left), b = parts(right);
  if (!a || !b || a.room !== b.room || a.building !== b.building) return false;
  // One description may add a campus or floor. Two different campuses are not a match.
  return a.qualifiers.every(word => b.qualifiers.includes(word)) || b.qualifiers.every(word => a.qualifiers.includes(word));
}
export function calendarAlreadyContains(calendar: ActivityOccurrence[], candidate: ActivityOccurrence, timeZone?: string) {
  return calendar.some(existing => {
    if (sameProposedOccurrence(candidate, existing)) return true;
    if (candidate.icalUid && existing.icalUid && candidate.icalUid !== existing.icalUid) return false;
    if ((!candidate.location || !existing.location || calendarTitle(candidate.location) === calendarTitle(existing.location)) &&
        sameBookedTravelOccurrence(candidate, existing, timeZone)) return true;
    // Today also recognizes reordered titles for an identified room and building.
    if (Boolean(existing.allDay) !== Boolean(candidate.allDay) || Date.parse(existing.startsAt) !== Date.parse(candidate.startsAt) ||
        (candidate.endsAt && Date.parse(candidate.endsAt) !== Date.parse(existing.endsAt ?? ""))) return false;
    const proposedTitle = calendarTitle(candidate.title).split(" ").filter(token => token.length > 2);
    const savedTitle = new Set(calendarTitle(existing.title).split(" "));
    return proposedTitle.length >= 3 && proposedTitle.every(token => savedTitle.has(token)) &&
      sameRoomAndBuilding(candidate.location, existing.location);
  });
}
/** How long a pending proposal without a calendar date stays on Today after its last update. */
const PROPOSAL_REVIEW_DAYS = 7;
const RETIRED_PROPOSAL_KINDS = new Set(["create_opportunity", "update_opportunity"]);
const WORK_PROPOSAL_KINDS = new Set(["create_plan", "update_plan"]);
/** True when every source email of a proposal comes from a system address (no-reply@, security@ …). */
export function proposalFromAutomatedMail(packet: ReviewPacketSummary) {
  const senders = [packet.source?.email?.sender, ...(packet.sources ?? []).map(source => source.sender)].filter((sender): sender is string => Boolean(sender));
  return senders.length > 0 && senders.every(automatedSenderAddress);
}
function unsolicitedProposalEarnsToday(packet: ReviewPacketSummary) {
  // High priority does not lift a company or system notice onto Today; it stays in Proposals.
  return (packet.priority === "high" && !proposalFromAutomatedMail(packet)) || Boolean(packet.identityConflicts?.length) ||
    packet.mutations.some(mutation => WORK_PROPOSAL_KINDS.has(mutation.kind));
}
export function proposalCalendarChange(mutation: ReviewPacketSummary["mutations"][number]) {
  if (mutation.kind === "update_calendar_item" && mutation.patch) {
    return { ...mutation.patch, location: mutation.patch.location ?? undefined };
  }
  if (mutation.kind === "create_calendar_item") return mutation.calendarItem;
}
export function retainActivityProposal(packet: ReviewPacketSummary, now: Date, pinned: boolean, calendar: ActivityOccurrence[]) {
  if (!["pending", "partially_approved"].includes(packet.status)) return false;
  const source = packet.source?.type;
  if (pinned || source === "manual" || source === "chat" || packet.userEditedFields?.length) return true;
  // Opportunities are a retired surface; an unsolicited one never takes a Today row.
  if (packet.mutations.length && packet.mutations.every(mutation => RETIRED_PROPOSAL_KINDS.has(mutation.kind))) return false;
  // A proposal with no calendar event has no date to expire on, so it stays reviewable for a week.
  // Standalone-task proposals are excluded: the work they describe is shown through its source mail.
  const taskKinds = ["create_task", "update_task"];
  if (!packet.mutations.some(proposalCalendarChange) && packet.mutations.some(mutation => !taskKinds.includes(mutation.kind))) {
    // Unsolicited notes, contacts and similar records wait in Proposals. Today keeps only the
    // ones that need a decision: high priority, an identity conflict, or Project work.
    if (!unsolicitedProposalEarnsToday(packet)) return false;
    const updated = Date.parse(packet.updatedAt);
    return Number.isFinite(updated) && now.getTime() - updated < PROPOSAL_REVIEW_DAYS * 86_400_000;
  }
  return packet.mutations.some(mutation => {
    const event = proposalCalendarChange(mutation);
    if (!event?.title || !event.startsAt || !futureCalendarOccurrence(event, now)) return false;
    if (mutation.kind === "update_calendar_item" || packet.identityConflicts?.length || packet.conflicts?.length) return true;
    return mutation.kind === "create_calendar_item" && !calendarAlreadyContains(calendar, {
      ...event, title: event.title, startsAt: event.startsAt,
    }, packet.calendarTimeZone);
  });
}
export function activityProposalSources(packet: ReviewPacketSummary): string[] {
  return [...new Set([
    packet.source?.messageId, packet.source?.email?.id,
    ...(packet.sources ?? []).map(source => source.id),
    ...(packet.proposalSources ?? []).filter(source => source.relation === "source").map(source => source.emailMessageId),
  ].filter((id): id is string => Boolean(id)))];
}
export function todayCalendarConflictKeys(message: ChatMessage, now: Date) {
  const finding = message.updateFinding;
  if (finding?.dismissed) return [];
  const review = finding?.calendarReview;
  if (review && (review.hasDeletionProposals || !review.occurrences || review.occurrences.some(event => futureCalendarOccurrence(event, now)))) {
    return ["calendar-review:" + review.key];
  }
  const comparison = finding?.calendarComparison;
  if (comparison?.events?.some(event => futureCalendarOccurrence(event, now))) {
    if (comparison.kind === "color" && comparison.suggestedColorId) return [comparison.key];
    if (comparison.kind !== "color" && comparison.events.length > 1 && comparison.events.some(calendarBlocksTime)) {
      return [comparison.key];
    }
  }
  const risks = finding?.scheduleRisks;
  if (risks?.length && risks.every(risk => Date.parse(risk.second.startsAt) > now.getTime() && scheduleRiskStillSupported(risk))) {
    return risks.map(risk => [risk.first, risk.second].map(event => event.id + "@" + event.startsAt).sort().join("|"));
  }
  return [];
}
export function todayCalendarColorGroups(messages: readonly ChatMessage[], now: Date) {
  const groups = new Map<string, { message: ChatMessage; event: CalendarComparison["events"][number] }[]>();
  for (const message of messages) {
    const finding = message.updateFinding;
    const comparison = finding?.calendarComparison;
    const event = comparison?.events[0];
    if (finding?.dismissed || comparison?.kind !== "color" || !comparison.suggestedColorId ||
      comparison.events.length !== 1 || !event || !futureCalendarOccurrence(event, now)) continue;
    const key = JSON.stringify([
      normalize(event.title), normalize(event.organizer ?? ""), event.seriesId ?? "",
      comparison.suggestedCategory, comparison.suggestedColorId, comparison.suggestedColor,
      event.displayColor?.toLowerCase() ?? event.colorId, event.privateLabelId, Boolean(event.canEdit),
    ]);
    const group = groups.get(key) ?? [];
    group.push({ message, event });
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    group.sort((a, b) => Date.parse(a.event.startsAt) - Date.parse(b.event.startsAt));
  }
  return groups;
}
/** An Update drawn from a security alert or a system sender (no-reply@ …); it stays in Updates. */
export function updateFromAutomatedNotice(message: ChatMessage) {
  const source = message.proactive;
  return source?.highlight?.topic === "security" || automatedSenderAddress(source?.sender);
}
export function updatePrimaryAction(message: ChatMessage, actions: SharedUpdateAction[], now: Date): TodayActionKind | undefined {
  const linked = actionsForUpdate(message, actions);
  if (todayCalendarConflictKeys(message, now).length) {
    // Honor a dismissed proposal once no linked decision remains open. Keep independent
    // calendar controls (for example a still-pending occurrence removal) available.
    const review = message.updateFinding?.calendarReview;
    if (review && !review.hasDeletionProposals && linked.some(action => action.state === "dismissed") &&
        !linked.some(action => action.state === "review")) return undefined;
    return "conflict";
  }
  if (linked.some(action => action.state === "review")) return "proposal";
  if (message.calendarGap && linked.length === 0 && futureCalendarOccurrence(message.calendarGap.event, now)) return "proposal";
  // A next step due later today belongs on Today even without a proposal or conflict.
  if (linked.length === 0 && updateDueToday(message.updateFinding?.importance, now)) return "task";
}
