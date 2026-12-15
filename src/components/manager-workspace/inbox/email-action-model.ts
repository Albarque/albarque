import type { EmailTriageV2, EmailMessageCommand, InboxMessageListItem, RoutedEmailMessage } from "@/lib/types";
import { inboxMessageDrafts, inboxMessageDraft, getMessageTriage } from "./inbox-fallback-projection";
import { formatTriageLabel, formatShortDate } from "./inbox-format";
import { mailStatusFor } from "@/lib/manual-triage-decision";
import { localizedCopy } from "@/lib/preferences";
export function shouldWarnMissingAttachment(message: InboxMessageListItem) {
  const draftText = inboxMessageDrafts(message)
    .map((draft) => draft.suggestedReply)
    .join("\n");
  const sourceText = `${message.subject} ${message.cardPreview || message.preview}`;
  return (
    (message.attachments?.length ?? 0) === 0 &&
    /\b(attach|attached|attachment|enclosed)\b/i.test(
      `${draftText}\n${sourceText}`,
    )
  );
}
export function buildEmailTriagePresentation(
  message: RoutedEmailMessage,
  triage: EmailTriageV2,
) {
  const chips: string[] = [];
  if (triage.dueAt && triage.queue !== "waiting") {
    const due = formatShortDate(triage.dueAt);
    if (due) chips.push(`Due ${due}`);
  }
  for (const flag of triage.flags) {
    chips.push(formatTriageLabel(flag));
  }
  const customLabels = triage.labels.filter(
    (label) =>
      label.kind === "custom" && label.status === "active" && !label.isHidden,
  );
  for (const label of customLabels.slice(0, 2)) {
    chips.push(label.name);
  }
  if (customLabels.length > 2) {
    chips.push(`+${customLabels.length - 2} labels`);
  }

  return {
    chips: Array.from(new Set(chips)),
    statusLabel: getOutcomeStatusLabel(triage),
    nextStep: getOutcomeNextStep(message, triage),
  };
}
function isMessageInFocus(message: RoutedEmailMessage) {
  const triage = getMessageTriage(message);
  if (triage.disposition !== "inbox") return false;
  if (triage.priority === "high" && triage.queue !== "fyi") return true;
  if (triage.flags.length > 0) return true;
  if (!triage.dueAt) return false;
  const due = new Date(triage.dueAt);
  return (
    !Number.isNaN(due.getTime()) &&
    due.getTime() <= Date.now() + 7 * 24 * 60 * 60 * 1000
  );
}
function getOutcomeStatusLabel(
  triage: EmailTriageV2,
) {
  if (triage.disposition === "spam") return "workflows.spam";
  if (triage.disposition === "trash") return "workflows.trash";
  if (triage.disposition === "archived") return "workflows.done";
  if (triage.queue === "needs_reply") return "needsAttention";
  if (triage.queue === "to_do") return "needsAttention";
  if (triage.queue === "review") return "needsAttention";
  return "workflows.fyi";
}
function getOutcomeNextStep(
  message: RoutedEmailMessage,
  triage: EmailTriageV2,
) {
  if (triage.disposition === "spam")
    return "spam";
  if (triage.disposition === "trash" || triage.disposition === "archived")
    return "restore";
  if (isNoActionAutomatedMessage(message, triage))
    return "clear";
  if (triage.queue === "needs_reply") return "reply";
  if (triage.queue === "to_do")
    return "action";
  if (triage.queue === "review") return "review";
  return "fyi";
}
function isNoActionAutomatedMessage(
  message: RoutedEmailMessage,
  triage: EmailTriageV2,
) {
  if (triage.disposition !== "inbox") return false;
  if (triage.queue === "review") return false;
  if (
    triage.dueAt ||
    triage.flags.some(
      (flag) =>
        flag === "deadline" ||
        flag === "risk" ||
        flag === "security" ||
        flag === "vip",
    )
  ) {
    return false;
  }

  const labelSlugs = new Set(triage.labels.map((label) => label.slug));
  const sender = `${message.fromEmail} ${message.sender ?? ""}`.toLowerCase();
  const text =
    `${message.subject} ${triage.summary} ${message.cardPreview || message.preview} ${triage.reason}`.toLowerCase();
  const automatedSender =
    /\b(no[-_ ]?reply|do[-_ ]?not[-_ ]?reply|notifications?|automated|mailer-daemon)\b/.test(
      sender,
    );
  const automatedLabel = labelSlugs.has("update_automated");
  const concreteIssue =
    /\b(action required|reply required|respond|confirm your|verify|verification|security|risk|incident|outage|failed|failure|error|disabled|suspended|overdue|build failed|deployment failed)\b/.test(
      text,
    );

  return (automatedSender || automatedLabel) && !concreteIssue;
}
function isEmailOutcomeAction(
  action: EmailOutcomeAction | null,
): action is EmailOutcomeAction {
  return action !== null;
}
export type EmailOutcomeAction = {
  kind:
    | "auto_draft"
    | "command"
    | "details"
    | "draft"
    | "forward"
    | "manual_reply"
    | "open"
    | "open_draft"
    | "review_route";
  label: string;
  command?: EmailMessageCommand;
  draftId?: string;
  helpText?: string;
  ariaLabel?: string;
};
type EmailMessageActionModel = {
  canDraft: boolean;
  replyActions: EmailOutcomeAction[];
  workAction?: EmailOutcomeAction;
  openAction?: EmailOutcomeAction;
  supportActions: EmailOutcomeAction[];
  moveActions: EmailOutcomeAction[];
  detailsAction?: EmailOutcomeAction;
  dangerActions: EmailOutcomeAction[];
};
export function isDangerEmailCardAction(action: EmailOutcomeAction) {
  return action.command === "mark_spam" || action.command === "mark_trash";
}
export function replySubjectForMessage(subject: string) {
  const cleanSubject = subject.trim() || "(no subject)";
  return /^re:/iu.test(cleanSubject) ? cleanSubject : "Re: " + cleanSubject;
}
export function forwardSubjectForMessage(subject: string) {
  const cleanSubject = subject.trim() || "(no subject)";
  return /^fwd?:/iu.test(cleanSubject) ? cleanSubject : "Fwd: " + cleanSubject;
}
export function buildForwardPreview(message: InboxMessageListItem, fullBody?: string) {
  return [
    "From: " + message.sender,
    "To: " + (message.recipients.join(", ") || "Unknown"),
    ...(message.cc?.length ? ["Cc: " + message.cc.join(", ")] : []),
    "Subject: " + (message.subject || "(no subject)"),
    "",
    fullBody?.trim() || message.preview || "",
  ].join("\n");
}
export function getEmailMessageActionModelV2(
  message: InboxMessageListItem,
  triage: EmailTriageV2,
  locale?: string,
): EmailMessageActionModel {
  const lc = (en: string, zh: string, ja: string) => localizedCopy(locale, en, zh, ja);
  const detailsAction: EmailOutcomeAction = {
    kind: "details",
    label: lc("Triage details", "分类详情", "仕分けの詳細"),
  };
  const openAction: EmailOutcomeAction = {
    kind: "open",
    label: lc("Open", "打开", "開く"),
    ariaLabel: lc("Open message", "打开邮件", "メールを開く"),
    helpText: lc("Open full message", "打开完整邮件", "メール全文を開く"),
  };
  const moveToDoneAction: EmailOutcomeAction = {
    kind: "command",
    label: lc("Done", "已归档", "アーカイブ"),
    command: "archive",
  };
  const moveToFyiAction: EmailOutcomeAction = {
    kind: "command",
    label: lc("FYI", "FYI", "参考情報"),
    command: "mark_fyi",
  };
  const moveToSuggestionsAction: EmailOutcomeAction = {
    kind: "command",
    label: lc("Needs action", "需要行动", "アクションが必要"),
    command: "mark_suggestions",
  };
  const moveToImportantAction: EmailOutcomeAction = {
    kind: "command",
    label: lc("For review", "待查看", "レビューが必要"),
    command: "mark_important",
  };
  const spamAction: EmailOutcomeAction = {
    kind: "command",
    label: lc("Mark as spam", "标记为垃圾邮件", "スパムにする"),
    command: "mark_spam",
  };
  const deleteAction: EmailOutcomeAction = {
    kind: "command",
    label: lc("Delete", "删除", "削除"),
    command: "mark_trash",
    helpText: lc("Moves this email to Trash.", "将这封邮件移到回收站。", "このメールをごみ箱に移動します。"),
  };
  const permanentDeleteAction: EmailOutcomeAction = {
    kind: "command",
    label: lc("Delete forever", "永久删除", "完全に削除"),
    command: "permanent_delete",
    helpText:
      lc("Permanently deletes this email from your Gmail trash. This cannot be undone.", "从 Gmail 回收站中永久删除这封邮件。此操作无法撤销。", "Gmail のごみ箱からこのメールを完全に削除します。元に戻せません。"),
  };
  const replyDraft = inboxMessageDraft(message, "reply");
  const forwardDraft = inboxMessageDraft(message, "forward");
  const writeReplyAction: EmailOutcomeAction = {
    kind: "manual_reply",
    label: lc("Write reply", "写回复", "返信を書く"),
  };
  const autoDraftAction: EmailOutcomeAction = {
    kind: "auto_draft",
    label: lc("Ask Albarque to draft", "让 Albarque 起草", "Albarque に下書きを依頼"),
  };
  const forwardAction: EmailOutcomeAction = forwardDraft
    ? {
        kind: "open_draft",
        label: lc("Open forward draft", "打开转发草稿", "転送の下書きを開く"),
        draftId: forwardDraft.id,
      }
    : { kind: "forward", label: lc("Forward", "转发", "転送") };
  const openReviewAction: EmailOutcomeAction = {
    kind: "review_route",
    label: lc("Open in Proposals", "在提案中打开", "提案で開く"),
  };
  const restoreAction: EmailOutcomeAction = {
    kind: "command",
    label: lc("Return to Important", "移回待查看", "レビューに戻す"),
    command: "restore",
  };
  const notSpamAction: EmailOutcomeAction = {
    kind: "command",
    label: lc("Not spam", "不是垃圾邮件", "スパムではない"),
    command: "not_spam",
  };
  const canDraft = triage.disposition === "inbox";
  const hasTerminalSourceDraft = inboxMessageDrafts(message).some((draft) =>
    ["sent", "delivered", "rejected"].includes(draft.state),
  );
  const replyDraftIsProtected =
    replyDraft?.state === "sending" || replyDraft?.state === "delivery_unknown";
  // A read-only Outlook account cannot send, so it offers no reply or forward.
  const sendDisabled = message.accountSendDisabled === true;
  const canShowReplyActions =
    canDraft && !sendDisabled && (!hasTerminalSourceDraft || triage.queue === "waiting") && !replyDraftIsProtected;
  const defaultReplyActions: EmailOutcomeAction[] = !canShowReplyActions
    ? []
    : replyDraft && !["sent", "delivered", "rejected"].includes(replyDraft.state)
      ? [
          {
            kind: "open_draft",
            label: lc("Open reply draft", "打开回复草稿", "返信の下書きを開く"),
            draftId: replyDraft.id,
          },
        ]
      : [writeReplyAction, autoDraftAction];

  function identityForAction(action: EmailOutcomeAction) {
    return action.command ?? `${action.kind}:${action.label}`;
  }

  function currentWorkflowDestination() {
    if (triage.disposition !== "inbox") return null;
    return triage.queue === "waiting" ? "fyi" : mailStatusFor(triage);
  }

  function workflowMoveActions() {
    const currentDestination = currentWorkflowDestination();
    if (!currentDestination) return [];
    return [
      { destination: "suggestions", action: moveToSuggestionsAction },
      { destination: "important", action: moveToImportantAction },
      { destination: "fyi", action: moveToFyiAction },
      { destination: "done", action: moveToDoneAction },
    ].filter(({ destination }) => destination !== currentDestination).map(({ action }) => action);
  }

  function uniqueActions(actions: EmailOutcomeAction[]) {
    const actionsById = new Map<string, EmailOutcomeAction>();
    for (const action of actions) {
      const identity = identityForAction(action);
      if (actionsById.has(identity)) continue;
      actionsById.set(identity, action);
    }
    return Array.from(actionsById.values());
  }

  function build({
    workAction,
    replyActions = defaultReplyActions,
    supportActions = [],
    dangerActions = [spamAction, deleteAction],
    details = detailsAction,
    includeOpen = triage.disposition !== "system_hidden",
    includeMoveActions = triage.disposition === "inbox",
  }: {
    workAction?: EmailOutcomeAction;
    replyActions?: EmailOutcomeAction[];
    supportActions?: EmailOutcomeAction[];
    dangerActions?: EmailOutcomeAction[];
    details?: EmailOutcomeAction;
    includeOpen?: boolean;
    includeMoveActions?: boolean;
  } = {}): EmailMessageActionModel {
    const sends = (action: EmailOutcomeAction | undefined) =>
      action !== undefined && ["manual_reply", "auto_draft", "draft", "open_draft", "forward"].includes(action.kind);
    return {
      canDraft,
      replyActions: uniqueActions(sendDisabled ? [] : replyActions),
      workAction: sendDisabled && sends(workAction) ? undefined : workAction,
      openAction: includeOpen ? openAction : undefined,
      supportActions: uniqueActions([
        ...(canDraft && !hasTerminalSourceDraft && !sendDisabled ? [forwardAction] : []),
        ...(sendDisabled ? supportActions.filter((action) => !sends(action)) : supportActions),
      ]),
      moveActions: includeMoveActions ? workflowMoveActions() : [],
      detailsAction: details,
      dangerActions,
    };
  }

  if (triage.disposition === "spam") {
    return {
      canDraft: false,
      replyActions: [],
      workAction: notSpamAction,
      openAction,
      supportActions: [],
      moveActions: [],
      detailsAction,
      dangerActions: [deleteAction],
    };
  }

  if (triage.disposition === "trash") {
    return {
      canDraft: false,
      replyActions: [],
      workAction: restoreAction,
      openAction,
      supportActions: [],
      moveActions: [],
      detailsAction,
      dangerActions: [permanentDeleteAction],
    };
  }

  if (triage.disposition === "archived") {
    return {
      canDraft: false,
      replyActions: [],
      workAction: restoreAction,
      openAction,
      supportActions: [],
      moveActions: [],
      detailsAction,
      dangerActions: [deleteAction],
    };
  }

  if (triage.disposition === "system_hidden") {
    return {
      canDraft: false,
      replyActions: [],
      supportActions: [],
      moveActions: [],
      detailsAction,
      dangerActions: [],
    };
  }

  if (message.replyState === "delivery_problem") {
    return build();
  }

  if (message.replyState === "draft_ready") {
    return build();
  }

  if (message.replyState === "sending") {
    return build({
      includeMoveActions: false,
      dangerActions: [],
      supportActions: [],
    });
  }

  if (message.replyState === "sent") {
    return build({ includeMoveActions: false, dangerActions: [] });
  }

  if (
    message.workState === "pending_review" ||
    message.workState === "pending" ||
    message.workState === "approved" ||
    message.workState === "applied"
  ) {
    return build({
      workAction: openReviewAction,
    });
  }

  return build();
}
