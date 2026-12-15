import { actionsForUpdate, type SharedUpdateAction } from "./shared-update-actions";
import type { ChatMessage, InboxMessageListItem, WorkspaceTask } from "./types";
import { routineUpdateNotice, updateDueToday } from "./manual-updates-importance";
import { localDateKey } from "./today-model";
import { orderedUpdates } from "./update-message";
const comparable = (text: string) => text.normalize("NFKC").replace(/[*_`#]/g, "").replace(/\s+/g, " ").trim().toLocaleLowerCase();
/** Use saved actions, never manufacture a task from a subject or informational summary. */
export function todayEmailAction(message: InboxMessageListItem) {
  return message.triage.suggestedAction.trim();
}
export function todayRequestTaskTitle(message: InboxMessageListItem) {
  return todayEmailAction(message).slice(0, 240).trimEnd();
}
export function todayRequestWasSaved(message: InboxMessageListItem, tasks: WorkspaceTask[]) {
  const ids = [message.id, ...(message.deliveryCopies ?? []).map(copy => copy.id)];
  const title = comparable(todayRequestTaskTitle(message));
  return !!title && tasks.some(task => task.sourceEmailMessageId && ids.includes(task.sourceEmailMessageId) &&
    comparable(task.title) === title);
}
/** A future scheduled start defers work; a future deadline alone does not prevent starting. */
export function todayTaskIsCurrent(task: WorkspaceTask, now: Date) {
  if (task.status !== "open" && task.status !== "in_progress") return false;
  if (task.status === "in_progress") return true;
  const at = task.scheduledStartAt;
  if (!at) return true;
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  const time = /^\d{4}-\d{2}-\d{2}$/.test(at) ? new Date(`${at}T00:00:00`).getTime() : Date.parse(at);
  return !Number.isFinite(time) || time < tomorrow;
}
export function todayManualTaskDate(task: WorkspaceTask) {
  const deadline = task.deadlineDate || task.deadlineAt || task.dueAt;
  return deadline && /^\d{4}-\d{2}-\d{2}$/.test(deadline) ? deadline : localDateKey(deadline);
}
export function todayManualTaskIsDue(task: WorkspaceTask, now: Date) {
  const date = todayManualTaskDate(task);
  const today = localDateKey(now);
  return !!date && !!today && date <= today && todayTaskIsCurrent(task, now);
}
export type TodayActionIdentity = { title: string; emailIds: string[] };
/** A shared subject is insufficient: both source identity and saved action must match. */
export function todayMailDuplicatesWork(message: InboxMessageListItem, work: TodayActionIdentity[]) {
  const ids = [message.id, ...(message.deliveryCopies ?? []).map(copy => copy.id)];
  const action = comparable(todayEmailAction(message));
  return !!action && work.some(item => item.emailIds.some(id => ids.includes(id)) && comparable(item.title) === action);
}
/** Only the Today preview is curated. Published Updates history remains intact. */
export function todayChangeUpdates(messages: ChatMessage[], actions: TodayActionIdentity[], taskUpdateIds: string[], now: Date = new Date(), linkedActions: SharedUpdateAction[] = []) {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  const actionSources = new Set(actions.flatMap(action => action.emailIds));
  const situations = new Set<string>();
  const scheduleReviews = new Set<string>();
  return orderedUpdates(messages).filter(message => {
    const at = Date.parse(message.createdAt ?? "");
    const linked = actionsForUpdate(message, linkedActions);
    const finding = message.updateFinding;
    const calendarConflict = finding?.calendarReview || finding?.calendarComparison || finding?.scheduleRisks?.length;
    const personalRequest = finding?.importance?.category === "personal_request" && finding.sources.some(source =>
      source.type === "email" && source.quotes?.some(quote => quote.trim().length >= 8) && actionSources.has(source.id));
    const pending = linked.some(action => action.state === "review") || calendarConflict || personalRequest || message.calendarGap && linked.length === 0 ||
      updateDueToday(finding?.importance, now);
    if (!Number.isFinite(at) || at >= end || at < start && !pending) return false;
    if (message.recurringPublication) return true;
    const reviewKey = finding?.calendarReview?.key;
    // Even a dismissed latest version supersedes earlier publications of this review.
    if (reviewKey && scheduleReviews.has(reviewKey)) return false;
    if (reviewKey) scheduleReviews.add(reviewKey);
    const highlightOrFinding = finding ?? message.proactive?.highlight;
    const summary = highlightOrFinding?.summary ?? message.body;
    if (finding?.dismissed || !calendarConflict && routineUpdateNotice(summary)) return false;
    const situation = message.updateThread?.rootId ?? highlightOrFinding?.importance?.situationKey;
    // Newest saved facts represent a situation on Today; every version stays in history.
    if (situation && situations.has(situation)) return false;
    if (situation) situations.add(situation);
    const emailIds = message.updateFinding?.sources.filter(source => source.type === "email").map(source => source.id)
      ?? (message.proactive ? [message.proactive.sourceMessageId] : []);
    const sameAction = actions.some(action => comparable(action.title) === comparable(summary) &&
      action.emailIds.some(id => emailIds.includes(id)));
    const hasSharedAction=actionsForUpdate(message,linkedActions).length>0;
    if (sameAction && !hasSharedAction && !calendarConflict) return false;
    const highlight = message.proactive?.highlight;
    // Attention notices already represented as work need no second reminder.
    // A development/opportunity from the same email can still carry new information.
    const attentionSources = new Set([message.proactive?.sourceMessageId, ...(highlight?.evidence ?? []).map(item => item.messageId)].filter((id): id is string => !!id));
    if (!hasSharedAction && highlight?.kind === "attention" && (
      (attentionSources.size === 1 && taskUpdateIds.includes(message.id)) ||
      (attentionSources.size > 0 && [...attentionSources].every(id => actionSources.has(id)))
    )) return false;
    return true;
  });
}
