import { inboxAccountIds, type InboxQuery } from "@/lib/inbox-query";
import type { EmailTriageV2, InboxMessageListItem, InboxRecommendedAction, MailStatus, PendingEmailDraft, RoutedEmailMessage } from "@/lib/types";
import { emptyInboxCounts, type InboxPage } from "../inbox-cache";
import { formatShortDate } from "./inbox-format";
import { mailStatusFor } from "@/lib/triage-decision";
export function buildFallbackInboxPage(
  messages: RoutedEmailMessage[],
  workflows: MailStatus[],
  categories: string[],
  accountIds: string[] = [],
): InboxPage {
  const page = buildFallbackInboxItems(accountIds.length ? messages.filter(message => message.accountId && accountIds.includes(message.accountId)) : messages);
  return filterInboxPage(page, workflows, categories);
}

/** A partial list for the next filter, never a page to paginate, cache or count as complete. */
export function previewInboxFilter(page: InboxPage, from: InboxQuery, to: InboxQuery): InboxPage | null {
  if (from.q !== to.q || from.sort !== to.sort || from.snoozed !== to.snoozed || from.muted !== to.muted ||
      from.conversations !== to.conversations || from.includeOutgoing !== to.includeOutgoing ||
      inboxAccountIds(from).join() !== inboxAccountIds(to).join()) return null;

  // The server checks every message in a conversation. A head label proves inclusion, but
  // its absence cannot prove a new exclusion. Existing exclusions were already checked.
  if (to.conversations && to.category.some(token => token.startsWith("!") && !from.category.includes(token))) return null;
  const previous = from.category.filter(token => !token.startsWith("!"));
  const included = previous.length && previous.every(token => to.category.includes(token));
  const categories = included ? to.category.filter(token => token.startsWith("!")) : to.category;
  const preview = filterInboxPage(page, to.workflows, categories, to);
  return preview.messages.length ? preview : null;
}

