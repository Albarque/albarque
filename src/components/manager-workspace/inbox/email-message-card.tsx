"use client";
import type { createReaderActions } from "./reader-actions";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useProductTransport } from "@/lib/product-transport/context";
import { onChange } from "@/lib/change-events";
import { startBackoffPolling } from "@/lib/visible-polling";
import { EmailDraftQualityNotice } from "../EmailDraftQualityNotice";
import { mailStatusFor } from "@/lib/manual-triage-decision";
import { ConversationStatus } from "@/components/email/ConversationStatus";
import { EmailProjectPicker } from "./email-project-picker";
import { useEffectEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { localizedCopy } from "@/lib/preferences";
import { ReadWithAiSender } from "@/components/email/ReadWithAiSender";
import { smtpSenderCheckPendingReason } from "@/lib/smtp-sender-check";
import { localDateKey } from "@/lib/today-model";
import { AlarmClock, AlarmClockOff, ArrowDownUp, Check, ChevronDown, FileText, Flag, Forward, Inbox, MoreHorizontal, Pin, RefreshCw, ReplyAll, Send, Target, X } from "lucide-react";
import { ReplyPresentationEditor } from "./reply-presentation-editor";
import type { DraftRecipientUpdate } from "@/lib/email-draft-recipients";
import { DraftAttachments, useDraftFileInput, useQueuedDraftAttachments } from "@/components/email/draft-attachments";
import { EmailDraftCard } from "@/components/manager-desk/email-draft-card";
import { useEmailSendSafety } from "@/components/email/email-send-safety-context";
import { formatRelativeDate } from "@/components/manager-desk/helpers";
import type { GenerateDraftResult } from "@/components/manager-desk-workflows";
import { Banner } from "@/components/primitives/Banner";
import { useOptionalToast } from "@/components/primitives/Toast";
import { navigateClient } from "@/lib/client-navigation";
import { ApiError } from "@/lib/api/client";
import { detectEmailLanguage } from "@/lib/email-language";
import { ComposeSignatureEditor } from "./compose-signature-editor";
import { normalizeEmailDraftSignature, resolveReplyStyle } from "@/lib/manual-email-drafting-preferences";
import { useRecipientSuggestions } from "./use-recipient-suggestions";
import { EmailRevision } from "./email-revision";
import { splitForwardDraft } from "@/lib/email-forward-draft-body";
import { loadClientResource, readClientResource } from "@/lib/client-resource-cache";
import type { EmailDraftingPreferences, EmailDraftSignature, EmailLabelSummary, EmailTriagePatch, RoutedEmailMessage, EmailMessageCommand, MailStatus, InboxMessageBody, InboxMessageDetail, InboxMessageListItem, PendingEmailDraft } from "@/lib/types";
import { isCompactInboxViewport, canPinInboxMessage, inboxAccountBadgeLabel } from "./inbox-format";
import type { InlineEmailPanel, CompactInboxAction } from "./inbox-types";
import { toComposeRecipients, mergeComposeRecipients, RecipientInput } from "./compose";
import type { ComposeRecipient } from "./compose";
import { inboxMessageDrafts, inboxDraftKind, inboxMessageDraft, fallbackUrgencyReasons, getMessageTriage } from "./inbox-fallback-projection";
import { Sparkles } from "lucide-react";
import { createPortal } from "react-dom";
import { ActionMenu } from "./action-menu";
import { useRecordSuggestion } from "@/components/today/RecordSuggestionAction";
import { MoveToFolderDialog, moveTargets } from "./move-to-folder-dialog";
import { NotificationRuleSuggestion } from "./notification-rule-suggestion";
import { useMailFolders } from "@/lib/mail-folders-client";
import { EmailFormatEditor } from "./email-format-editor";
import { savedReplyRecipientName } from "@/lib/email-saved-replies";
import { SnoozeDialog } from "@/components/primitives/SnoozePicker";
import { isSnoozed, snoozeReturnLabel } from "@/lib/snooze";
import { canToggleInboxMute, inboxMuteArchives, undoInboxMute } from "./inbox-mute";
import { shouldWarnMissingAttachment, buildEmailTriagePresentation, isDangerEmailCardAction, replySubjectForMessage, forwardSubjectForMessage, buildForwardPreview, getEmailMessageActionModelV2 } from "./email-action-model";
import type { EmailOutcomeAction } from "./email-action-model";
import { uniqueEmailAttachments, buildFallbackEmailThread } from "./email-thread";
import { EmailConversationReader, type ConversationMessageAction } from "@/components/email/EmailConversationReader";
import { composeTargetDate, composeTargetFrom, forwardTargetPreview, quotedReplyText, type ComposeTarget } from "./compose-target";
function openReviewRoute() {
  const parts = window.location.pathname.split("/").filter(Boolean);
  const localePrefix = parts[0] && parts[0].length <= 5 ? `/${parts[0]}` : "";
  navigateClient(`${localePrefix}/inbox`);
}
/**
 * Opens the rule editor seeded from this email: its mailing list when it has one, else its sender,
 * moving matches to the status the email is in now. Every part stays editable before saving.
 */
export function emailRuleHref(message: Pick<InboxMessageListItem, "listId" | "normalizedFromEmail" | "fromEmail" | "workflowState">, pathname: string, search: string, options: { keepOut?: boolean } = {}) {
  const params = new URLSearchParams(search);
  for (const key of ["refine", "categoryPicker", "manageView", "ruleMode"]) params.delete(key);
  const listId = message.listId?.trim();
  params.set("manage", "categories");
  params.set("manageCategory", `workflow:${message.workflowState}`);
  params.set("manageRule", "new");
  params.set("ruleMatch", listId ? "list_id" : "exact_sender");
  params.set("ruleValue", listId || message.normalizedFromEmail || message.fromEmail);
  if (options.keepOut) params.set("ruleMode", "keep_out");
  return `${pathname}?${params.toString()}`;
}
function manualReplyRecipients(message: InboxMessageListItem) {
  const parsed = toComposeRecipients([message.sender || ""]);
  const address = toComposeRecipients([message.fromEmail || ""]);
  if (!address.length) return parsed;
  return [{ ...address[0], displayName: parsed[0]?.displayName || message.sender || undefined }];
}
/** Statuses the More menu offers a "Don't mark mail like this as …" rule for. */
const keepOutStatuses = new Set<MailStatus>(["suggestions", "important", "fyi"]);
const statusCommands: Record<MailStatus, EmailMessageCommand> = {
  suggestions: "mark_suggestions",
  important: "mark_important",
  waiting: "mark_waiting",
  fyi: "mark_fyi",
  done: "archive",
  spam: "mark_spam",
  trash: "mark_trash",
};
export function EmailMessageCard({
  userId,
  message,
  availableLabels,
  forwardSignature,
  draftingPreferences,
  onSaveForwardSignature,
  layout = "card",
  responseOnly = false,
  managerName = "Alba",
  showReceivingAccount = false,
  readerActions: readerCommands,
  toolbarTarget,
  compactInboxLayout = false,
  hideToolbarActions = false,
  requestedAction,
  pinBusy = false,
  onReadStateChange,
  onSnooze,
  onMute,
  onCommand,
  onDraft,
  onReviseDraft,
  onDraftChange,
  onDraftReplyModeChange,
  onRejectDraft,
  onSaveDraft,
  onSendDraft,
  onManualDraftSaved,
  onTriageChange,
  onSaveFollowUp,
  replyExcludedEmails = [],
}: {
  userId: string;
  onSaveFollowUp?: (date: string | null) => Promise<void>;
  message: InboxMessageListItem;
  availableLabels: EmailLabelSummary[];
  forwardSignature: EmailDraftSignature;
  draftingPreferences: EmailDraftingPreferences;
  onSaveForwardSignature: (signature: EmailDraftSignature, language?: string) => Promise<void>;
  layout?: "card" | "pane";
  responseOnly?: boolean;
  managerName?: string;
  showReceivingAccount?: boolean;
  readerActions?: ReturnType<typeof createReaderActions>;
  toolbarTarget?: HTMLElement | null;
  compactInboxLayout?: boolean;
  hideToolbarActions?: boolean;
  requestedAction?: { kind: "draft_reply" | "review_draft"; requestId: number };
  pinBusy?: boolean;
  onReadStateChange?: (isUnread: boolean) => Promise<void>;
  /** Snoozes the conversation until a time, or unsnoozes it with null. Omit to hide snooze. */
  onSnooze?: (until: string | null) => Promise<unknown>;
  /** Mutes (true) or unmutes (false) the conversation. Omit to hide mute. */
  onMute?: (muted: boolean) => Promise<unknown>;
  onCommand: (command: EmailMessageCommand, statusSource?: InboxMessageListItem, waitForSave?: boolean) => Promise<InboxMessageListItem | void>;
  onDraft: (
    instructions: string,
    signal?: AbortSignal,
  ) => Promise<GenerateDraftResult>;
  onReviseDraft: (
    currentDraft: string,
    feedback: string,
    expectedUpdatedAt?: string,
  ) => Promise<GenerateDraftResult>;
  onDraftChange: (draftId: string, suggestedReply: string) => void;
  onDraftReplyModeChange: (
    draftId: string,
    replyMode: NonNullable<PendingEmailDraft["replyMode"]>,
  ) => void;
  onRejectDraft: (draftId: string) => Promise<unknown> | void;
  onSaveDraft: (
    draftId: string,
    suggestedReply: string,
    recipients?: DraftRecipientUpdate,
  ) => Promise<unknown> | void;
  onSendDraft: (draftId: string, recipients?: DraftRecipientUpdate) => Promise<unknown> | void;
  onManualDraftSaved: (draft: PendingEmailDraft) => void;
  onTriageChange: (update: EmailTriagePatch) => Promise<RoutedEmailMessage | void>;
  replyExcludedEmails?: string[];
}) {
  const suggestion = useRecordSuggestion("email", message.id);
  const { mailTriageRules } = useProductTransport();
  const { mailMessages } = useProductTransport();
  const { emailTools } = useProductTransport();
  const { mailDrafts } = useProductTransport();
  const [instructions, setInstructions] = useState("");
  const [draftingBusy, setDraftingBusy] = useState(false);
  const [draftingUnavailable, setDraftingUnavailable] = useState<string | null>(
    null,
  );
  const [draftInstructionsOpen, setDraftInstructionsOpen] = useState(false);
  const [composerDraftActive, setComposerDraftActive] = useState(false);
  const [composerDraftSummary, setComposerDraftSummary] = useState<string | null>(null);
  const [activeDraftInstructions, setActiveDraftInstructions] = useState("");
  const manualTextEditedDuringDraftRef = useRef(false);
  const interfaceLocale = useLocale();
  const lc = (en: string, zh: string, ja: string) => localizedCopy(interfaceLocale, en, zh, ja);
  const sendingAddressesError = "Could not load sending addresses.";
  const inlinePriorityLabel = localizedCopy(interfaceLocale, "High priority", "高重要性", "重要度: 高");
  const [manualText, setManualText] = useState("");
  const [replyHighPriority, setReplyHighPriority] = useState(false);
  const [forwardHighPriority, setForwardHighPriority] = useState(false);
  const [resolvedReplySender, setResolvedReplySender] = useState<{ key: string; email: string | null; senders: string[]; smtpIdentityIds?: Record<string,string>; warning?: string }>();
  const [replySenderSelection, setReplySenderSelection] = useState("");
  const [replySenderAttempt, retryReplySenders] = useState(0);
  const [manualToRecipients, setManualToRecipients] = useState<
    ComposeRecipient[]
  >(() => manualReplyRecipients(message));
  const [manualCcRecipients, setManualCcRecipients] = useState<
    ComposeRecipient[]
  >([]);
  const [manualBccRecipients, setManualBccRecipients] = useState<
    ComposeRecipient[]
  >([]);
  const [manualReplyAll, setManualReplyAll] = useState(false);
  // An earlier saved email in this conversation that the reply/forward targets; null means this message.
  const [replyTarget, setReplyTarget] = useState<ComposeTarget | null>(null);
  const [forwardTarget, setForwardTarget] = useState<ComposeTarget | null>(null);
  const [manualCcVisible, setManualCcVisible] = useState(false);
  const [manualBccVisible, setManualBccVisible] = useState(false);
  const [manualReplyAllExcludedEmails, setManualReplyAllExcludedEmails] =
    useState<string[]>([]);
  const [editableReplySignature, setEditableReplySignature] =
    useState<EmailDraftSignature>(forwardSignature);
  const [savedReplySignature, setSavedReplySignature] =
    useState<EmailDraftSignature>(forwardSignature);
  const [replySignatureSaving, setReplySignatureSaving] = useState(false);
  const [replySignatureStatus, setReplySignatureStatus] = useState<
    string | null
  >(null);
  const [manualSaving, setManualSaving] = useState(false);
  const [manualSending, setManualSending] = useState(false);
  const [manualError, setManualError] = useState<string | null>(null);
  const manualActionRef = useRef(false);
  const manualToFlushRef = useRef<(() => ComposeRecipient[]) | null>(null);
  const manualCcFlushRef = useRef<(() => ComposeRecipient[]) | null>(null);
  const manualBccFlushRef = useRef<(() => ComposeRecipient[]) | null>(null);
  const [activeInlinePanel, setActiveInlinePanel] =
    useState<InlineEmailPanel | null>(null);
  const [forwardToRecipients, setForwardToRecipients] = useState<
    ComposeRecipient[]
  >([]);
  const [forwardCcRecipients, setForwardCcRecipients] = useState<
    ComposeRecipient[]
  >([]);
  const [forwardBccRecipients, setForwardBccRecipients] = useState<
    ComposeRecipient[]
  >([]);
  const [forwardCcVisible, setForwardCcVisible] = useState(false);
  const [forwardBccVisible, setForwardBccVisible] = useState(false);
  const [forwardNote, setForwardNote] = useState("");
  const [editableForwardSignature, setEditableForwardSignature] =
    useState<EmailDraftSignature>(forwardSignature);
  const [savedForwardSignature, setSavedForwardSignature] =
    useState<EmailDraftSignature>(forwardSignature);
  const [forwardSignatureSaving, setForwardSignatureSaving] = useState(false);
  const [forwardSignatureStatus, setForwardSignatureStatus] = useState<
    string | null
  >(null);
  const [forwardSaving, setForwardSaving] = useState<"save" | "send" | null>(null);
  const forwardActionRef = useRef(false);
  const forwardToFlushRef = useRef<(() => ComposeRecipient[]) | null>(null);
  const forwardCcFlushRef = useRef<(() => ComposeRecipient[]) | null>(null);
  const forwardBccFlushRef = useRef<(() => ComposeRecipient[]) | null>(null);
  const [forwardDraftVersion, setForwardDraftVersion] = useState<string>();
  const [triageSheetOpen, setTriageSheetOpen] = useState(false);
  const [organizationBusy, setOrganizationBusy] = useState(false);
  const [organizationError, setOrganizationError] = useState<string>();
  const [savedStatus, setSavedStatus] = useState<InboxMessageListItem>();
  const [savedCategories, setSavedCategories] = useState<RoutedEmailMessage>();
  const organizationCloseRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (triageSheetOpen) organizationCloseRef.current?.focus();
  }, [triageSheetOpen]);
  const [messageDrawerOpen, setMessageDrawerOpen] = useState(false);
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const tSnooze = useTranslations("snooze");
  const tMute = useTranslations("mute");
  const tMailboxViews = useTranslations("mailboxViews");
  const [confirmingPermanentDelete, setConfirmingPermanentDelete] =
    useState(false);
  const [permanentDeleteConfirmText, setPermanentDeleteConfirmText] =
    useState("");
  const [permanentDeleteBusy, setPermanentDeleteBusy] = useState(false);
  const [permanentDeleteError, setPermanentDeleteError] = useState<
    string | null
  >(null);
  const [commandBusy, setCommandBusy] = useState(false);
  const [compactActionPresentation, setCompactActionPresentation] = useState(
    () => isCompactInboxViewport(),
  );
  const [compactMenuOpenRequest, setCompactMenuOpenRequest] = useState<{
    menu: "move" | "more";
    requestId: number;
  } | null>(null);
  const messageDetailCacheKey = `email-message-detail:${message.id}`;
  const [messageDetail, setMessageDetail] = useState<InboxMessageDetail | null>(
    () =>
      readClientResource<InboxMessageDetail>(userId, messageDetailCacheKey) ??
      null,
  );
  const [earlyBody, setEarlyBody] = useState<{ key: string; body: InboxMessageBody }>();
  const [messageDetailError, setMessageDetailError] = useState<string | null>(
    null,
  );
  const [messageDetailLoading, setMessageDetailLoading] = useState(false);
  const { toast } = useOptionalToast();
  const tInbox = useTranslations("inbox");
  const tProject = useTranslations("projects");
  const tEmail = useTranslations("emailConversation");
  const tInboxFilters = useTranslations("inboxFilters");
  const mailFolders = useMailFolders();
  const [moveFolderOpen, setMoveFolderOpen] = useState(false);
  const { email } = useProductTransport();
  const drawerCloseRef = useRef<HTMLButtonElement | null>(null);
  const drawerPreviousFocusRef = useRef<HTMLElement | null>(null);
  const draftAbortRef = useRef<AbortController | null>(null);
  const draftRunRef = useRef(0);
  const compactMenuRequestIdRef = useRef(0);
  const isReadingPane = layout === "pane";
  const [conversationTabsTarget, setConversationTabsTarget] = useState<HTMLDivElement | null>(null);
  const actionBarRef = useRef<HTMLDivElement | null>(null);
  const [narrowActionBar, setNarrowActionBar] = useState(false);
  useEffect(() => {
    const element = actionBarRef.current;
    if (!isReadingPane || !element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setNarrowActionBar(entry.contentRect.width < 560));
    observer.observe(element);
    return () => observer.disconnect();
  }, [isReadingPane, compactInboxLayout]);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return undefined;
    const media = window.matchMedia("(max-width: 900px)");
    const update = () => setCompactActionPresentation(media.matches);
    update();
    media.addEventListener?.("change", update);
    return () => media.removeEventListener?.("change", update);
  }, []);
  const triage = getMessageTriage(messageDetail?.conversationHeadId && messageDetail.conversationHeadId !== message.id ? messageDetail : message);
  const presentation = buildEmailTriagePresentation(message, triage);
  const urgencyReasons =
    message.urgencyReasons ?? fallbackUrgencyReasons(triage);
  const actionModel = getEmailMessageActionModelV2(message, triage, interfaceLocale);
  const forwardDraft = inboxMessageDraft(message, "forward");
  const isForwardAction = (action: EmailOutcomeAction) => action.kind === "forward" ||
    (action.kind === "open_draft" && Boolean(forwardDraft && action.draftId === forwardDraft.id));
  const forwardAction = actionModel.supportActions.find(isForwardAction);
  const sendSafety = useEmailSendSafety();
  const tSend = useTranslations("emailSend");
  // Drafts this card sent. With delayed sending a send is only queued when
  // `onSendDraft` resolves; the card shows "Sending…" until the queue settles.
  const [sentDraftIds, setSentDraftIds] = useState<string[]>([]);
  const sendDraft = useCallback(async (draftId: string, recipients?: DraftRecipientUpdate) => {
    const result = await onSendDraft(draftId, recipients);
    if (result !== false) setSentDraftIds(ids => ids.includes(draftId) ? ids : [...ids, draftId]);
    return result;
  }, [onSendDraft]);
  const allMessageDrafts = inboxMessageDrafts(message);
  // A queued draft stays in state `draft` until it is sent; hide it while sending
  // so it is not sent twice. After Undo it returns as the editable draft.
  const messageDrafts = allMessageDrafts.filter(draft => !sendSafety.isSending(draft.id));
  const replySending = sentDraftIds.some(sendSafety.isSending) || allMessageDrafts.some(draft => sendSafety.isSending(draft.id));
  const replyDraft = inboxMessageDraft(message, "reply");
  const replyFiles = useQueuedDraftAttachments(message.id);
  const forwardFiles = useQueuedDraftAttachments(message.id);
  const [replyAttachmentDraft, setReplyAttachmentDraft] = useState<PendingEmailDraft>();
  const [forwardAttachmentDraft, setForwardAttachmentDraft] = useState<PendingEmailDraft>();
  const replyFileDrop = useDraftFileInput(replyFiles.add, manualSaving);
  const forwardFileDrop = useDraftFileInput(forwardFiles.add, Boolean(forwardSaving));
  const visibleReplyAttachments = (replyAttachmentDraft ?? (replyTarget ? undefined : replyDraft))?.attachments ?? [];
  const visibleForwardAttachments = (forwardAttachmentDraft ?? (forwardTarget ? undefined : forwardDraft))?.attachments ?? [];
  const lastObservedReplyDraftUpdatedAtRef = useRef<string | undefined>(replyDraft?.updatedAt);
  const statusSource = savedStatus ?? (messageDetail?.conversationHeadId ? messageDetail : message);
  const mailStatus = mailStatusFor(getMessageTriage(statusSource));
  const statusReason = mailStatus === "waiting" ? undefined : statusSource.triage?.reason?.trim();
  const ruleExcluded = statusSource.triage?.ruleExcluded && statusSource.triage.ruleExcluded.to === mailStatus ? statusSource.triage.ruleExcluded : undefined;
  const categoryTriage = getMessageTriage(savedCategories ?? message);
  const isVisibleCategory = (label: EmailLabelSummary) =>
    label.kind === "custom" && label.status === "active" && !label.isHidden;
  const customLabels = categoryTriage.labels.filter(isVisibleCategory);
  const suggestedLabels = categoryTriage.suggestedLabels.filter(isVisibleCategory);
  const categoryOptions = new Map(
    [...categoryTriage.suggestedLabels, ...categoryTriage.dismissedLabels, ...availableLabels]
      .filter(isVisibleCategory).map((label) => [label.id, label]),
  );
  for (const label of customLabels) categoryOptions.delete(label.id);

  async function saveOrganization(errorKey: "saveFailed" | "categorySaveFailed", save: () => Promise<void>) {
    setOrganizationBusy(true);
    setOrganizationError(undefined);
    try {
      await save();
    } catch (error) {
      setOrganizationError(tInbox(`classification.${errorKey}`));
      if (errorKey === "saveFailed" && error instanceof ApiError && error.status === 409) {
        setSavedStatus(undefined);
        await loadMessageDetail(false, true);
      }
    } finally {
      setOrganizationBusy(false);
    }
  }

  function changeStatus(status: MailStatus) {
    if (status === mailStatus) return;
    void saveOrganization("saveFailed", async () => {
      const updated = await onCommand(statusCommands[status], statusSource, true);
      if (!updated) return;
      setSavedStatus(updated);
      setMessageDetail((detail) => detail ? {
        ...detail,
        conversationHeadId: updated.conversationHeadId ?? updated.id,
        updatedAt: updated.updatedAt,
        triage: { ...updated.triage, labels: detail.triage.labels,
          suggestedLabels: detail.triage.suggestedLabels, dismissedLabels: detail.triage.dismissedLabels },
      } : detail);
    });
  }

  function changeCategory(update: EmailTriagePatch) {
    void saveOrganization("categorySaveFailed", async () => {
      const updated = await onTriageChange(update);
      if (!updated) return;
      setSavedCategories(updated);
      // Label edits advance the message's version. An older email's version is
      // independent from the conversation status stored on its latest message.
      if ((statusSource.conversationHeadId ?? statusSource.id) === message.id) {
        const updatedAt = getMessageTriage(updated).updatedAt;
        setSavedStatus({ ...statusSource, updatedAt, triage: { ...getMessageTriage(statusSource), updatedAt } });
        setMessageDetail((detail) => detail ? { ...detail, updatedAt, triage: { ...detail.triage, updatedAt } } : detail);
      }
    });
  }
  const messageAttachments = uniqueEmailAttachments(messageDetail?.attachments ?? message.attachments);
  const replyAccountId = message.accountId ?? messageDetail?.accountId;
  const { suggestions: manualRecipientSuggestions, onSearch: searchManualRecipients } = useRecipientSuggestions(
    userId, replyAccountId, activeInlinePanel === "forward" || activeInlinePanel === "manual_reply",
  );
  const knownReplySender = message.accountEmail || messageDetail?.accountEmail;
  const senderMessageId = (activeInlinePanel === "forward" ? forwardTarget?.id : replyTarget?.id) ?? message.id;
  const replySenderKey = `${userId}:${senderMessageId}:${replyAccountId ?? ""}`;
  const senderOptions = resolvedReplySender?.key === replySenderKey ? resolvedReplySender : undefined;
  const savedSenderDraft = activeInlinePanel === "forward"
    ? forwardAttachmentDraft ?? (!forwardTarget && forwardDraftVersion ? forwardDraft : undefined)
    : replyAttachmentDraft ?? (!replyTarget && composerDraftActive ? replyDraft : undefined);
  const replySender = savedSenderDraft ? (savedSenderDraft.senderEmail ?? savedSenderDraft.fromEmail) : replyAccountId
    ? (senderOptions?.senders.includes(replySenderSelection) ? replySenderSelection : senderOptions?.email)
    : knownReplySender ?? senderOptions?.email;
  const selectedSmtpIdentity = savedSenderDraft ? savedSenderDraft.smtpIdentityId : replySender ? senderOptions?.smtpIdentityIds?.[replySender.toLowerCase()] : undefined;
  const replySenderRequired = Boolean(replyAccountId && !replySender);
  if (useInputsChanged(activeInlinePanel, knownReplySender, senderMessageId, replyAccountId, replySenderKey, replySenderAttempt, emailTools)) {
    if ((activeInlinePanel === "manual_reply" || activeInlinePanel === "forward") && (replyAccountId || !knownReplySender)) {
    setResolvedReplySender(undefined);
    setReplySenderSelection("");
    }
  }
  useEffect(() => {
    if ((activeInlinePanel !== "manual_reply" && activeInlinePanel !== "forward") || (!replyAccountId && knownReplySender)) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await emailTools.replySenders(senderMessageId, controller.signal);
        if (!response.ok) throw new Error(sendingAddressesError);
        const data = response.value;
        if (!controller.signal.aborted) {
          setResolvedReplySender({ key: replySenderKey, email: data.fromEmail, senders: data.senders ?? [], smtpIdentityIds: data.smtpIdentityIds, warning: data.warning });
        }
      } catch {
        if (!controller.signal.aborted) setResolvedReplySender({ key: replySenderKey, email: null, senders: [], warning: sendingAddressesError });
      }
    })();
    return () => controller.abort();
  }, [activeInlinePanel, knownReplySender, senderMessageId, replyAccountId, replySenderKey, replySenderAttempt, emailTools]);

  const senderLabel = messageDetail?.sender ?? message.sender;
  const senderAddress = messageDetail?.fromEmail ?? message.fromEmail;
  const fullSender = senderAddress && !senderLabel.toLowerCase().includes(senderAddress.toLowerCase()) ? `${senderLabel} <${senderAddress}>` : senderLabel;
  const selectedCc = messageDetail?.cc ?? message.cc ?? [];
  const selectedBcc = messageDetail?.bcc ?? message.bcc ?? [];
  const hostMetadata = { messageId: message.id, fields: ["from", "to", "date", "subject", "cc", "bcc"] as const };
  // Draft mutations reconcile the shared detail cache as well as this message's
  // props. Keep the reader's thread/conversation on that same draft snapshot.
  const readerDetail = readClientResource<InboxMessageDetail>(userId, messageDetailCacheKey) ?? messageDetail;
  const bodyKey = JSON.stringify([userId, message.id]);
  const selectedBody = readerDetail ?? (earlyBody?.key === bodyKey ? earlyBody.body : undefined);
  const threadItems = (readerDetail?.thread?.length ? readerDetail.thread : buildFallbackEmailThread(message, selectedBody?.bodyText ?? message.preview)).map(item => item.id === message.id ? {
    ...item,
    bodyHtml: item.bodyHtml ?? selectedBody?.bodyHtml,
    hasBlockedRemoteImages: item.hasBlockedRemoteImages ?? selectedBody?.hasBlockedRemoteImages,
    blockedRemoteImageCount: item.blockedRemoteImageCount ?? selectedBody?.blockedRemoteImageCount,
    attachments: messageAttachments.map(a => ({ ...a, downloadUrl: a.downloadUrl ?? `/api/email/messages/${message.id}/attachments/${a.id}` })),
  } : item);
  const replyRecipientExclusions = useMemo(() => new Set(
    [message.fromEmail, ...replyExcludedEmails, ...(senderOptions?.senders ?? []), ...(message.bcc ?? [])]
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean),
  ), [message.fromEmail, replyExcludedEmails, senderOptions, message.bcc]);
  const currentReplyAllRecipients = useMemo(
    () =>
      toComposeRecipients([
        ...(message.recipients ?? []),
        ...(message.cc ?? []),
      ]).filter((recipient) => !replyRecipientExclusions.has(recipient.email)),
    [message.cc, message.recipients, replyRecipientExclusions],
  );
  function replyAllRecipientsFor(target: ComposeTarget) {
    const exclusions = new Set(
      [target.fromEmail, ...replyExcludedEmails, ...(senderOptions?.senders ?? []), ...target.bccEmails, ...(message.bcc ?? [])]
        .map((email) => email.trim().toLowerCase())
        .filter(Boolean),
    );
    return toComposeRecipients([...target.toEmails, ...target.ccEmails])
      .filter((recipient) => !exclusions.has(recipient.email));
  }
  const targetReplyAllRecipients = replyTarget ? replyAllRecipientsFor(replyTarget) : [];
  const automaticReplyAllRecipients = replyTarget ? targetReplyAllRecipients : currentReplyAllRecipients;
  const visibleAutomaticReplyAllRecipients = manualReplyAll
    ? automaticReplyAllRecipients.filter(
        (recipient) => !manualReplyAllExcludedEmails.includes(recipient.email),
      )
    : [];
  const visibleManualCcRecipients = mergeComposeRecipients(
    visibleAutomaticReplyAllRecipients,
    manualCcRecipients,
  );
  const manualReplyMode: NonNullable<PendingEmailDraft["replyMode"]> =
    manualReplyAll
      ? "reply_all"
      : manualCcRecipients.length || manualBccRecipients.length
        ? "custom"
        : "sender_only";

  function updateManualReplyCcRecipients(next: ComposeRecipient[]) {
    const automaticEmails = new Set(
      visibleAutomaticReplyAllRecipients.map((recipient) => recipient.email),
    );
    const nextEmails = new Set(next.map((recipient) => recipient.email));
    const removedAutomaticEmails = [...automaticEmails].filter(
      (email) => !nextEmails.has(email),
    );
    if (removedAutomaticEmails.length) {
      setManualReplyAllExcludedEmails((current) =>
        Array.from(new Set([...current, ...removedAutomaticEmails])),
      );
    }
    setManualCcRecipients(
      next.filter((recipient) => !automaticEmails.has(recipient.email)),
    );
  }

  // Replies and forwards use the original email language.
  const messageLanguage = detectEmailLanguage({
    subject: message.subject,
    text: messageDetail?.bodyText ?? message.preview,
  });
  const defaultMessageSignature = normalizeEmailDraftSignature(resolveReplyStyle(
    draftingPreferences, messageLanguage,
  ));
  const replySignatureEdited = useRef(false);
  const replySignatureOwner = useRef(message.id);
  const defaultSignatureClosing = defaultMessageSignature.closingPhrase;
  const defaultSignatureName = defaultMessageSignature.signatureName;
  const defaultSignatureText = defaultMessageSignature.signatureText;
  useEffect(() => {
    if (replySignatureOwner.current !== message.id) {
      replySignatureOwner.current = message.id;
      replySignatureEdited.current = false;
    }
    if (replySignatureEdited.current) return;
    const signature = normalizeEmailDraftSignature({ closingPhrase: defaultSignatureClosing, signatureName: defaultSignatureName, signatureText: defaultSignatureText });
    setEditableReplySignature(signature);
    setSavedReplySignature(signature);
    setReplySignatureStatus(null);
  }, [message.id, defaultSignatureClosing, defaultSignatureName, defaultSignatureText]);

  const forwardSignatureEdited = useRef(false);
  const forwardSignatureOwner = useRef(message.id);
  useEffect(() => {
    if (forwardSignatureOwner.current !== message.id) {
      forwardSignatureOwner.current = message.id;
      forwardSignatureEdited.current = false;
    }
    if (forwardSignatureEdited.current) return;
    const signature = normalizeEmailDraftSignature({ closingPhrase: defaultSignatureClosing, signatureName: defaultSignatureName, signatureText: defaultSignatureText });
    setEditableForwardSignature(signature);
    setSavedForwardSignature(signature);
    setForwardSignatureStatus(null);
  }, [message.id, defaultSignatureClosing, defaultSignatureName, defaultSignatureText]);

  async function saveReplySignatureAsDefault() {
    setReplySignatureSaving(true);
    setReplySignatureStatus(null);
    try {
      await onSaveForwardSignature(editableReplySignature, messageLanguage);
      setSavedReplySignature(editableReplySignature);
      setReplySignatureStatus(lc("Signature saved as default.", "签名已设为默认。", "署名をデフォルトとして保存しました。"));
    } catch {
      setReplySignatureStatus(lc("Could not save the default signature.", "无法保存默认签名。", "デフォルトの署名を保存できませんでした。"));
    } finally {
      setReplySignatureSaving(false);
    }
  }

  async function saveForwardSignatureAsDefault() {
    setForwardSignatureSaving(true);
    setForwardSignatureStatus(null);
    try {
      await onSaveForwardSignature(editableForwardSignature, messageLanguage);
      setSavedForwardSignature(editableForwardSignature);
      setForwardSignatureStatus(lc("Signature saved as default.", "签名已设为默认。", "署名をデフォルトとして保存しました。"));
    } catch {
      setForwardSignatureStatus(lc("Could not save the default signature.", "无法保存默认签名。", "デフォルトの署名を保存できませんでした。"));
    } finally {
      setForwardSignatureSaving(false);
    }
  }

  async function handleDraft(overrideInstructions?: string) {
    const nextInstructions = overrideInstructions ?? instructions;
    const trimmed = nextInstructions.trim();
    const runId = draftRunRef.current + 1;
    draftRunRef.current = runId;
    draftAbortRef.current?.abort();
    const controller = new AbortController();
    draftAbortRef.current = controller;
    setActiveDraftInstructions(trimmed);
    manualTextEditedDuringDraftRef.current = false;
    setComposerDraftActive(true);
    setDraftInstructionsOpen(true);
    setActiveInlinePanel("manual_reply");
    if (!messageDetail) void loadMessageDetail(false);
    setDraftingBusy(true);
    setDraftingUnavailable(null);
    try {
      const result = await onDraft(nextInstructions, controller.signal);
      if (controller.signal.aborted || runId !== draftRunRef.current) return;
      if (!result.ok && result.reason === "unavailable") {
        setDraftingUnavailable(result.message);
      }
      if (result.ok) {
        if (result.draft) {
          lastObservedReplyDraftUpdatedAtRef.current = result.draft.updatedAt;
          if (!manualTextEditedDuringDraftRef.current) {
            setManualText(result.draft.suggestedReply);
          }
          if (result.draft.composeSignature && !replySignatureEdited.current) {
            setEditableReplySignature(result.draft.composeSignature);
          }
          setComposerDraftSummary(result.draft.summary || null);
        }
        setInstructions("");
        setActiveDraftInstructions("");
      }
    } catch (error) {
      if (!controller.signal.aborted && runId === draftRunRef.current) {
        setDraftingUnavailable(
          error instanceof Error ? error.message : String(error),
        );
      }
    } finally {
      if (runId === draftRunRef.current) {
        setDraftingBusy(false);
        draftAbortRef.current = null;
      }
    }
  }

  function cancelDrafting() {
    draftAbortRef.current?.abort();
    draftRunRef.current += 1;
    draftAbortRef.current = null;
    setActiveDraftInstructions("");
    setDraftingBusy(false);
  }

  async function handleRequestDraftChanges(
    feedback: string,
    currentDraft: string,
    expectedUpdatedAt?: string,
  ) {
    const result = await onReviseDraft(currentDraft, feedback, expectedUpdatedAt);
    if (!result.ok) throw new Error(result.message);
    setDraftingUnavailable(null);
  }

  async function removeInlineAttachment(kind: "reply" | "forward", id: string) {
    const current = kind === "reply"
      ? replyAttachmentDraft ?? (replyTarget ? undefined : replyDraft)
      : forwardAttachmentDraft ?? (forwardTarget ? undefined : forwardDraft);
    const action = kind === "reply" ? manualActionRef : forwardActionRef;
    if (!current || action.current) return;
    action.current = true;
    if (kind === "reply") { setManualSaving(true); setManualError(null); }
    else { setForwardSaving("save"); setDraftingUnavailable(null); }
    try {
      await mailDrafts.deleteDraftAttachment(current.id, id);
      const updated = { ...current, attachments: current.attachments.filter(attachment => attachment.id !== id) };
      if (kind === "reply") setReplyAttachmentDraft(updated);
      else setForwardAttachmentDraft(updated);
    } catch (error) {
      const report = kind === "reply" ? setManualError : setDraftingUnavailable;
      report(error instanceof Error ? error.message : lc("Could not remove attachment.", "无法移除附件。", "添付ファイルを削除できませんでした。"));
    } finally {
      action.current = false;
      if (kind === "reply") setManualSaving(false);
      else setForwardSaving(null);
    }
  }

  const replyHasContent = Boolean(manualText.trim() || replyFiles.queued.length || visibleReplyAttachments.length);

  async function handleManualSave(send = false) {
    if (manualActionRef.current || replySenderRequired || !replyHasContent) return;
    manualActionRef.current = true;
    setManualSaving(true);
    setManualSending(send);
    setManualError(null);
    try {
      const recipients = {
        toEmails: (manualToFlushRef.current?.() ?? manualToRecipients).map((recipient) => recipient.email),
        ccEmails: (manualCcVisible ? manualCcFlushRef.current?.() ?? visibleManualCcRecipients : visibleManualCcRecipients).map((recipient) => recipient.email),
        bccEmails: (manualBccVisible ? manualBccFlushRef.current?.() ?? manualBccRecipients : manualBccRecipients).map((recipient) => recipient.email),
        replyMode: manualReplyMode,
      };
      if (!recipients.toEmails.length) throw new Error(lc("Add a To recipient before saving.", "保存前请先添加收件人。", "保存する前に宛先を追加してください。"));
      if (!manualReplyAll && (recipients.ccEmails.length || recipients.bccEmails.length)) recipients.replyMode = "custom";
      const payload = await mailMessages.saveManualDraft(replyTarget?.id ?? message.id, {
        suggestedReply: manualText,
        ...(manualText.trim() ? {} : { hasAttachments: true }),
        subject: replySubjectForMessage(replyTarget?.subject ?? message.subject),
        ...(replySender ? { expectedFromEmail: replySender, ...(replyAccountId ? { fromEmail: replySender } : {}) } : {}),
        ...(selectedSmtpIdentity ? { smtpIdentityId: selectedSmtpIdentity } : {}),
        ...recipients,
        ...(selectedSmtpIdentity ? {} : { composeSignature: editableReplySignature }),
      });
      if (!payload.draft) throw new Error(payload.error ?? lc("Could not save manual draft.", "无法保存草稿。", "下書きを保存できませんでした。"));
      if ((payload.draft.highPriority === true) !== replyHighPriority) {
        const updated = await mailDrafts.upsertComposeDraft(payload.draft.id, { highPriority: replyHighPriority, expectedUpdatedAt: payload.draft.updatedAt });
        if (!updated.draft) throw new Error(lc("Could not save the priority setting.", "无法保存重要性设置。", "重要度の設定を保存できませんでした。"));
        payload.draft = updated.draft;
      }
      let saved = payload.draft;
      setReplyAttachmentDraft(saved);
      await replyFiles.upload(async file => {
        const attachment = await mailDrafts.uploadDraftAttachment(saved.id, file);
        saved = { ...saved, attachments: [...saved.attachments, attachment] };
        setReplyAttachmentDraft(saved);
      });
      payload.draft = saved;
      if (send) {
        const sent = await sendDraft(payload.draft.id, {
          ...(selectedSmtpIdentity ? { smtpIdentityId: selectedSmtpIdentity } : {}),
        ...recipients,
          suggestedReply: payload.draft.suggestedReply,
          expectedUpdatedAt: payload.draft.updatedAt,
        });
        if (sent === false) {
          setManualError(lc("Your reply was saved, but sending was not confirmed. Review the draft before trying again.", "回复已保存，但未能确认发送。请先检查草稿再重试。", "返信は保存されましたが、送信を確認できませんでした。もう一度送る前に下書きを確認してください。"));
          return;
        }
      } else if (replyTarget) {
        // The draft belongs to the earlier email, not this message's draft list.
        void loadMessageDetail(false, true);
        toast({ tone: "success", body: lc(`Draft saved as a reply to ${replyTarget.fromLabel}.`, `已保存为回复 ${replyTarget.fromLabel} 的草稿。`, `${replyTarget.fromLabel} への返信として下書きを保存しました。`), durationMs: 4000 });
      } else {
        onManualDraftSaved(payload.draft);
        toast({ tone: "success", body: lc("Draft saved.", "草稿已保存。", "下書きを保存しました。"), durationMs: 4000 });
      }
      setReplyTarget(null);
      setReplyAttachmentDraft(undefined);
      setManualText("");
      setReplyHighPriority(false);
      setDraftInstructionsOpen(false);
      setComposerDraftActive(false);
      setComposerDraftSummary(null);
      setActiveInlinePanel(null);
      setDraftingUnavailable(null);
      setInstructions("");
    } catch (error) {
      setManualError(error instanceof Error ? error.message : send ? lc("Could not send reply.", "无法发送回复。", "返信を送信できませんでした。") : lc("Could not save manual draft.", "无法保存草稿。", "下書きを保存できませんでした。"));
    } finally {
      manualActionRef.current = false;
      setManualSaving(false);
      setManualSending(false);
    }
  }

  async function handleForwardSave(send: boolean) {
    if (forwardActionRef.current || replySenderRequired) return;
    forwardActionRef.current = true;
    setForwardSaving(send ? "send" : "save");
    setDraftingUnavailable(null);
    try {
      const input = {
        toEmails: (forwardToFlushRef.current?.() ?? forwardToRecipients).map(recipient => recipient.email),
        ccEmails: (forwardCcVisible ? forwardCcFlushRef.current?.() ?? forwardCcRecipients : forwardCcRecipients).map(recipient => recipient.email),
        bccEmails: (forwardBccVisible ? forwardBccFlushRef.current?.() ?? forwardBccRecipients : forwardBccRecipients).map(recipient => recipient.email),
        note: forwardNote,
        ...(replyAccountId && replySender ? { fromEmail: replySender, ...(selectedSmtpIdentity ? { smtpIdentityId: selectedSmtpIdentity } : {}) } : {}),
        ...(selectedSmtpIdentity ? {} : { composeSignature: editableForwardSignature }),
        ...(forwardDraftVersion ? { expectedUpdatedAt: forwardDraftVersion } : {}),
      };
      if (send && !input.toEmails.length) throw new Error(lc("Add a To recipient before sending.", "发送前请先添加收件人。", "送信する前に宛先を追加してください。"));
      let draft = await mailMessages.saveForwardDraft(forwardTarget?.id ?? message.id, input);
      if (!draft) throw new Error(lc("The server did not confirm saving this forward.", "服务器未确认已保存这封转发邮件。", "サーバーがこの転送の保存を確認できませんでした。"));
      if ((draft.highPriority === true) !== forwardHighPriority) {
        const updated = await mailDrafts.upsertComposeDraft(draft.id, { highPriority: forwardHighPriority, expectedUpdatedAt: draft.updatedAt });
        if (!updated.draft) throw new Error(lc("Could not save the priority setting.", "无法保存重要性设置。", "重要度の設定を保存できませんでした。"));
        draft = updated.draft;
      }
      let saved = draft;
      setForwardDraftVersion(saved.updatedAt);
      setForwardAttachmentDraft(saved);
      await forwardFiles.upload(async file => {
        const attachment = await mailDrafts.uploadDraftAttachment(saved.id, file);
        saved = { ...saved, attachments: [...saved.attachments, attachment] };
        setForwardAttachmentDraft(saved);
      });
      draft = saved;
      // A forward of an earlier email belongs to that email, not this message's draft list.
      const targetedEarlier = Boolean(forwardTarget);
      if (!targetedEarlier) onManualDraftSaved(draft);
      const sent = send ? await sendDraft(draft.id, {
        toEmails: draft.toEmails ?? input.toEmails,
        ccEmails: draft.ccEmails ?? input.ccEmails,
        bccEmails: draft.bccEmails ?? input.bccEmails,
        replyMode: draft.replyMode ?? "sender_only",
        suggestedReply: draft.suggestedReply, expectedUpdatedAt: draft.updatedAt,
      }) : undefined;
      setForwardToRecipients([]);
      setForwardCcRecipients([]);
      setForwardBccRecipients([]);
      setForwardCcVisible(false);
      setForwardBccVisible(false);
      setForwardNote("");
      setForwardHighPriority(false);
      setForwardDraftVersion(undefined);
      setForwardAttachmentDraft(undefined);
      setForwardTarget(null);
      setActiveInlinePanel(null);
      if (sent === false) {
        setDraftingUnavailable(lc("Your forward was saved. Check its delivery status before trying again.", "转发已保存。重试前请先查看投递状态。", "転送は保存されました。もう一度送る前に配信状況を確認してください。"));
        return;
      }
      if (send || targetedEarlier) void loadMessageDetail(false, true);
      toast({ tone: "success", body: send ? lc("Forward sent.", "转发已发送。", "転送しました。") : lc("Draft saved.", "草稿已保存。", "下書きを保存しました。"), durationMs: 4000 });
    } catch (error) {
      setDraftingUnavailable(error instanceof Error ? error.message : String(error));
    } finally {
      forwardActionRef.current = false;
      setForwardSaving(null);
    }
  }

  const loadMessageDetail = useCallback(async (showError = true, force = false) => {
    setMessageDetailError(null);
    if (!force && messageDetail?.id === message.id) return;
    setMessageDetailLoading(true);
    try {
      const detail = await loadClientResource<InboxMessageDetail>(
        userId,
        messageDetailCacheKey,
        (signal) =>
          email.message(message.id, {
            request: "Could not load message.",
            missingMessage: "Could not load message.",
          }, { signal }),
        { force },
      );
      setMessageDetail(detail);
    } catch (error) {
      if (showError) {
        setMessageDetailError(
          error instanceof Error ? error.message : String(error),
        );
      }
    } finally {
      setMessageDetailLoading(false);
    }
  }, [message.id, messageDetail?.id, messageDetailCacheKey, userId, email]);

  async function openMessageDrawer() {
    drawerPreviousFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setMessageDrawerOpen(true);
    await loadMessageDetail();
  }

  function closeMessageDrawer() {
    setMessageDrawerOpen(false);
    window.setTimeout(() => drawerPreviousFocusRef.current?.focus(), 0);
  }

  useEffect(() => {
    if (!messageDrawerOpen) return undefined;
    drawerCloseRef.current?.focus();

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        closeMessageDrawer();
        return;
      }
      if (event.key !== "Tab") return;
      const drawer = drawerCloseRef.current?.closest(".om-sheet");
      const focusable = Array.from(
        drawer?.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ) ?? [],
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [messageDrawerOpen]);

  useEffect(() => {
    if (!isReadingPane) return;
    const controller = new AbortController(); let revision = 0;
    const refreshStatus = async () => {
      if (document.hidden) return;
      const current = ++revision;
      try { const latest = await email.message(message.id, { request: "Could not refresh conversation.", missingMessage: "Conversation unavailable." }, { signal: controller.signal });
        if (!controller.signal.aborted && current === revision) setMessageDetail(latest);
      } catch { /* Keep the last known conversation visible while the connection recovers. */ }
    };
    const wake = () => void refreshStatus(); const stopPolling = startBackoffPolling(60000, wake);
    window.addEventListener("focus", wake); const stopMailbox = onChange("emailConversation", wake);
    return () => { controller.abort(); stopPolling(); window.removeEventListener("focus", wake); stopMailbox(); };
  }, [isReadingPane, message.id, userId, email]);

  useEffect(() => {
    if (!isReadingPane || readerDetail) return;
    const controller = new AbortController();
    void email.body(message.id, {
      request: "Could not load message.",
      missingMessage: "Could not load message.",
    }, { signal: controller.signal }).then(body => {
      if (!controller.signal.aborted) setEarlyBody({ key: bodyKey, body });
    }).catch(() => {
      // Full detail remains the fallback if the body-only request fails.
    });
    return () => controller.abort();
  }, [bodyKey, isReadingPane, message.id, readerDetail, email]);

  useEffect(() => {
    if (!isReadingPane) return;
    void loadMessageDetail(true);
  }, [isReadingPane, loadMessageDetail]);

  if (useInputsChanged(message.id)) {
    setActiveDraftInstructions("");
    setDraftingBusy(false);
    setInstructions("");
    setManualText("");
    setManualError(null);
    setManualToRecipients(
      manualReplyRecipients(message),
    );
    setManualCcRecipients([]);
    setManualBccRecipients([]);
    setManualReplyAll(false);
    setManualCcVisible(false);
    setManualBccVisible(false);
    setManualReplyAllExcludedEmails([]);
    setForwardToRecipients([]);
    setForwardCcRecipients([]);
    setForwardBccRecipients([]);
    setForwardCcVisible(false);
    setForwardBccVisible(false);
    setForwardNote("");
    setForwardDraftVersion(undefined);
    setReplyAttachmentDraft(undefined);
    setForwardAttachmentDraft(undefined);
    setReplyTarget(null);
    setForwardTarget(null);
    setDraftInstructionsOpen(false);
    setComposerDraftActive(false);
    setComposerDraftSummary(null);
    setActiveInlinePanel(null);
    setDraftingUnavailable(null);
  }
  useEffect(() => () => {
    draftAbortRef.current?.abort();
    draftAbortRef.current = null;
    draftRunRef.current += 1;
  }, [message.id]);

  useEffect(() => {
    const prevUpdatedAt = lastObservedReplyDraftUpdatedAtRef.current;
    lastObservedReplyDraftUpdatedAtRef.current = replyDraft?.updatedAt;
    if (!composerDraftActive || activeInlinePanel !== "manual_reply" || replyTarget || draftingBusy) return;
    if (replyDraft && replyDraft.updatedAt !== prevUpdatedAt) {
      if (!manualTextEditedDuringDraftRef.current) {
        setManualText(replyDraft.suggestedReply);
      }
      if (replyDraft.composeSignature && !replySignatureEdited.current) {
        setEditableReplySignature(replyDraft.composeSignature);
      }
      setComposerDraftSummary(replyDraft.summary || null);
    }
  }, [replyDraft, composerDraftActive, activeInlinePanel, replyTarget, draftingBusy]);

  function revealComposer() {
    window.requestAnimationFrame(() => {
      const composer = document.querySelector<HTMLElement>(`[data-compose-for="${CSS.escape(message.id)}"]`);
      composer?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      composer?.querySelector<HTMLTextAreaElement>("textarea")?.focus({ preventScroll: true });
    });
  }

  /** Opens the reply composer for this message or an earlier saved email, keeping typed text. */
  function openManualReply(options: { target?: ComposeTarget | null; replyAll?: boolean; quote?: string } = {}) {
    const target = options.target && options.target.id !== message.id ? options.target : null;
    cancelDrafting();
    setDraftingUnavailable(null);
    setDraftInstructionsOpen(false);
    setComposerDraftActive(false);
    setComposerDraftSummary(null);
    if (target?.id !== replyTarget?.id) { replyFiles.clear(); setReplyAttachmentDraft(undefined); }
    setReplyTarget(target);
    setManualToRecipients(
      target
        ? toComposeRecipients([target.fromLabel && target.fromLabel !== target.fromEmail ? `${target.fromLabel} <${target.fromEmail}>` : target.fromEmail])
        : manualReplyRecipients(message),
    );
    setManualCcRecipients([]);
    setManualBccRecipients([]);
    setManualReplyAllExcludedEmails([]);
    setManualReplyAll(Boolean(options.replyAll));
    setManualCcVisible(Boolean(options.replyAll));
    if (options.quote) setManualText((text) => (text.trim() ? text : options.quote!));
    setActiveInlinePanel("manual_reply");
    if (!messageDetail) void loadMessageDetail(false);
    revealComposer();
  }

  function openForward(target?: ComposeTarget | null, note?: string) {
    const earlier = target && target.id !== message.id ? target : null;
    cancelDrafting();
    setDraftingUnavailable(null);
    setDraftInstructionsOpen(false);
    setComposerDraftActive(false);
    setComposerDraftSummary(null);
    setForwardTarget(earlier);
    if (earlier?.id !== forwardTarget?.id) {
      forwardFiles.clear();
      setForwardAttachmentDraft(undefined);
      setForwardDraftVersion(undefined);
    }
    if (note !== undefined) setForwardNote((current) => (current.trim() ? current : note));
    if (!messageDetail) void loadMessageDetail(false);
    setActiveInlinePanel("forward");
    revealComposer();
  }

  function handleConversationAction(action: ConversationMessageAction) {
    const target = composeTargetFrom(action.message);
    if (action.kind === "forward") {
      openForward(target);
      return;
    }
    openManualReply({
      target,
      replyAll: action.kind === "reply_all",
      quote: action.quote ? quotedReplyText(action.quote, interfaceLocale) : undefined,
    });
  }

  /** Switches the open composer between reply, reply all and forward without losing typed text. */
  function switchComposeMode(mode: "reply" | "reply_all" | "forward") {
    if (mode === "forward") {
      if (activeInlinePanel === "forward") return;
      const note = manualText;
      setManualText("");
      openForward(replyTarget, note);
      return;
    }
    if (activeInlinePanel === "forward") {
      const text = forwardNote;
      setForwardNote("");
      openManualReply({ target: forwardTarget, replyAll: mode === "reply_all", quote: text || undefined });
      return;
    }
    setManualReplyAll(mode === "reply_all");
    setManualReplyAllExcludedEmails([]);
    if (mode === "reply_all" && automaticReplyAllRecipients.length) setManualCcVisible(true);
  }

  async function createTriageRule(
    matchType: "exact_sender" | "authenticated_sender" | "list_id",
    action = "always_spam",
  ) {
    await mailTriageRules.createTriageRuleFromMessage({
      messageId: message.id,
      matchType,
      action,
    });
    toast({
      tone: "success",
      body: lc("Future matching mail will skip model triage.", "以后符合条件的邮件将跳过 AI 分类。", "今後一致するメールは AI による仕分けをスキップします。"),
      durationMs: 4000,
    });
  }

  function preferredSenderRuleMatchType() {
    return message.dkimDomain ||
      message.spfResult === "pass" ||
      message.dmarcResult === "pass"
      ? "authenticated_sender"
      : "exact_sender";
  }

  function showSpamMovedToast() {
    toast({
      tone: "info",
      body: lc("Moved to Spam.", "已移到垃圾邮件。", "スパムに移動しました。"),
      durationMs: 9000,
      actions: [
        {
          label: lc("Always spam this sender", "总是将此发件人视为垃圾邮件", "この差出人を常にスパムにする"),
          onClick: async () => {
            await createTriageRule(preferredSenderRuleMatchType());
          },
        },
        ...(message.listId
          ? [
              {
                label: lc("Always spam this mailing list", "总是将此邮件列表视为垃圾邮件", "このメーリングリストを常にスパムにする"),
                onClick: async () => {
                  await createTriageRule("list_id");
                },
              },
            ]
          : []),
        {
          label: lc("Undo", "撤销", "元に戻す"),
          onClick: async () => {
            await onCommand("restore");
          },
        },
      ],
    });
  }

  async function handleDirectCommand(command: EmailMessageCommand) {
    if (commandBusy || pinBusy) return;
    setCommandBusy(true);
    try {
      await onCommand(command);
      const confirmation =
        command === "flag"
          ? lc("Flagged.", "已加旗标。", "フラグを付けました。")
          : command === "unflag"
            ? lc("Flag removed.", "已取消旗标。", "フラグを外しました。")
            : command === "pin"
              ? lc("Pinned.", "已置顶。", "ピン留めしました。")
              : lc("Pin removed.", "已取消置顶。", "ピン留めを外しました。");
      toast({ tone: "success", body: confirmation, durationMs: 4000 });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      toast({ tone: "error", body: message, durationMs: 6000 });
    } finally {
      setCommandBusy(false);
    }
  }

  /** Mark as read or unread; the Mark menu item and the Shift+I / Shift+U shortcuts. */
  async function toggleReadState() {
    if (!onReadStateChange || commandBusy) return;
    setCommandBusy(true);
    try { await onReadStateChange(!message.isUnread); }
    catch (error) { toast({ tone: "error", body: error instanceof Error ? error.message : String(error) }); }
    finally { setCommandBusy(false); }
  }

  async function handleSnooze(until: string | null) {
    if (!onSnooze || commandBusy) return;
    setCommandBusy(true);
    try {
      await onSnooze(until);
      setSnoozeOpen(false);
      toast({
        tone: "success",
        body: until ? tSnooze("snoozed", { time: snoozeReturnLabel(until, interfaceLocale) }) : tSnooze("unsnoozed"),
        durationMs: 6000,
        ...(until ? { actions: [{ label: tSnooze("undo"), onClick: async () => { await onSnooze(null); } }] } : {}),
      });
    } catch (error) {
      toast({ tone: "error", body: error instanceof Error ? error.message : String(error), durationMs: 6000 });
    } finally {
      setCommandBusy(false);
    }
  }

  async function handleMute(muted: boolean) {
    if (!onMute || commandBusy) return;
    setCommandBusy(true);
    try {
      const before = triage;
      const archived = inboxMuteArchives(message, muted ? "mute" : "unmute");
      await onMute(muted);
      toast({
        tone: "success", body: muted ? tMute("muted") : tMute("unmuted"), durationMs: 6000,
        ...(muted ? { actions: [{ label: tMute("undo"), onClick: async () => {
          try { await undoInboxMute({ before, archived, unmute: () => onMute(false), restore: onTriageChange }); }
          catch { toast({ tone: "info", body: tInbox("conversationStatus.changed"), durationMs: 6000 }); }
        } }] } : {}),
      });
    } catch (error) {
      toast({ tone: "error", body: error instanceof Error ? error.message : String(error), durationMs: 6000 });
    } finally {
      setCommandBusy(false);
    }
  }

  function handleOutcomeAction(action: EmailOutcomeAction, statusToast?: string) {
    if (action.kind === "open_draft" && action.draftId) {
      if (forwardDraft && action.draftId === forwardDraft.id && forwardDraft.state === "draft") {
        const content = splitForwardDraft(forwardDraft.suggestedReply);
        if (content) {
          if (activeInlinePanel === "forward") { setActiveInlinePanel(null); return; }
          setForwardToRecipients(toComposeRecipients(forwardDraft.toEmails ?? [forwardDraft.toEmail]));
          setForwardCcRecipients(toComposeRecipients(forwardDraft.ccEmails ?? []));
          setForwardBccRecipients(toComposeRecipients(forwardDraft.bccEmails ?? []));
          setForwardCcVisible(Boolean(forwardDraft.ccEmails?.length));
          setForwardBccVisible(Boolean(forwardDraft.bccEmails?.length));
          setForwardNote(content.note);
          setForwardHighPriority(forwardDraft.highPriority === true);
          forwardSignatureEdited.current = Boolean(forwardDraft.composeSignature);
          setEditableForwardSignature(forwardDraft.composeSignature ?? savedForwardSignature);
          setForwardDraftVersion(forwardDraft.updatedAt);
          setDraftingUnavailable(null);
          setActiveInlinePanel("forward");
          if (!messageDetail) void loadMessageDetail(false);
          return;
        }
      }
      const draftCard = document.getElementById(
        `email-draft-${action.draftId}`,
      );
      draftCard?.scrollIntoView({ behavior: "smooth", block: "center" });
      window.setTimeout(
        () =>
          draftCard?.querySelector<HTMLTextAreaElement>("textarea")?.focus(),
        250,
      );
      return;
    }
    if (action.kind === "auto_draft" || action.kind === "draft") {
      if (activeInlinePanel === "manual_reply" && draftInstructionsOpen) {
        cancelDrafting();
        setDraftInstructionsOpen(false);
        return;
      }
      setDraftingUnavailable(null);
      setDraftInstructionsOpen(true);
      setComposerDraftActive(true);
      setActiveInlinePanel("manual_reply");
      if (!messageDetail) void loadMessageDetail(false);
      if (action.kind === "draft") {
        void handleDraft();
      }
      return;
    }
    if (action.kind === "manual_reply") {
      // Header Reply always means "reply to sender of this message"; it switches an
      // earlier-target or reply-all composer instead of closing it.
      if (replyTarget || manualReplyAll) {
        openManualReply();
        return;
      }
      cancelDrafting();
      setDraftInstructionsOpen(false);
      setComposerDraftActive(false);
      setComposerDraftSummary(null);
      setActiveInlinePanel((current) =>
        current === "manual_reply" ? null : "manual_reply",
      );
      setDraftingUnavailable(null);

      if (activeInlinePanel !== "manual_reply" && !messageDetail) void loadMessageDetail(false);
      return;
    }
    if (action.kind === "forward") {
      if (forwardTarget) {
        openForward(null);
        return;
      }
      cancelDrafting();
      if (activeInlinePanel !== "forward") void loadMessageDetail(false);
      setActiveInlinePanel((current) =>
        current === "forward" ? null : "forward",
      );
      setDraftingUnavailable(null);
      return;
    }
    if (action.kind === "command" && action.command) {
      if (action.command === "permanent_delete") {
        setConfirmingPermanentDelete(true);
        return;
      }
      void onCommand(action.command, messageDetail?.conversationHeadId ? messageDetail : message)
        .then((updated) => {
          if (action.command === "mark_spam") { showSpamMovedToast(); return; }
          const isStatus = ["mark_fyi", "mark_suggestions", "mark_important", "mark_waiting", "archive", "restore"].includes(action.command!);
          if (isStatus) toast({ tone: "success", body: statusToast ?? tInbox("conversationStatus.updated"), durationMs: 9000,
            actions: updated?.updatedAt ? [{ label: tInbox("conversationStatus.undo"), onClick: async () => {
              try { await onTriageChange({ queue: triage.queue, disposition: triage.disposition, priority: triage.priority, flags: triage.flags, reason: triage.reason, dueAt: triage.dueAt ?? null, expectedUpdatedAt: updated.updatedAt, expectedConversationHeadId: updated.conversationHeadId ?? updated.id }); }
              catch { toast({ tone: "info", body: tInbox("conversationStatus.changed"), durationMs: 6000 }); }
            } }] : undefined });
        })
        .catch((error) =>
          toast({ tone: "error", body: error instanceof Error ? error.message : String(error), durationMs: 6000 }),
        );
      return;
    }
    if (action.kind === "open") {
      void openMessageDrawer();
      return;
    }
    if (action.kind === "review_route") {
      openReviewRoute();
      return;
    }
    if (action.kind === "details") {
      setOrganizationError(undefined);
      setSavedStatus(undefined);
      setSavedCategories(undefined);
      setTriageSheetOpen(true);
      void loadMessageDetail(false);
    }
  }

  const handledRequestedAction = useRef<number | undefined>(undefined);
  const runRequestedAction = useEffectEvent((kind: "draft_reply" | "review_draft") => {
    const draft = inboxMessageDraft(message, "reply");
    if (draft) {
      document.getElementById(`email-draft-${draft.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    if (kind === "draft_reply") {
      setActiveInlinePanel("manual_reply");
      setDraftInstructionsOpen(true);
      setComposerDraftActive(true);
      void handleDraft();
    }
  });
  useEffect(() => {
    if (!requestedAction || handledRequestedAction.current === requestedAction.requestId) return;
    handledRequestedAction.current = requestedAction.requestId;
    runRequestedAction(requestedAction.kind);
  }, [requestedAction]);

  /** The Mark menu's Snooze… item is offered and enabled. */
  const muteOffered = Boolean(isReadingPane && onMute && canToggleInboxMute(message));
  const snoozeOffered = Boolean(isReadingPane && onSnooze && !isSnoozed(message.snoozedUntil)
    && message.triage?.disposition === "inbox" && message.isPinned !== true);
  const handleCompactAction = useEffectEvent((compactAction: CompactInboxAction, compactActionCommand?: EmailMessageCommand) => {
    if (!compactAction || !isReadingPane) return;
    if (compactAction === "details" && actionModel.detailsAction) {
      handleOutcomeAction(actionModel.detailsAction);
    } else if (compactAction === "work") {
      // Restore or Not spam, chosen from the row's right-click menu.
      if (actionModel.workAction?.kind === "command" && actionModel.workAction.command === compactActionCommand) {
        handleOutcomeAction(actionModel.workAction);
      }
    } else if (compactAction === "danger") {
      const action = actionModel.dangerActions.find(item => item.command === compactActionCommand);
      if (action) handleOutcomeAction(action);
    } else if (compactAction === "forward" && forwardAction) {
      handleOutcomeAction(forwardAction);
    } else if (compactAction === "reply_all") {
      if (actionModel.replyActions.some(action => action.kind === "manual_reply")) openManualReply({ replyAll: true });
    } else if (compactAction === "reply") {
      const reply = actionModel.replyActions.find(action => action.kind === "manual_reply" || action.kind === "open_draft");
      if (reply) handleOutcomeAction(reply);
    } else if (compactAction === "move" && compactActionCommand) {
      const action = actionModel.moveActions.find(item => item.command === compactActionCommand);
      if (action) handleOutcomeAction(action);
    } else if (compactAction === "flag") {
      void handleDirectCommand(message.isFlagged ? "unflag" : "flag");
    } else if (compactAction === "read_state") {
      void toggleReadState();
    } else if (compactAction === "snooze") {
      if (snoozeOffered) setSnoozeOpen(true);
    } else if (compactAction === "mute") {
      // Same handler as the More menu's Mute or Unmute item.
      if (muteOffered) void handleMute(!message.mutedAt);
    } else if (compactAction === "move" || compactAction === "more") {
      compactMenuRequestIdRef.current += 1;
      setCompactMenuOpenRequest({
        menu: compactInboxLayout ? "more" : compactAction,
        requestId: compactMenuRequestIdRef.current,
      });
    }
  });
  useEffect(() => {
    if (readerCommands && isReadingPane) return readerCommands.attach(message.id, (action, command) => handleCompactAction(action, command));
  }, [readerCommands, isReadingPane, message.id]);

  async function confirmPermanentDelete() {
    if (!confirmingPermanentDelete) return;
    setPermanentDeleteBusy(true);
    setPermanentDeleteError(null);
    try {
      await mailMessages.deleteMessagesForever({ messageIds: [message.id] }, tMailboxViews("deleteForeverFailed"));
      setConfirmingPermanentDelete(false);
      setPermanentDeleteConfirmText("");
      setPermanentDeleteBusy(false);
      // The Inbox reloads on the change announcement.
    } catch (error) {
      setPermanentDeleteError(
        error instanceof Error ? error.message : String(error),
      );
      setPermanentDeleteBusy(false);
    }
  }

  function outcomeButtonLabel(action: EmailOutcomeAction) {
    if (
      (action.kind === "draft" || action.kind === "auto_draft") &&
      draftingBusy
    )
      return "Drafting...";
    const destinations: Partial<Record<EmailMessageCommand, MailStatus>> = {
      mark_suggestions: "suggestions", mark_important: "important", mark_waiting: "waiting", mark_fyi: "fyi", archive: "done",
    };
    const destination = action.command && destinations[action.command];
    if (destination) return tInbox(`classification.workflows.${destination}`);
    if (action.command === "restore") return tInbox("queues.returnToReview");
    return action.label;
  }

  function actionButtonClassName(action: EmailOutcomeAction) {
    return [
      "om-button",
      isDangerEmailCardAction(action)
        ? "om-button-danger"
        : "om-button-secondary",
      "om-email-card-action",
    ].join(" ");
  }

  function outcomeActionIcon(action: EmailOutcomeAction) {
    if (isForwardAction(action)) return <Forward size={14} />;
    if (
      action.kind === "manual_reply" ||
      action.kind === "draft" ||
      action.kind === "auto_draft"
    )
      return <Send size={14} />;
    if (action.kind === "open" || action.kind === "open_draft")
      return <FileText size={14} />;
    if (action.command === "restore") return <RefreshCw size={14} />;
    return <Target size={14} />;
  }

  const openAction = isReadingPane ? undefined : actionModel.openAction;
  const sharedToolbar = Boolean(toolbarTarget) && !compactActionPresentation;
  const phoneReader = isReadingPane && compactInboxLayout && compactActionPresentation && !responseOnly;
  const showForwardButton = !phoneReader && (responseOnly || (isReadingPane && (compactInboxLayout || Boolean(toolbarTarget))));
  const overflowWorkAction = phoneReader || (isReadingPane && narrowActionBar && !sharedToolbar);
  const moreSupportActions = actionModel.supportActions.filter(action =>
    action.kind === "forward" ? !showForwardButton : !(showForwardButton && isForwardAction(action)) && overflowWorkAction
  ).concat(overflowWorkAction && actionModel.workAction ? [actionModel.workAction] : []);
  const headerReplyAction = actionModel.replyActions.find(action => action.kind === "manual_reply" || action.kind === "open_draft");
  // Done closes a Needs action conversation: it archives, and the toast offers Undo.
  const showDone = isReadingPane && !responseOnly && !hideToolbarActions && mailStatus === "suggestions";
  const doneAction = showDone ? (
    <button type="button" className="om-button om-button-primary om-email-card-action om-email-done-action"
      disabled={commandBusy} title={tInbox("conversationStatus.doneHelp")} aria-label={tInbox("conversationStatus.doneHelp")}
      onClick={() => handleOutcomeAction({ kind: "command", label: "Done", command: "archive" }, tInbox("conversationStatus.markedDone"))}>
      <Check size={14} aria-hidden="true" />
      <span className="om-email-card-action-label">{tInbox("conversationStatus.done")}</span>
    </button>
  ) : null;
  const replyAction = headerReplyAction ? (
    <button type="button" className={compactInboxLayout || showDone ? "om-button om-button-secondary om-email-card-action" : "om-button om-button-primary om-email-card-action"}
      onClick={() => handleOutcomeAction(headerReplyAction)}>
      <Send size={14} aria-hidden="true" />
      <span className="om-email-card-action-label">{headerReplyAction.kind === "open_draft"
        ? localizedCopy(interfaceLocale, "Open reply draft", "打开回复草稿", "返信の下書きを開く")
        : localizedCopy(interfaceLocale, "Reply", "回复", "返信")}</span>
    </button>
  ) : null;
  const canReplyAll = headerReplyAction?.kind === "manual_reply" && currentReplyAllRecipients.length > 0;
  function toggleReplyAll() {
    if (activeInlinePanel === "manual_reply" && manualReplyAll && !replyTarget) {
      cancelDrafting();
      setActiveInlinePanel(null);
      return;
    }
    openManualReply({ replyAll: true });
  }
  const replyAllAction = canReplyAll && !phoneReader ? (
    <button type="button" className="om-button om-button-secondary om-email-card-action"
      aria-pressed={activeInlinePanel === "manual_reply" && manualReplyAll && !replyTarget}
      onClick={toggleReplyAll}>
      <ReplyAll size={14} aria-hidden="true" />
      <span className="om-email-card-action-label">{lc("Reply all", "回复全部", "全員に返信")}</span>
    </button>
  ) : null;
  function composeModeSwitch(current: "reply" | "reply_all" | "forward", busy: boolean) {
    const source = current === "forward" ? forwardTarget : replyTarget;
    const canReplyAll = (source ? replyAllRecipientsFor(source) : currentReplyAllRecipients).length > 0;
    const modes = [
      { key: "reply" as const, label: lc("Reply", "回复", "返信") },
      ...(canReplyAll ? [{ key: "reply_all" as const, label: lc("Reply all", "回复全部", "全員に返信") }] : []),
      { key: "forward" as const, label: lc("Forward", "转发", "転送") },
    ];
    return (
      <div className="om-compose-mode" role="radiogroup" aria-label={lc("Response type", "回复方式", "返信の種類")}>
        {modes.map(mode => <ComposeModeButton key={mode.key} mode={mode} current={current} busy={busy} onSelect={switchComposeMode} />)}
      </div>
    );
  }
  function composeTargetChip(target: ComposeTarget | null, kind: "reply" | "forward", busy: boolean) {
    if (!target) return null;
    const when = composeTargetDate(target, interfaceLocale);
    const useCurrentMessageLabel = kind === "forward"
      ? lc("Forward the current message instead", "改为转发当前邮件", "代わりに現在のメールを転送")
      : lc("Reply to the current message instead", "改为回复当前邮件", "代わりに現在のメールに返信");
    return (
      <div className="om-compose-target" role="status">
        <span>{kind === "forward" ? lc("Forwarding", "正在转发", "転送元:") : lc("Replying to", "正在回复", "返信先:")} <strong>{target.fromLabel}</strong>{when ? ` · ${when}` : ""}</span>
        <button type="button" className="om-compose-target-clear" disabled={busy}
          aria-label={useCurrentMessageLabel}
          title={useCurrentMessageLabel}
          onClick={() => (kind === "forward" ? openForward(null) : openManualReply({ replyAll: manualReplyAll }))}>
          <X size={13} aria-hidden="true" />
        </button>
      </div>
    );
  }
  const flagLabel = message.isFlagged ? lc("Unflag", "取消旗标", "フラグを外す") : lc("Flag", "加旗标", "フラグを付ける");
  const pinLabel = message.isPinned ? lc("Unpin", "取消置顶", "ピン留めを外す") : lc("Pin", "置顶", "ピン留め");
  const baseMarkItems = [
    ...(onReadStateChange ? [{
      key: "read-state",
      label: message.isUnread ? lc("Mark as read", "标为已读", "既読にする") : lc("Mark as unread", "标为未读", "未読にする"),
      className: "om-button om-button-secondary om-email-card-action",
      disabled: commandBusy,
      restoreFocusOnSelect: true,
      onSelect: toggleReadState,
    }] : []),
    ...(isReadingPane ? [{
      key: "flag",
      label: flagLabel,
      className: "om-button om-button-secondary om-email-card-action",
      disabled: commandBusy,
      restoreFocusOnSelect: true,
      onSelect: () => { void handleDirectCommand(message.isFlagged ? "unflag" : "flag"); },
    }] : []),
    ...(isReadingPane && canPinInboxMessage(message) ? [{
      key: "pin",
      label: pinLabel,
      className: "om-button om-button-secondary om-email-card-action",
      disabled: pinBusy || commandBusy,
      restoreFocusOnSelect: true,
      onSelect: () => { void handleDirectCommand(message.isPinned ? "unpin" : "pin"); },
    }] : []),
  ];
  // Snooze takes the conversation out of the list, so it is a toolbar button beside Move, not a Mark item.
  // The compact layout has no room for it, so there it stays with the Mark items.
  const snoozeItems = [
    ...(isReadingPane && onSnooze && isSnoozed(message.snoozedUntil) ? [{
      key: "unsnooze",
      label: tSnooze("unsnooze"),
      className: "om-button om-button-secondary om-email-card-action",
      disabled: commandBusy,
      restoreFocusOnSelect: true,
      onSelect: () => { void handleSnooze(null); },
    }] : isReadingPane && onSnooze && message.triage?.disposition === "inbox" && !message.mutedAt ? [{
      key: "snooze",
      // Pinned conversations cannot be snoozed; Unpin is offered just above.
      label: message.isPinned ? tSnooze("unpinFirst") : tSnooze("actionEllipsis"),
      className: "om-button om-button-secondary om-email-card-action",
      disabled: commandBusy || message.isPinned === true,
      onSelect: () => { setSnoozeOpen(true); },
    }] : []),
  ];
  const snoozeItem = snoozeItems[0];
  const snoozeButton = snoozeItem && !compactInboxLayout ? (
    <button type="button" className="om-button om-button-secondary om-email-card-action om-card-snooze-action"
      disabled={snoozeItem.disabled} title={snoozeItem.label} onClick={snoozeItem.onSelect}>
      {snoozeItem.key === "unsnooze" ? <AlarmClockOff size={14} aria-hidden="true" /> : <AlarmClock size={14} aria-hidden="true" />}
      <span className="om-email-card-action-label">{snoozeItem.label}</span>
    </button>
  ) : null;
  const markItems = compactInboxLayout ? [...baseMarkItems, ...snoozeItems] : baseMarkItems;
  // Mute lives in More, not Mark: Mark is for read, flag and pin state.
  const muteItems = muteOffered ? [{
    key: message.mutedAt ? "unmute" : "mute",
    label: message.mutedAt ? tMute("unmute") : tMute("mute"),
    className: "om-button om-button-secondary om-email-card-action",
    disabled: commandBusy,
    onSelect: () => { void handleMute(!message.mutedAt); },
  }] : [];
  function outcomeMenuItem(action: EmailOutcomeAction, disabled = false) {
    return {
      key: action.label,
      label: outcomeButtonLabel(action),
      className: actionButtonClassName(action),
      disabled,
      onSelect: () => handleOutcomeAction(action),
      title: action.helpText,
      ariaLabel: action.ariaLabel,
    };
  }
  const dangerItems = actionModel.dangerActions.map(action => outcomeMenuItem(action, commandBusy));

  const responseActions = doneAction || replyAction || (showForwardButton && forwardAction) ? (
    <div className="om-inbox-response-actions" role="group" aria-label={tInbox("messageActions.respond")}>
      {doneAction}
      {replyAction}
      {replyAllAction}
      {showForwardButton && forwardAction ? (
        <button
          type="button"
          className={actionButtonClassName(forwardAction)}
          onClick={() => handleOutcomeAction(forwardAction)}
          title={forwardAction.helpText}
          aria-label={forwardAction.ariaLabel}
        >
          {outcomeActionIcon(forwardAction)}
          <span className="om-email-card-action-label">{outcomeButtonLabel(forwardAction)}</span>
        </button>
      ) : null}
    </div>
  ) : null;
  const folderTargets = message.direction === "outgoing" ? [] : moveTargets(mailFolders, [message.accountId]);
  const moveItems = actionModel.moveActions.map(action => outcomeMenuItem(action));

  const receivedAt = formatRelativeDate(messageDetail?.receivedAt ?? message.receivedAt);
  const envelope = (
    <details className="om-message-envelope">
      <summary id={"message-reading-title-" + message.id}>
        <strong>{senderLabel}</strong>
        <span>{receivedAt}</span>
        {showReceivingAccount && message.accountEmail ? (
          <span
            className="om-inbox-account-badge om-inbox-reading-account-badge"
            title={inboxAccountBadgeLabel(message)}
            aria-label={inboxAccountBadgeLabel(message)}
          >
            <Inbox size={11} aria-hidden="true" />
            <span className="om-inbox-account-badge-text">{inboxAccountBadgeLabel(message)}</span>
          </span>
        ) : null}
      </summary>
      <dl className="om-message-metadata">
        {phoneReader && message.subject ? <div><dt>{localizedCopy(interfaceLocale, "Subject", "主题", "件名")}</dt><dd>{message.subject}</dd></div> : null}
        <div><dt>{tEmail("from")}</dt><dd>{fullSender}</dd></div>
        <div>
          <dt>{tEmail("to")}</dt>
          <dd>{(messageDetail?.recipients ?? message.recipients).join(", ") || "Unknown"}</dd>
        </div>
        <div><dt>{tEmail("date")}</dt><dd>{receivedAt}</dd></div>
        {selectedCc.length ? <div><dt>Cc</dt><dd>{selectedCc.join(", ")}</dd></div> : null}
        {selectedBcc.length ? <div><dt>Bcc</dt><dd>{selectedBcc.join(", ")}</dd></div> : null}
      </dl>
    </details>
  );

  const fromLabel = lc("From", "发件人", "差出人");
  const toLabel = lc("To", "收件人", "宛先");
  const checkingSenderLabel = lc("Checking sending address…", "正在检查发件地址…", "送信アドレスを確認中…");
  const senderWarning = senderOptions?.warning === sendingAddressesError
    ? lc(sendingAddressesError, "无法加载发件地址。", "送信アドレスを読み込めませんでした。")
    : senderOptions?.warning;
  const forwardedContentLabel = lc("Forwarded email content", "转发邮件内容", "転送するメールの内容");
  const cancelLabel = lc("Cancel", "取消", "キャンセル");
  const savingLabel = lc("Saving…", "正在保存…", "保存中…");
  const saveDraftLabel = lc("Save draft", "保存草稿", "下書きを保存");
  const sendingLabel = lc("Sending…", "正在发送…", "送信中…");
  const sendLabel = lc("Send", "发送", "送信");
  const draftWithLabel = lc(`Draft with ${managerName}`, `用 ${managerName} 起草`, `${managerName} で下書き`);
  const triageChips = (
    <>
      {message.triage.reviewState === "delayed" ? (
        <span
          className="om-badge om-badge-amber om-inbox-triage-retry"
          role="status"
        >
          {lc("Triage delayed", "分类延迟", "仕分けが遅れています")}
        </span>
      ) : null}
      {urgencyReasons.map((chip) => (
        <span key={chip}>{chip}</span>
      ))}
      {message.workState === "pending_review" ||
      message.workState === "pending" ? (
        <span>{lc("Proposal waiting", "有待处理的提案", "提案が保留中")}</span>
      ) : null}
      {message.linkedRecordCount > 0 ? (
        <span>
          {lc(
            `Linked to ${message.linkedRecordCount} record${message.linkedRecordCount === 1 ? "" : "s"}`,
            `已关联 ${message.linkedRecordCount} 条记录`,
            `${message.linkedRecordCount} 件の記録にリンク`,
          )}
        </span>
      ) : null}
    </>
  );
  const categoryChips = (
    <>
      {presentation.chips.length > 0 ? (
        <div
          className="email-action-items"
          aria-label={lc(`Categories for ${message.subject || "email"}`, `“${message.subject || "邮件"}”的分类`, `「${message.subject || "メール"}」のカテゴリ`)}
        >
          {presentation.chips
            .filter((chip) => !urgencyReasons.includes(chip))
            .map((chip) => (
              <span key={chip}>{chip}</span>
            ))}
        </div>
      ) : null}
      {suggestedLabels.length > 0 ? (
        <div
          className="email-action-items"
          aria-label={lc(`Suggestions for ${message.subject || "email"}`, `“${message.subject || "邮件"}”的建议`, `「${message.subject || "メール"}」の提案`)}
        >
          <span>
            {lc(
              `${suggestedLabels.length} category suggestion${suggestedLabels.length === 1 ? "" : "s"}`,
              `${suggestedLabels.length} 个分类建议`,
              `カテゴリの提案 ${suggestedLabels.length} 件`,
            )}
          </span>
        </div>
      ) : null}
    </>
  );
  const confirmDelivery = !hideToolbarActions && getMessageTriage(statusSource).reason === smtpSenderCheckPendingReason && mailStatus !== "done" ? (
    <button type="button" className="om-button om-button-secondary" disabled={organizationBusy} onClick={() => changeStatus("done")}>
      {localizedCopy(interfaceLocale, "Confirm delivery", "确认送达", "受信を確認")}
    </button>
  ) : null;
  const triageSummary = (
    <div className="email-action-items" aria-label={lc("Triage summary for " + (message.subject || "email"), `“${message.subject || "邮件"}”的分类摘要`, `「${message.subject || "メール"}」の仕分けの概要`)}>
      <ConversationStatus
        message={messageDetail?.conversationHeadId && messageDetail.conversationHeadId !== message.id ? messageDetail : message}
        priority={messageDetail?.conversationHeadId && messageDetail.conversationHeadId !== message.id ? messageDetail.triage.priority : triage.priority}
        explainOnDemand={phoneReader}
      >
        {isReadingPane ? <>
          <EmailProjectPicker key={message.id} messageId={message.id} />
          {!phoneReader && confirmDelivery}
          {triageChips}{categoryChips}
        </> : null}
      </ConversationStatus>
      {isReadingPane && !hideToolbarActions && message.direction !== "outgoing" ? (
        <ReadWithAiSender key={message.id} messageId={message.id} sender={message.normalizedFromEmail || message.fromEmail} triage={message.triage} />
      ) : null}
      {!isReadingPane && triageChips}
    </div>
  );

  const canFollowUp = Boolean(onSaveFollowUp) && !hideToolbarActions && !["spam", "trash"].includes(message.triage.disposition);
  const followUpState = useEmailFollowUpDate(message.id, canFollowUp);
  const followUp = canFollowUp && onSaveFollowUp
    ? <ManualEmailFollowUp key={userId + message.id} state={followUpState} onSave={onSaveFollowUp} />
    : null;
  const showReaderStatus = !hideToolbarActions && moveItems.length > 0 && (!responseOnly || Boolean(followUp));
  const supportMenuItems = moreSupportActions.map(action =>
    outcomeMenuItem(action, draftingBusy && (action.kind === "draft" || action.kind === "auto_draft")),
  );
  const actionBar = responseOnly ? (compactInboxLayout ? null : responseActions) : (
    <div
      className={
        isReadingPane
          ? "om-email-card-actions om-email-reader-actions"
          : "om-email-card-actions"
      }
      aria-label={lc(`Actions for ${message.subject || "email"}`, `“${message.subject || "邮件"}”的操作`, `「${message.subject || "メール"}」の操作`)}
    >
      {!isReadingPane ? (
        <>
          <button
            type="button"
            className={
              message.isFlagged
                ? "om-button om-button-secondary om-email-card-action active"
                : "om-button om-button-secondary om-email-card-action"
            }
            aria-label={flagLabel}
            title={flagLabel}
            aria-pressed={message.isFlagged === true}
            aria-busy={commandBusy}
            disabled={commandBusy}
            onClick={() =>
              void handleDirectCommand(message.isFlagged ? "unflag" : "flag")
            }
          >
            <Flag size={14} fill={message.isFlagged ? "currentColor" : "none"} />
            <span className="om-email-card-action-label">
              {flagLabel}
            </span>
          </button>
          {canPinInboxMessage(message) ? (
            <button
              type="button"
              className={
                message.isPinned
                  ? "om-button om-button-secondary om-email-card-action active"
                  : "om-button om-button-secondary om-email-card-action"
              }
              aria-label={pinLabel}
              title={pinLabel}
              aria-pressed={message.isPinned === true}
              aria-busy={pinBusy || commandBusy}
              disabled={pinBusy || commandBusy}
              onClick={() =>
                void handleDirectCommand(message.isPinned ? "unpin" : "pin")
              }
            >
              <Pin size={14} fill={message.isPinned ? "currentColor" : "none"} />
              <span className="om-email-card-action-label">
                {pinBusy || commandBusy
                  ? lc("Saving", "正在保存", "保存中")
                  : pinLabel}
              </span>
            </button>
          ) : null}
        </>
      ) : null}
      {!isReadingPane && replyAction}
      {actionModel.workAction && !overflowWorkAction ? (
        <button
          type="button"
          className="om-button om-button-primary om-email-card-action"
          disabled={
            (actionModel.workAction.kind === "draft" ||
              actionModel.workAction.kind === "auto_draft") &&
            draftingBusy
          }
          onClick={() =>
            handleOutcomeAction(actionModel.workAction as EmailOutcomeAction)
          }
          title={actionModel.workAction.helpText}
          aria-label={actionModel.workAction.ariaLabel}
        >
          {outcomeActionIcon(actionModel.workAction)}
          <span className="om-email-card-action-label">
            {outcomeButtonLabel(actionModel.workAction)}
          </span>
        </button>
      ) : null}
      {openAction ? (
        <button
          type="button"
          className="om-button om-button-secondary om-email-card-action"
          onClick={() => handleOutcomeAction(openAction)}
          title={openAction.helpText}
          aria-label={openAction.ariaLabel}
        >
          <FileText size={14} />
          <span className="om-email-card-action-label">
            {outcomeButtonLabel(openAction)}
          </span>
        </button>
      ) : null}
      {actionModel.supportActions.filter((action) => action.kind !== "forward" && !(showForwardButton && isForwardAction(action)) && !overflowWorkAction).map((action) => (
        <button
          key={action.label}
          type="button"
          className={actionButtonClassName(action)}
          disabled={
            (action.kind === "draft" || action.kind === "auto_draft") &&
            draftingBusy
          }
          onClick={() => handleOutcomeAction(action)}
          title={action.helpText}
          aria-label={action.ariaLabel}
        >
          {outcomeActionIcon(action)}
          <span className="om-email-card-action-label">
            {outcomeButtonLabel(action)}
          </span>
        </button>
      ))}
      {!compactInboxLayout && moveItems.length > 0 ? (
        <ActionMenu
          className="om-card-move-menu"
          compact={isReadingPane && compactActionPresentation}
          viewportAnchor={isReadingPane ? "end" : undefined}
          openRequest={
            compactMenuOpenRequest?.menu === "move"
              ? compactMenuOpenRequest.requestId
              : undefined
          }
          icon={<ArrowDownUp size={14} />}
          label={tInbox("queues.move")}
          items={moveItems}
        />
      ) : null}
      {snoozeButton}
      {sharedToolbar ? (
        <ActionMenu className="om-card-mark-menu" label={lc("Mark", "标记", "マーク")} items={markItems} viewportAnchor="start" />
      ) : null}
      {sharedToolbar && !compactInboxLayout && responseActions}
      <ActionMenu
        className="om-card-more-menu"
        compact={isReadingPane && compactActionPresentation}
        openRequest={
          compactMenuOpenRequest?.menu === "more"
            ? compactMenuOpenRequest.requestId
            : undefined
        }
        icon={<MoreHorizontal size={16} aria-hidden="true" />}
        iconOnly
        label={lc("More", "更多", "その他")}
        closeLabel={phoneReader ? localizedCopy(interfaceLocale, "Close", "关闭", "閉じる") : undefined}
        dialogLabel={phoneReader ? localizedCopy(interfaceLocale, "More actions", "更多操作", "その他の操作") : undefined}
        viewportAnchor="end"
        compactContent={phoneReader && !hideToolbarActions ? <div className="om-phone-reader-actions">{triageSummary}{followUp}</div> : undefined}
        leadingGroup={compactInboxLayout && moveItems.length ? { label: tInbox("queues.move"), items: moveItems } : undefined}
        items={[
          ...(phoneReader && canReplyAll ? [{
            key: "reply-all",
            label: localizedCopy(interfaceLocale, "Reply all", "回复全部", "全員に返信"),
            className: "om-button om-button-secondary om-email-card-action",
            onSelect: toggleReplyAll,
          }] : []),
          ...(!sharedToolbar ? markItems : []),
          ...muteItems,
          ...(isReadingPane && suggestion.action ? [suggestion.action] : []),
          {
            key: "start-project",
            label: tProject("startFromEmail"),
            className: "om-button om-button-secondary om-email-card-action",
            onSelect: () => navigateClient("/projects?email=" + encodeURIComponent(message.id)),
          },
          ...(folderTargets.length ? [{
            key: "move-to-folder",
            label: tInboxFilters("moveToFolder"),
            className: "om-button om-button-secondary om-email-card-action",
            onSelect: () => setMoveFolderOpen(true),
          }] : []),
          ...(message.direction === "outgoing" ? [] : [{
            key: "make-rule",
            label: tInbox("makeRuleFromEmail"),
            className: "om-button om-button-secondary om-email-card-action",
            onSelect: () => navigateClient(emailRuleHref(message, window.location.pathname, window.location.search)),
          }]),
          // "Never put in": the quickest way to stop similar mail landing in this status again.
          ...(message.direction === "outgoing" || !keepOutStatuses.has(message.workflowState) ? [] : [{
            key: "keep-out-rule",
            label: tInbox("keepOutRuleFromEmail", { status: tInbox(`queues.steps.${message.workflowState}`) }),
            className: "om-button om-button-secondary om-email-card-action",
            onSelect: () => navigateClient(emailRuleHref(message, window.location.pathname, window.location.search, { keepOut: true })),
          }]),
          ...supportMenuItems,
          ...(actionModel.detailsAction
            ? [
                {
                  key: actionModel.detailsAction.label,
                  label: outcomeButtonLabel(actionModel.detailsAction),
                  className: actionButtonClassName(actionModel.detailsAction),
                  onSelect: () =>
                    handleOutcomeAction(
                      actionModel.detailsAction as EmailOutcomeAction,
                    ),
                  title: actionModel.detailsAction.helpText,
                  ariaLabel: actionModel.detailsAction.ariaLabel,
                },
              ]
            : []),
          ...dangerItems,
        ]}
      />
      {suggestion.dialog}
      {isReadingPane && !sharedToolbar && !compactInboxLayout && responseActions}
      {folderTargets.length ? <MoveToFolderDialog open={moveFolderOpen} accountId={message.accountId} messageIds={[message.id]} onClose={() => setMoveFolderOpen(false)} /> : null}
    </div>
  );
  const readerActions = sharedToolbar
    ? (!hideToolbarActions && toolbarTarget ? createPortal(actionBar, toolbarTarget) : null)
    : actionBar;

  return (
    <>
      <article
        className={
          isReadingPane
            ? "email-draft-card om-email-message-card om-email-reading-pane-card"
            : "email-draft-card om-email-message-card"
        }
      >
        {!compactInboxLayout && followUp}
        {isReadingPane && compactInboxLayout ? (
          <div className="om-inbox-reader-header" data-phone-reader={phoneReader || undefined}>
            <strong className="om-inbox-reader-subject">{message.subject || localizedCopy(interfaceLocale, "(no subject)", "（无主题）", "（件名なし）")}</strong>
            <div ref={setConversationTabsTarget} className="om-inbox-conversation-views" />
            {envelope}
            {phoneReader && canFollowUp && followUpState.saved ? (
              <small className="om-phone-reader-follow-up">
                {localizedCopy(interfaceLocale, "Follow-up:", "跟进日期：", "フォローアップ：")} {followUpState.saved}
              </small>
            ) : null}
            {responseActions}
            <div className="om-email-reader-toolbar" ref={actionBarRef}>
              {phoneReader && confirmDelivery}
              {!phoneReader && !responseOnly && triageSummary}
              {!phoneReader && (showReaderStatus || followUp) && (
                <div className="om-inbox-reader-status-actions">
                  {showReaderStatus && (
                    <ActionMenu
                      className="om-inbox-reader-status"
                      compact={compactActionPresentation}
                      viewportAnchor="end"
                      icon={<ChevronDown size={14} aria-hidden="true" />}
                      label={tInbox("queues.move")}
                      items={moveItems}
                    />
                  )}
                  {followUp}
                </div>
              )}
              {readerActions}
            </div>
          </div>
        ) : (
          <>
            <div className="email-draft-head">
              <div>
                {!isReadingPane ? <small>
                  {message.fromEmail} · {formatRelativeDate(message.receivedAt)}
                  {message.accountEmail ? <span className="om-badge" style={{overflowWrap:"anywhere"}}>{message.accountEmail}</span> : null}
                </small> : null}
                <strong>{message.subject || "(no subject)"}</strong>
              </div>
              {isReadingPane && <div ref={setConversationTabsTarget} className="om-inbox-conversation-views" />}
            </div>
            {isReadingPane ? (
              <>
                {envelope}
                <div className="om-email-reader-toolbar" ref={actionBarRef}>
                  {!responseOnly && triageSummary}
                  {readerActions}
                </div>
              </>
            ) : (
              <>
                {triageSummary}
                {categoryChips}
                {actionBar}
              </>
            )}
          </>
        )}

        {isReadingPane && !responseOnly && !hideToolbarActions && messageDetail?.notificationRuleProposal ? (
          <NotificationRuleSuggestion key={message.id} proposal={messageDetail.notificationRuleProposal} />
        ) : null}

        {draftingUnavailable ? (
          <div
            className="om-draft-unavailable"
            role="status"
            aria-live="polite"
          >
            <p>
              <strong>{lc("Drafting issue.", "起草出现问题。", "下書きの作成で問題が発生しました。")}</strong> {draftingUnavailable}
            </p>
          </div>
        ) : null}
        {activeInlinePanel === "forward" ? (
          <div className="om-forward-draft-form om-composer" role="group" aria-label={lc("Forward composer", "转发编辑器", "転送の作成")} data-compose-for={message.id}>
            <div className="om-compose-heading">
              <h3 className="om-composer-title">{lc("Forward", "转发", "転送")}</h3>
              {actionModel.canDraft ? composeModeSwitch("forward", Boolean(forwardSaving)) : null}
            </div>
            {composeTargetChip(forwardTarget, "forward", Boolean(forwardSaving))}
            <div className="om-reply-from"><span>{fromLabel}</span>
              {replyAccountId && senderOptions?.senders.length && !savedSenderDraft ? (
                <select aria-label={fromLabel} value={replySender ?? ""} disabled={Boolean(forwardSaving)} onChange={event => setReplySenderSelection(event.target.value)}>
                  {!replySender ? <option value="" disabled>{lc("Choose a sender", "选择发件人", "差出人を選択")}</option> : null}
                  {senderOptions.senders.map(email => <option key={email} value={email}>{email}{senderOptions.smtpIdentityIds?.[email.toLowerCase()] ? " · SMTP" : ""}</option>)}
                </select>
              ) : <strong>{replySender ?? (replyAccountId ? checkingSenderLabel : lc("Original sending account", "原发件账户", "元の送信アカウント"))}</strong>}
            </div>
            {replyAccountId && senderOptions?.warning ? <p role="status">{senderWarning} <button type="button" onClick={() => retryReplySenders(value => value + 1)}>{lc("Retry", "重试", "再試行")}</button></p> : null}
            <div className="om-forward-recipient-row">
              <RecipientInput locale={interfaceLocale}
                label={lc("Forward to", "转发给", "転送先")}
                visibleLabel={toLabel}
                disabled={Boolean(forwardSaving)}
                flushRef={forwardToFlushRef}
                recipients={forwardToRecipients}
                onChange={setForwardToRecipients}
                suggestions={manualRecipientSuggestions}
                onSearch={searchManualRecipients}
                placeholder={lc("Name or email address", "姓名或邮箱地址", "名前またはメールアドレス")}
              />
              <div className="om-forward-recipient-actions">
                <button
                  type="button"
                  className="om-button-link"
                  aria-expanded={forwardCcVisible}
                  onClick={() => setForwardCcVisible((visible) => !visible)}
                >
                  {forwardCcRecipients.length
                    ? "Cc (" + forwardCcRecipients.length + ")"
                    : "Cc"}
                </button>
                <button
                  type="button"
                  className="om-button-link"
                  aria-expanded={forwardBccVisible}
                  onClick={() => setForwardBccVisible((visible) => !visible)}
                >
                  {forwardBccRecipients.length
                    ? "Bcc (" + forwardBccRecipients.length + ")"
                    : "Bcc"}
                </button>
              </div>
            </div>
            {forwardCcVisible ? (
              <RecipientInput locale={interfaceLocale}
                label="Cc"
                disabled={Boolean(forwardSaving)}
                flushRef={forwardCcFlushRef}
                recipients={forwardCcRecipients}
                onChange={setForwardCcRecipients}
                suggestions={manualRecipientSuggestions}
                onSearch={searchManualRecipients}
              />
            ) : null}
            {forwardBccVisible ? (
              <RecipientInput locale={interfaceLocale}
                label="Bcc"
                disabled={Boolean(forwardSaving)}
                flushRef={forwardBccFlushRef}
                recipients={forwardBccRecipients}
                onChange={setForwardBccRecipients}
                suggestions={manualRecipientSuggestions}
                onSearch={searchManualRecipients}
              />
            ) : null}
            <label className="om-reply-subject">
              <span>{lc("Subject", "主题", "件名")}</span>
              <input aria-label={lc("Forward subject", "转发主题", "転送の件名")} readOnly value={forwardSubjectForMessage(message.subject)} />
            </label>
            <div className="om-inline-editor-box" {...forwardFileDrop}>
            <EmailFormatEditor
              value={forwardNote}
              onChange={setForwardNote}
              disabled={Boolean(forwardSaving)}
              ariaLabel={lc("Message (optional)", "附言（可选）", "メッセージ（任意）")}
              placeholder={lc("Add a note above the forwarded message…", "在转发的邮件上方添加附言…", "転送するメールの上にメモを追加…")}
              savedReplies={{ userId, accountId: replyAccountId, language: messageLanguage }}
            />
            <DraftAttachments attachments={visibleForwardAttachments} queued={forwardFiles.queued} disabled={Boolean(forwardSaving)}
              onFiles={forwardFiles.add} onRemoveQueued={forwardFiles.remove} onRemove={id => void removeInlineAttachment("forward", id)} />
            {selectedSmtpIdentity ? null : <ComposeSignatureEditor
              label={lc("Forward signature", "转发签名", "転送の署名")}
              className="om-forward-signature"
              signature={editableForwardSignature}
              defaultSignature={savedForwardSignature}
              disabled={Boolean(forwardSaving)}
              saving={forwardSignatureSaving}
              status={forwardSignatureStatus}
              onChange={signatureText => {
                forwardSignatureEdited.current = true;
                setEditableForwardSignature(current => ({ ...current, signatureText }));
              }}
              onToggle={included => {
                forwardSignatureEdited.current = true;
                setEditableForwardSignature(current => normalizeEmailDraftSignature({ ...current, disabled: !included }));
              }}
              onSave={() => void saveForwardSignatureAsDefault()}
            />}
            </div>
            <details className="om-forward-preview" aria-label={lc("Forwarded email preview", "转发邮件预览", "転送するメールのプレビュー")}>
              <summary>{lc("Forwarded message", "转发的邮件", "転送するメール")}</summary>
              <div>
                {forwardTarget ? (
                  // Reviewed: bodyHtml comes from sanitizeEmailHtmlBody on the server.
                  // nosemgrep: albarque-unsanitised-html
                  forwardTarget.bodyHtml ? (
                    <div
                      aria-label={forwardedContentLabel}
                      className="om-email-thread-html om-forward-preview-html"
                      dangerouslySetInnerHTML={{ __html: forwardTarget.bodyHtml }}
                    />
                  ) : (
                    <pre aria-label={forwardedContentLabel}>{forwardTargetPreview(forwardTarget)}</pre>
                  )
                // Reviewed: bodyHtml comes from sanitizeEmailHtmlBody on the server.
                // nosemgrep: albarque-unsanitised-html
                ) : messageDetail?.bodyHtml ? (
                  <div
                    aria-label={forwardedContentLabel}
                    className="om-email-thread-html om-forward-preview-html"
                    dangerouslySetInnerHTML={{ __html: messageDetail.bodyHtml }}
                  />
                ) : (
                  <pre aria-label={forwardedContentLabel}>
                    {buildForwardPreview(message, messageDetail?.bodyText)}
                  </pre>
                )}
              </div>
            </details>

            <div className="om-row-actions om-composer-footer">
              <EmailRevision key={message.id} managerName={managerName} text={forwardNote} onApply={setForwardNote} disabled={Boolean(forwardSaving)} />
              <label className="om-inline-priority"><input type="checkbox" checked={forwardHighPriority} disabled={Boolean(forwardSaving)} onChange={event => setForwardHighPriority(event.target.checked)} />{inlinePriorityLabel}</label>
              <button type="button" className="om-button om-button-quiet" disabled={Boolean(forwardSaving)} onClick={() => { forwardFiles.clear(); setForwardAttachmentDraft(undefined); setForwardTarget(null); setActiveInlinePanel(null); }}>{cancelLabel}</button>
              <button type="button" className="om-button om-button-secondary" disabled={Boolean(forwardSaving) || replySenderRequired} onClick={() => void handleForwardSave(false)}>
                {forwardSaving === "save" ? savingLabel : saveDraftLabel}
              </button>
              <button type="button" className="om-button om-button-primary" disabled={Boolean(forwardSaving) || replySenderRequired} onClick={() => void handleForwardSave(true)}>
                {forwardSaving === "send" ? sendingLabel : sendLabel}
              </button>
            </div>
          </div>
        ) : null}
        {(!replyDraft || replyTarget || composerDraftActive) &&
        actionModel.canDraft &&
        activeInlinePanel === "manual_reply" ? (
          <div className="om-manual-reply-editor om-composer" role="group" aria-label={lc("Reply composer", "回复编辑器", "返信の作成")} data-compose-for={message.id}>
            <div className="om-compose-heading">
              <h3 className="om-composer-title">{manualReplyAll ? lc("Reply all", "回复全部", "全員に返信") : lc("Reply", "回复", "返信")}</h3>
              {composeModeSwitch(manualReplyAll ? "reply_all" : "reply", manualSaving)}
            </div>
            {composeTargetChip(replyTarget, "reply", manualSaving)}
            <div className="om-reply-from">
              <span>{fromLabel}</span>
              {replyAccountId && senderOptions?.senders.length && !savedSenderDraft ? (
                <select aria-label={fromLabel} value={replySender ?? ""} disabled={manualSaving}
                  onChange={event => setReplySenderSelection(event.target.value)}>
                  {!replySender ? <option value="" disabled>{lc("Choose a sender", "选择发件人", "差出人を選択")}</option> : null}
                  {senderOptions.senders.map(email => <option key={email} value={email}>{email}{senderOptions.smtpIdentityIds?.[email.toLowerCase()] ? " · SMTP" : ""}</option>)}
                </select>
              ) : (
                <strong role="status">{replySender ?? (senderOptions ? lc("Sender unavailable", "无可用发件人", "差出人を利用できません") : checkingSenderLabel)}</strong>
              )}
            </div>
            {replyAccountId && senderOptions?.warning ? (
              <div className="om-reply-sender-warning">
                <span role="status">{senderWarning}</span>
                <button type="button" className="om-button-link" disabled={manualSaving}
                  onClick={() => retryReplySenders(value => value + 1)}>{lc("Retry", "重试", "再試行")}</button>
              </div>
            ) : null}
            <div className="om-reply-recipient-row">
              <RecipientInput locale={interfaceLocale}
                label={toLabel}
                disabled={manualSaving}
                flushRef={manualToFlushRef}
                recipients={manualToRecipients}
                onChange={setManualToRecipients}
                suggestions={manualRecipientSuggestions}
                onSearch={searchManualRecipients}
              />
              <div className="om-reply-recipient-actions">
                <button
                  type="button"
                  className="om-button-link"
                  aria-expanded={manualCcVisible}
                  onClick={() => setManualCcVisible((visible) => !visible)}
                >
                  {visibleManualCcRecipients.length
                    ? `Cc (${visibleManualCcRecipients.length})`
                    : "Cc"}
                </button>
                <button
                  type="button"
                  className="om-button-link"
                  aria-expanded={manualBccVisible}
                  onClick={() => setManualBccVisible((visible) => !visible)}
                >
                  {manualBccRecipients.length
                    ? `Bcc (${manualBccRecipients.length})`
                    : "Bcc"}
                </button>
              </div>
            </div>
            {manualCcVisible ? (
              <RecipientInput locale={interfaceLocale}
                label="Cc"
                disabled={manualSaving}
                flushRef={manualCcFlushRef}
                recipients={visibleManualCcRecipients}
                onChange={
                  manualReplyAll
                    ? updateManualReplyCcRecipients
                    : setManualCcRecipients
                }
                suggestions={manualRecipientSuggestions}
                onSearch={searchManualRecipients}
              />
            ) : null}
            {manualBccVisible ? (
              <RecipientInput locale={interfaceLocale}
                label="Bcc"
                disabled={manualSaving}
                flushRef={manualBccFlushRef}
                recipients={manualBccRecipients}
                onChange={setManualBccRecipients}
                suggestions={manualRecipientSuggestions}
                onSearch={searchManualRecipients}
              />
            ) : null}
            {manualReplyAll ? (
              <p className="om-reply-all-count" role="status">
                {(() => {
                  const people = new Set([...manualToRecipients, ...visibleManualCcRecipients, ...manualBccRecipients].map((recipient) => recipient.email)).size;
                  return lc(`Reply all goes to ${people} ${people === 1 ? "person" : "people"}.`, `回复全部将发送给 ${people} 人。`, `全員に返信すると ${people} 人に送られます。`);
                })()}
              </p>
            ) : null}
            <label className="om-reply-subject">
              <span>{lc("Subject", "主题", "件名")}</span>
              <input
                aria-label={lc("Reply subject", "回复主题", "返信の件名")}
                readOnly
                value={replySubjectForMessage(replyTarget?.subject ?? message.subject)}
              />
            </label>
            <div className="om-inline-editor-box" {...replyFileDrop}>
            <div className="om-reply-writing">
              {draftingBusy ? (
                <p className="om-draft-progress-status" role="status" aria-live="polite">
                  {localizedCopy(
                    interfaceLocale,
                    `${managerName} is drafting a reply…`,
                    `${managerName} 正在起草回复…`,
                    `${managerName} が返信の下書きを作成しています…`,
                  )}
                </p>
              ) : null}
              <EmailFormatEditor
                ariaLabel={lc(`Manual reply for ${message.subject}`, `回复“${message.subject}”`, `「${message.subject}」への返信`)}
                placeholder={
                  draftingBusy
                    ? localizedCopy(
                        interfaceLocale,
                        `${managerName} is drafting your reply…`,
                        `${managerName} 正在起草您的回复…`,
                        `${managerName} が返信の下書きを作成しています…`,
                      )
                    : lc("Write your reply…", "写下你的回复…", "返信を入力…")
                }
                disabled={manualSaving}
                value={manualText}
                onChange={(text) => {
                  if (draftingBusy) manualTextEditedDuringDraftRef.current = true;
                  setManualText(text);
                }}
                savedReplies={{ userId, accountId: replyAccountId, language: messageLanguage,
                  recipientName: savedReplyRecipientName(replyTarget ? replyTarget.fromLabel : senderLabel) }}
              />
            </div>
            <DraftAttachments attachments={visibleReplyAttachments} queued={replyFiles.queued} disabled={manualSaving}
              onFiles={replyFiles.add} onRemoveQueued={replyFiles.remove} onRemove={id => void removeInlineAttachment("reply", id)} />
            {selectedSmtpIdentity ? null : <ComposeSignatureEditor
              label={lc("Reply signature", "回复签名", "返信の署名")}
              signature={editableReplySignature}
              defaultSignature={savedReplySignature}
              disabled={manualSaving}
              saving={replySignatureSaving}
              status={replySignatureStatus}
              onChange={signatureText => {
                replySignatureEdited.current = true;
                setEditableReplySignature(current => ({ ...current, signatureText }));
              }}
              onToggle={included => {
                replySignatureEdited.current = true;
                setEditableReplySignature(current => normalizeEmailDraftSignature({ ...current, disabled: !included }));
              }}
              onSave={() => void saveReplySignatureAsDefault()}
            />}
            </div>
            <EmailDraftQualityNotice text={manualText} />
            {composerDraftSummary && /^(?:Email draft needs review|邮件草稿需要审核|下書きの確認が必要です)/.test(composerDraftSummary) ? (
              <p role="status" className="om-email-quality-notice">{composerDraftSummary.split("\n")[0]}</p>
            ) : null}

            {manualError ? <p role="alert">{manualError}</p> : null}
            {actionModel.canDraft && (!replyDraft || composerDraftActive) && draftInstructionsOpen ? (
              <div className="om-draft-request">
                <input
                  aria-label={lc(`Drafting instructions for ${message.subject}`, `“${message.subject}”的起草说明`, `「${message.subject}」の下書き指示`)}
                  placeholder={localizedCopy(
                    interfaceLocale,
                    "Optional drafting instructions",
                    "可选起草说明",
                    "任意の下書き指示",
                  )}
                  disabled={manualSaving}
                  value={instructions}
                  onChange={(event) => setInstructions(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      const samePending = draftingBusy && (!instructions.trim() || instructions.trim() === activeDraftInstructions);
                      if (!manualSaving && !samePending) void handleDraft();
                    }
                  }}
                />
                <button
                  className="om-button om-button-secondary"
                  disabled={manualSaving || (draftingBusy && (!instructions.trim() || instructions.trim() === activeDraftInstructions))}
                  onClick={() => void handleDraft()}
                  type="button"
                >
                  <Send size={14} />
                  {draftingBusy && (!instructions.trim() || instructions.trim() === activeDraftInstructions)
                    ? lc("Drafting…", "正在起草…", "下書き作成中…")
                    : draftWithLabel}
                </button>
                <button
                  className="om-button om-button-secondary"
                  disabled={manualSaving}
                  onClick={() => {
                    cancelDrafting();
                    setDraftInstructionsOpen(false);
                    setInstructions("");
                  }}
                  type="button"
                >
                  {cancelLabel}
                </button>
              </div>
            ) : null}
            <div className="om-row-actions om-reply-footer om-composer-footer">
              {actionModel.canDraft && (!replyDraft || composerDraftActive) && !draftInstructionsOpen ? (
                <button type="button" className="om-button om-button-secondary"
                  disabled={manualSaving || draftingBusy || Boolean(manualText.trim())}
                  onClick={() => { void handleDraft(); }}>
                  <Sparkles size={15} aria-hidden="true" />{draftWithLabel}
                </button>
              ) : null}
              <EmailRevision key={message.id} managerName={managerName} text={manualText} onApply={setManualText} disabled={manualSaving || draftingBusy} />
              <label className="om-inline-priority"><input type="checkbox" checked={replyHighPriority} disabled={manualSaving} onChange={event => setReplyHighPriority(event.target.checked)} />{inlinePriorityLabel}</label>
              <button type="button" className="om-button om-button-quiet" disabled={manualSaving} onClick={() => { replyFiles.clear(); setReplyAttachmentDraft(undefined); cancelDrafting(); setDraftInstructionsOpen(false); setComposerDraftActive(false); setComposerDraftSummary(null); setActiveInlinePanel(null); }}>{cancelLabel}</button>
              <button type="button" className="om-button om-button-secondary" disabled={manualSaving || replySenderRequired || !replyHasContent} onClick={() => void handleManualSave()}>
                {manualSaving && !manualSending ? savingLabel : saveDraftLabel}
              </button>
              <button type="button" className="om-button om-button-primary" disabled={manualSaving || replySenderRequired || !replyHasContent} onClick={() => void handleManualSave(true)}>
                {manualSending ? sendingLabel : sendLabel}
              </button>
            </div>
          </div>
        ) : null}
        {replySending ? <p className="email-status" role="status">{tSend("cardSending")}</p> : null}
        {messageDrafts.length > 0 ? (
          <section
            className="om-inbox-draft-stack"
            aria-label={lc("Active email drafts", "当前邮件草稿", "作成中の下書き")}
          >
            {messageDrafts.filter(draft =>
              !(activeInlinePanel === "forward" && forwardDraftVersion && draft.id === forwardDraft?.id) &&
              !(activeInlinePanel === "manual_reply" && !replyTarget && composerDraftActive && draft.id === replyDraft?.id)
            ).map((draft) => (
              <div id={`email-draft-${draft.id}`} key={draft.id}>
                {draft.draftKind === "forward" && draft.state === "draft" ? (
                  <p className="email-status">
                    <strong>{lc("Forward draft.", "转发草稿。", "転送の下書き。")}</strong>{" "}
                    {lc("Send it or discard it; Reply remains available.", "发送或舍弃它；仍可以回复。", "送信するか破棄してください。返信は引き続き使えます。")}
                  </p>
                ) : null}
                {draft.state === "failed" ? (
                  <p className="email-status">
                    <strong>{lc("Send failed. Draft saved.", "发送失败，草稿已保存。", "送信に失敗しました。下書きは保存されています。")}</strong>{" "}
                    {lc("Edit and retry when ready.", "准备好后编辑并重试。", "準備ができたら編集して再試行してください。")}
                  </p>
                ) : null}
                {draft.state === "delivery_unknown" ? (
                  <Banner tone="warning">
                    {lc("Delivery could not be confirmed. Do not resend; check Sent first.", "无法确认是否送达。请勿重发，先查看已发送。", "配信を確認できませんでした。再送せず、まず送信済みを確認してください。")}
                  </Banner>
                ) : null}
                <EmailDraftCard
                  draft={draft}
                  recipientSource={message}
                  replyTools={inboxDraftKind(draft) === "reply" && ["draft", "failed", "bounced", "complained"].includes(draft.state) ? <ReplyPresentationEditor draft={draft} onSaved={updated => { onManualDraftSaved(updated); void loadMessageDetail(true); }} /> : undefined}
                  onChange={(value) => onDraftChange(draft.id, value)}
                  onReplyModeChange={(replyMode) =>
                    onDraftReplyModeChange(draft.id, replyMode)
                  }
                  onReject={() => onRejectDraft(draft.id)}
                  onSave={(recipients) => onSaveDraft(draft.id, draft.suggestedReply, recipients)}
                  onSend={(recipients) => sendDraft(draft.id, recipients)}
                  onRequestChanges={
                    inboxDraftKind(draft) === "reply"
                      ? handleRequestDraftChanges
                      : undefined
                  }
                />
              </div>
            ))}
          </section>
        ) : null}
        {isReadingPane ? (
          <section
            className="om-inbox-reading-message"
            aria-labelledby={`message-reading-title-${message.id}`}
          >
            {messageDetailLoading && !selectedBody ? (
              <p className="quiet" role="status">{localizedCopy(interfaceLocale, "Loading message…", "正在加载邮件…", "メールを読み込み中…")}</p>
            ) : null}
            {messageDetailError ? (
              <Banner tone="warning">{selectedBody ? tEmail("partialHistory") : messageDetailError}</Banner>
            ) : null}
            <EmailConversationReader items={threadItems} conversation={readerDetail?.conversation} selectedMessageId={message.id} hostMetadata={hostMetadata} tabsTarget={sharedToolbar || compactInboxLayout ? conversationTabsTarget : undefined} onMessageAction={actionModel.canDraft ? handleConversationAction : undefined} />
          </section>
        ) : (
          <p className="quiet om-email-preview">
            {message.cardPreview || message.preview}
          </p>
        )}
        {messageDrafts.length > 0 && shouldWarnMissingAttachment(message) ? (
          <Banner tone="warning">
            {lc("This draft mentions an attachment, but no source attachment is available in Albarque.", "这份草稿提到了附件，但 Albarque 中没有可用的原始附件。", "この下書きは添付ファイルに触れていますが、Albarque に元の添付ファイルがありません。")}
          </Banner>
        ) : null}
      </article>
      {!isReadingPane && messageDrawerOpen ? (
        <>
          <div
            className="om-sheet-overlay"
            aria-hidden="true"
            onClick={closeMessageDrawer}
          />
          <aside
            className="om-sheet om-message-detail-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby={`message-detail-title-${message.id}`}
          >
            <div className="om-sheet-header">
              <div>
                <h2 id={`message-detail-title-${message.id}`}>
                  {message.subject || lc("(no subject)", "（无主题）", "（件名なし）")}
                </h2>
              </div>
              <button
                ref={drawerCloseRef}
                type="button"
                className="om-icon-button"
                aria-label={lc("Close message", "关闭邮件", "メールを閉じる")}
                onClick={closeMessageDrawer}
              >
                <X size={16} />
              </button>
            </div>
            <div className="om-sheet-body om-message-detail-body">
              {messageDetailLoading ? (
                <p className="quiet" role="status">{localizedCopy(interfaceLocale, "Loading message…", "正在加载邮件…", "メールを読み込み中…")}</p>
              ) : null}
              {messageDetailError ? (
                <Banner tone="warning">{messageDetailError}</Banner>
              ) : null}
              <section className="om-detail-section">
                <h3>{lc("Message", "邮件", "メール")}</h3>
                <dl className="om-message-metadata">
                  <div>
                    <dt>{tEmail("from")}</dt>
                    <dd>{fullSender}</dd>
                  </div>
                  <div>
                    <dt>{tEmail("to")}</dt>
                    <dd>
                      {(messageDetail?.recipients ?? message.recipients).join(
                        ", ",
                      ) || lc("Unknown", "未知", "不明")}
                    </dd>
                  </div>
                  <div>
                    <dt>{tEmail("date")}</dt>
                    <dd>
                      {formatRelativeDate(
                        messageDetail?.receivedAt ?? message.receivedAt,
                      )}
                    </dd>
                  </div>
                  {selectedCc.length ? <div><dt>Cc</dt><dd>{selectedCc.join(", ")}</dd></div> : null}
                  {selectedBcc.length ? <div><dt>Bcc</dt><dd>{selectedBcc.join(", ")}</dd></div> : null}
                </dl>
                <EmailConversationReader items={threadItems} conversation={readerDetail?.conversation} selectedMessageId={message.id} hostMetadata={hostMetadata} tabsTarget={sharedToolbar || compactInboxLayout ? conversationTabsTarget : undefined} onMessageAction={actionModel.canDraft ? handleConversationAction : undefined} />
              </section>
              <details className="om-filter-details">
                <summary>{lc("Why Alba routed this", "Alba 这样分类的原因", "Alba がこう仕分けた理由")}</summary>
                <p>{triage.reason}</p>
                {triage.suggestedAction ? (
                  <p className="quiet">{triage.suggestedAction}</p>
                ) : null}
              </details>
            </div>
          </aside>
        </>
      ) : null}
      {triageSheetOpen ? (
        <>
          <div className="om-sheet-overlay" aria-hidden="true" onClick={() => setTriageSheetOpen(false)} />
          <aside
            className="om-sheet om-triage-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby={`triage-sheet-title-${message.id}`}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.stopPropagation();
                setTriageSheetOpen(false);
              }
              if (event.key === "Tab") {
                const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled), select:not(:disabled)"));
                const first = controls[0];
                const last = controls.at(-1);
                if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
                  event.preventDefault();
                  (event.shiftKey ? last : first)?.focus();
                }
              }
            }}
          >
            <div className="om-sheet-header">
              <h2 id={`triage-sheet-title-${message.id}`}>{tInbox("classification.organizationTitle")}</h2>
              <button
                ref={organizationCloseRef}
                type="button"
                className="om-icon-button"
                aria-label={tInbox("classification.closeOrganization")}
                onClick={() => setTriageSheetOpen(false)}
              >
                <X size={16} />
              </button>
            </div>
            <div className="om-sheet-body om-triage-sheet-body" aria-busy={organizationBusy}>
              <p className="om-triage-subject">{message.subject || lc("(no subject)", "（无主题）", "（件名なし）")}</p>
              <label className="om-triage-setting">
                <span>
                  <strong>{tInbox("classification.workflow")}</strong>
                  <small className="quiet">{tInbox("classification.conversationScope")}</small>
                </span>
                <select
                  aria-label={tInbox("classification.workflow")}
                  aria-describedby={statusReason ? `triage-status-reason-${message.id}` : undefined}
                  value={mailStatus === "waiting" ? "fyi" : mailStatus}
                  disabled={organizationBusy || messageDetailLoading}
                  onChange={(event) => changeStatus(event.target.value as MailStatus)}
                >
                  {(Object.keys(statusCommands) as MailStatus[]).filter(status => status !== "waiting").map((status) => (
                    <option key={status} value={status}>{tInbox(`classification.workflows.${status}`)}</option>
                  ))}
                </select>
              </label>
              {statusReason && (
                <p id={`triage-status-reason-${message.id}`} className="om-triage-reason quiet">
                  <strong>{tInbox("classification.statusReason")}</strong>{" "}
                  {statusReason}
                </p>
              )}
              {ruleExcluded && (
                <p className="om-triage-reason quiet">
                  {tInbox("classification.ruleExcluded", { from: tInbox(`classification.workflows.${ruleExcluded.from}`), to: tInbox(`classification.workflows.${ruleExcluded.to}`) })}
                </p>
              )}
              <section className="om-triage-setting om-triage-categories">
                <div>
                  <h3>{tInbox("classification.categories")}</h3>
                  <small className="quiet">{tInbox(customLabels.length ? "classification.categoryScope" : "classification.noCategories")}</small>
                </div>
                <select
                  aria-label={tInbox("classification.addCategory")}
                  value=""
                  disabled={organizationBusy || categoryOptions.size === 0}
                  onChange={(event) => {
                    if (event.target.value) changeCategory({ addLabelIds: [event.target.value] });
                  }}
                >
                  <option value="" disabled>{tInbox("classification.addCategory")}</option>
                  {Array.from(categoryOptions.values(), (label) => <option key={label.id} value={label.id}>{label.name}</option>)}
                </select>
                {customLabels.length ? (
                  <div className="om-label-control-list">
                    {customLabels.map((label) => (
                      <span className="om-label-control" key={label.id}>
                        {label.name}
                        <button
                          type="button"
                          className="om-icon-button"
                          aria-label={tInbox("classification.removeCategory", { name: label.name })}
                          disabled={organizationBusy}
                          onClick={() => changeCategory({ removeLabelIds: [label.id] })}
                        >
                          <X size={13} />
                        </button>
                      </span>
                    ))}
                  </div>
                ) : null}
              </section>
              {organizationError ? <p role="alert">{organizationError}</p> : null}
            </div>
          </aside>
        </>
      ) : null}

      {onSnooze ? (
        <SnoozeDialog open={snoozeOpen} busy={commandBusy}
          onSnooze={(until) => handleSnooze(until)} onClose={() => setSnoozeOpen(false)} />
      ) : null}

      {confirmingPermanentDelete ? (
        <>
          <div
            className="om-sheet-overlay"
            aria-hidden="true"
            onClick={() => {
              if (!permanentDeleteBusy) {
                setConfirmingPermanentDelete(false);
                setPermanentDeleteConfirmText("");
                setPermanentDeleteError(null);
              }
            }}
          />
          <aside
            className="om-sheet om-confirm-delete-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirm-permanent-delete-title"
          >
            <div className="om-sheet-header">
              <div>
                <h2 id="confirm-permanent-delete-title">{tMailboxViews("deleteForever")}</h2>
                <p className="quiet">{tMailboxViews("deleteForeverNote")}</p>
              </div>
              <button
                type="button"
                className="om-icon-button"
                aria-label={tMailboxViews("cancel")}
                onClick={() => {
                  if (!permanentDeleteBusy) {
                    setConfirmingPermanentDelete(false);
                    setPermanentDeleteConfirmText("");
                    setPermanentDeleteError(null);
                  }
                }}
              >
                <X size={16} />
              </button>
            </div>
            <div className="om-sheet-body">
              <section className="om-detail-section">
                <p>
                  <strong>{message.subject || lc("(no subject)", "（无主题）", "（件名なし）")}</strong>{lc(" from ", "，发件人：", "、差出人: ")}
                  {message.sender}
                </p>
                <p className="quiet">{tMailboxViews("deleteForeverConfirm")}</p>
              </section>
              <section className="om-detail-section">
                <input
                  aria-label={tMailboxViews("typeDelete")}
                  className="om-input"
                  placeholder="DELETE"
                  value={permanentDeleteConfirmText}
                  onChange={(event) =>
                    setPermanentDeleteConfirmText(
                      event.target.value.toUpperCase(),
                    )
                  }
                  disabled={permanentDeleteBusy}
                />
              </section>
              {permanentDeleteError ? (
                <Banner tone="warning">{permanentDeleteError}</Banner>
              ) : null}
            </div>
            <div className="om-sheet-footer">
              <button
                type="button"
                className="om-button om-button-secondary"
                disabled={permanentDeleteBusy}
                onClick={() => {
                  setConfirmingPermanentDelete(false);
                  setPermanentDeleteConfirmText("");
                  setPermanentDeleteError(null);
                }}
              >
                {tMailboxViews("cancel")}
              </button>
              <button
                type="button"
                className="om-button om-button-danger"
                disabled={
                  permanentDeleteBusy || permanentDeleteConfirmText !== "DELETE"
                }
                onClick={() => void confirmPermanentDelete()}
              >
                {permanentDeleteBusy ? tMailboxViews("deleting") : tMailboxViews("deleteForever")}
              </button>
            </div>
          </aside>
        </>
      ) : null}
    </>
  );
}
function useEmailFollowUpDate(messageId: string, enabled: boolean) {
  const { emailTools } = useProductTransport();
  const [record, setRecord] = useState<{ messageId: string; date: string | null }>();
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  if (useInputsChanged(emailTools, messageId, attempt, enabled)) {
    setLoading(true);
    setLoadFailed(false);
  }
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    emailTools.followUpDate(messageId, controller.signal).then(result => {
      if (!controller.signal.aborted) setRecord({ messageId, date: result.date });
    }).catch(() => {
      if (!controller.signal.aborted) setLoadFailed(true);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [emailTools, messageId, attempt, enabled]);
  return {
    saved: record?.messageId === messageId ? record.date : null,
    setSaved: (date: string | null) => setRecord({ messageId, date }),
    loading,
    loadFailed,
    retry: () => setAttempt(n => n + 1),
  };
}
function ManualEmailFollowUp({ state, onSave }: {
  state: ReturnType<typeof useEmailFollowUpDate>;
  onSave: (date: string | null) => Promise<void>;
}) {
  const locale = useLocale();
  const l = (en: string, zh: string, ja: string) => localizedCopy(locale, en, zh, ja);
  const { toast } = useOptionalToast();
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const { saved, setSaved, loading, loadFailed, retry } = state;
  const saving = useRef(false);

  const trigger = useRef<HTMLButtonElement>(null);

  function closeForm() {
    setOpen(false);
    setError(false);
    trigger.current?.focus();
  }

  async function persist(value: string | null) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setError(false);
    try {
      await onSave(value);
      setSaved(value);
      closeForm();
      toast({ body: value === null ? l("Follow-up cleared", "已清除跟进日期", "フォローアップ日を解除しました") : l("Follow-up saved", "已保存跟进事项", "フォローアップを保存しました") });
    } catch {
      setError(true);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  return <>
    <button ref={trigger} type="button" className="om-button om-button-secondary om-email-follow-up-trigger"
      aria-expanded={open} disabled={loading || busy}
      onClick={() => {
        if (loadFailed) { retry(); return; }
        if (open) closeForm();
        else {
          setDate(saved ?? localDateKey(new Date()) ?? "");
          setOpen(true);
        }
      }}>
      {loadFailed ? l("Retry loading follow-up date", "重新加载跟进日期", "フォローアップ日を再読み込み")
        : saved ? l("Follow up on ", "跟进日期：", "フォローアップ日：") + saved
        : l("Set follow-up date", "设置跟进日期", "フォローアップ日を設定")}
    </button>
    {open && <form className="om-email-follow-up-form" onSubmit={async event => {
        event.preventDefault();
        if (date) await persist(date);
      }}>
        <label>{l("Follow-up date", "跟进日期", "フォローアップ日")}
          <input className="om-input" type="date" required autoFocus value={date} disabled={busy}
            onChange={event => setDate(event.target.value)} />
        </label>
        <button className="om-button om-button-primary" disabled={busy} type="submit">
          {l("Save follow-up", "保存跟进", "フォローアップを保存")}
        </button>
        {saved && <button type="button" className="om-button om-button-quiet" disabled={busy} onClick={() => void persist(null)}>
          {l("Clear date", "清除日期", "日付を解除")}
        </button>}
        <button className="om-button om-button-quiet" disabled={busy} type="button"
          onClick={closeForm}>
          {l("Cancel", "取消", "キャンセル")}
        </button>
        {error && <p role="alert">{l("Could not save the follow-up. Try again.", "无法保存跟进，请重试。", "フォローアップを保存できませんでした。もう一度お試しください。")}</p>}
    </form>}
  </>;
}

type ComposeMode = "reply" | "reply_all" | "forward";
function ComposeModeButton({ mode, current, busy, onSelect }: {
  mode: { key: ComposeMode; label: string }; current: ComposeMode; busy: boolean; onSelect: (mode: ComposeMode) => void;
}) {
  return <button type="button" role="radio" aria-checked={current === mode.key}
    className={current === mode.key ? "is-active" : ""} disabled={busy}
    onClick={() => onSelect(mode.key)}>{mode.label}</button>;
}