function filterInboxPage(page: InboxPage, workflows: MailStatus[], categories: string[], preview?: InboxQuery): InboxPage {
  const included = categories.filter(category => !category.startsWith("!"));
  const excluded = categories.filter(category => category.startsWith("!")).map(category => category.slice(1));
  const visibleMessages = page.messages.filter((message) => {
    if (preview && ((preview.unread && !message.isUnread) || (preview.flagged && !message.isFlagged) ||
        (preview.priority !== "all" && message.triage.priority !== preview.priority) ||
        (preview.flag !== "all" && !message.triage.flags.includes(preview.flag)))) return false;
    const matchesWorkflow = !categories.includes("!") && (workflows.length === 0 || workflows.includes(message.workflowState) || (message.workflowState === "waiting" && workflows.includes("fyi")));
    const matchesLabel = (values: string[]) => message.triage.labels.some(label =>
      label.kind === "custom" && (label.assignmentState === undefined || label.assignmentState === "applied") &&
      (values.includes(label.slug) || values.includes(label.id)));
    const matchesCategory = (included.length === 0 || matchesLabel(included)) && !matchesLabel(excluded);
    return matchesWorkflow && matchesCategory;
  });
  return {
    counts: preview ? emptyInboxCounts() : page.counts,
    unreadCounts: preview ? emptyInboxCounts() : page.unreadCounts,
    countsExact: false,
    hasPinned: visibleMessages.some((message) => message.isPinned === true),
    hasUnpinned: visibleMessages.some((message) => message.isPinned !== true),
    messages: visibleMessages,
  };
}
export function inboxMessageDrafts(
  message: Pick<RoutedEmailMessage, "drafts" | "draft">,
) {
  return message.drafts?.length
    ? message.drafts
    : message.draft
      ? [message.draft]
      : [];
}
export function inboxDraftKind(draft: PendingEmailDraft) {
  return draft.draftKind ?? "reply";
}
export function inboxMessageDraft(
  message: Pick<RoutedEmailMessage, "drafts" | "draft">,
  kind: "reply" | "forward",
) {
  return inboxMessageDrafts(message).find(
    (draft) => inboxDraftKind(draft) === kind,
  );
}
export function withInboxMessageDraft<T extends RoutedEmailMessage>(
  message: T,
  draft: PendingEmailDraft,
) {
  const drafts = inboxMessageDrafts(message)
    .filter(
      (item) =>
        item.id !== draft.id && inboxDraftKind(item) !== inboxDraftKind(draft),
    )
    .concat(draft);
  return { ...message, drafts, draft: undefined };
}
export function withoutInboxMessageDraft(
  message: RoutedEmailMessage,
  draftId: string,
) {
  return {
    ...message,
    drafts: inboxMessageDrafts(message).filter((draft) => draft.id !== draftId),
    draft: undefined,
  };
}
export function buildFallbackInboxItems(messages: RoutedEmailMessage[]): InboxPage {
  const counts = emptyInboxCounts();
  const unreadCounts = emptyInboxCounts();
  const items = messages.map((message) => {
    const triage = getMessageTriage(message);
    const workflowState = fallbackWorkflowState(message);
    counts[workflowState] += 1;
    if (message.isUnread === true) {
      unreadCounts[workflowState] += 1;
    }
    const replyState = fallbackReplyState(
      inboxMessageDraft(message, "reply")?.state,
    );
    const recommendedAction = fallbackRecommendedAction(message, replyState);
    return {
      ...message,
      workflowState,
      recommendedAction,
      urgencyReasons: fallbackUrgencyReasons(triage),
      managerSentence: fallbackManagerSentence(
        message,
        recommendedAction,
        workflowState,
      ),
      replyState,
      workState: "none",
      linkedRecordCount: 0,
      updatedAt: triage.updatedAt,
    } satisfies InboxMessageListItem;
  });

  return {
    counts,
    unreadCounts,
    hasPinned: items.some((message) => message.isPinned === true),
    hasUnpinned: items.some((message) => message.isPinned !== true),
    messages: items.sort(
      (left, right) =>
        right.receivedAt.localeCompare(left.receivedAt) ||
        right.id.localeCompare(left.id),
    ),
  };
}
function fallbackWorkflowState(message: RoutedEmailMessage): MailStatus {
  return mailStatusFor(getMessageTriage(message));
}
function fallbackReplyState(
  state: PendingEmailDraft["state"] | undefined,
): InboxMessageListItem["replyState"] {
  if (state === "draft") return "draft_ready";
  if (state === "sending") return "sending";
  if (state === "sent" || state === "delivered") return "sent";
  if (state === "failed") return "failed";
  if (
    state === "bounced" ||
    state === "complained" ||
    state === "delivery_unknown"
  )
    return "delivery_problem";
  return "none";
}
function fallbackRecommendedAction(
  message: RoutedEmailMessage,
  replyState: InboxMessageListItem["replyState"],
): InboxRecommendedAction {
  const triage = getMessageTriage(message);
  if (triage.disposition !== "inbox") return "none";
  if (replyState === "delivery_problem" || triage.queue === "needs_reply")
    return "reply";
  if (triage.queue === "to_do") return "create_work";
  if (triage.queue === "review") return "review";
  return "none";
}
function fallbackManagerSentence(
  message: RoutedEmailMessage,
  action: InboxRecommendedAction,
  workflowState: MailStatus,
) {
  const shouldShowSummary =
    workflowState === "suggestions" ||
    workflowState === "important" ||
    action === "reply" ||
    action === "create_work" ||
    action === "review";
  const summary = getMessageTriage(message).summary?.trim();
  if (shouldShowSummary && summary) return summary;
  if (action === "reply") return "Alba thinks this needs a reply.";
  if (action === "create_work")
    return "Alba found work that can be drafted for Review.";
  if (action === "review")
    return "Alba needs your judgment on this message.";
  return "";
}
export function fallbackUrgencyReasons(triage: EmailTriageV2) {
  const reasons: string[] = [];
  if (triage.flags.includes("deadline"))
    reasons.push(
      triage.dueAt ? `Due ${formatShortDate(triage.dueAt)}` : "Deadline",
    );
  if (triage.flags.includes("security")) reasons.push("Security");
  if (triage.flags.includes("risk")) reasons.push("Risk");
  if (triage.flags.includes("vip")) reasons.push("VIP");
  if (triage.dueAt && !reasons.some((reason) => reason.startsWith("Due ")))
    reasons.push(`Due ${formatShortDate(triage.dueAt)}`);
  return reasons;
}
export function getMessageTriage(message: RoutedEmailMessage): EmailTriageV2 {
  if (message.triage) return message.triage;

  return {
    queue: "fyi",
    priority: "low",
    disposition: "inbox",
    flags: [],
    reason: "Missing v2 triage metadata.",
    summary: message.subject || "Routed email",
    suggestedAction: "Archive when done.",
    labels: [],
    suggestedLabels: [],
    dismissedLabels: [],
    source: "fallback",
    userLockedFields: [],
    version: 2,
  };
}
