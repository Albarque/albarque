import type { EmailTriageDisposition, EmailTriageFlag, EmailTriagePriority, EmailTriageQueue, MailStatus } from "./triage-decision";
export type EmailProvider = "gmail" | "outlook" | "qq" | "163" | "126" | "yahoo" | "yahoo_japan" | "imap";
export type EmailConnectorSetupStatus =
  | "not_configured"
  | "configured"
  | "verification_failed"
  | "complaint_received";
export type EmailDraftState =
  | "draft"
  | "rejected"
  | "sending"
  | "sent"
  | "failed"
  | "delivered"
  | "bounced"
  | "complained"
  | "delivery_unknown";
export type EmailDraftingTone = "professional" | "warm" | "formal" | "casual";
export type EmailDraftingFontFamily =
  "system" | "arial" | "georgia" | "times_new_roman" | "verdana";
export type EmailDraftingLanguageOverride = {
  closingPhrase?: string;
  signatureName?: string;
  signatureText?: string;
  greetingTemplate?: string;
  greeting?: string;
};
export type EmailDraftingPreferences = {
  closingPhrase: string;
  signatureName: string;
  signatureText?: string;
  tone: EmailDraftingTone;
  fontFamily: EmailDraftingFontFamily;
  fontSizePx: number;
  languageOverrides?: Record<string, EmailDraftingLanguageOverride>;
  senderOverrides?: Record<string, Record<string, EmailDraftingLanguageOverride>>;
};
export type EmailDraftSignature = Pick<
  EmailDraftingPreferences,
  "closingPhrase" | "signatureName" | "signatureText"
> & { disabled?: boolean };
export type EmailRecipientSuggestion = {
  email: string;
  displayName?: string;
  lastUsedAt?: string;
};
export type EmailTriageLabel =
  | "needs_reply"
  | "opportunity"
  | "scheduling"
  | "admin"
  | "waiting_on_them"
  | "risk"
  | "fyi"
  | "spam"
  | "trash"
  | "setup";
export type EmailTriageSource =
  "agent" | "fallback" | "user" | "system" | "gmail_label";
export type InboxRecommendedAction =
  "reply" | "create_work" | "review" | "none";
export type InboxSort = "newest" | "priority";
export type InboxReplyState =
  "none" | "draft_ready" | "sending" | "sent" | "failed" | "delivery_problem";
/** @deprecated Compatibility state emitted by pre-Proposals Inbox APIs. */
export type InboxWorkState = InboxProposalState | "pending_review" | "approved";
export type EmailTriageUserLockedField =
  "queue" | "priority" | "disposition" | "flags" | "due_at" | "labels";
export type EmailTriageRuleMatchType =
  | "exact_sender"
  | "authenticated_sender"
  | "list_id"
  | "authenticated_domain"
  | "subject_contains"
  | "text_contains"
  | "semantic_matches"
  // Rule sets only: the older single-condition rules keep the types above.
  | "sender_domain"
  | "recipient"
  | "account"
  | "sender_name_contains"
  | "has_attachment"
  | "notification_pattern";
export type EmailTriageRuleAction =
  | "always_spam"
  | "never_spam"
  | "always_fyi"
  | "auto_archive"
  | "priority_sender"
  | "mark_suggestions"
  | "mark_important"
  | "mark_waiting"
  | "always_trash"
  | "assign_category";
export type EmailTriageRuleTarget =
  | { kind: "workflow"; view: MailStatus }
  | { kind: "category"; labelId: string; workflowView?: MailStatus }
  | { kind: "priority"; priority: EmailTriagePriority }
  | { kind: "protection"; protection: "never_spam" }
  /** "Never put in": matching mail stays out of this Mail status; triage picks among the rest. */
  | { kind: "exclude_workflow"; view: ExcludableMailStatus }
  /** "Never add to": matching mail is kept out of this category. */
  | { kind: "exclude_category"; labelId: string };
/** The Mail statuses a rule can keep mail out of. Spam and Trash have their own protections. */
export type ExcludableMailStatus = Extract<MailStatus, "suggestions" | "important" | "waiting" | "fyi" | "done">;
export type EmailTriageRuleCondition = {
  matchType: EmailTriageRuleMatchType;
  matchValue: string;
  /** "Except when": the group matches only when this condition does not. */
  negated?: boolean;
};
/** Conditions inside a group are ANDed; groups inside a rule set are ORed. */
export type EmailTriageRuleConditionGroup = {
  conditions: EmailTriageRuleCondition[];
};
export type EmailTriageRuleSet = {
  id: string;
  target: EmailTriageRuleTarget;
  groups: EmailTriageRuleConditionGroup[];
  /** Optional customized category that must match before this rule set can apply. */
  scopeLabelId?: string;
  /** Legacy leaf rule represented by this canonical rule set, when applicable. */
  legacyRuleId?: string;
  source: EmailTriageRuleSource;
  enabled: boolean;
  originalIntent?: string;
  matchCount: number;
  lastMatchedAt?: string;
  createdAt?: string;
  updatedAt?: string;
};
export type EmailTriageRuleProposal = {
  originalIntent: string;
  target: EmailTriageRuleTarget;
  groups: EmailTriageRuleConditionGroup[];
  summary: string;
  confidence?: number;
  warnings: string[];
  clarification?: string;
};
export type EmailTriageRuleSource =
  "user_explicit" | "user_suggested" | "system";
export type EmailTriageFeedbackStatus =
  "pending" | "ready" | "failed" | "approved" | "dismissed";
export type EmailTriageFeedbackSnapshot = {
  queue: EmailTriageQueue;
  priority: EmailTriagePriority;
  disposition: EmailTriageDisposition;
  flags: EmailTriageFlag[];
  dueAt?: string;
};
export type EmailTriageFeedback = {
  id: string;
  messageId: string;
  reason: string;
  before: EmailTriageFeedbackSnapshot;
  after: EmailTriageFeedbackSnapshot;
  status: EmailTriageFeedbackStatus;
  proposal?: EmailTriageRuleProposal;
  error?: string;
  createdAt?: string;
  updatedAt?: string;
};
export type EmailTriageRuleSummary = {
  id: string;
  matchType: EmailTriageRuleMatchType;
  matchValue: string;
  action: EmailTriageRuleAction;
  target: EmailTriageRuleTarget;
  targetLabelId?: string;
  targetLabelName?: string;
  /** Optional customized category that must match before this rule can apply. */
  scopeLabelId?: string;
  scopeLabelName?: string;
  source: EmailTriageRuleSource;
  enabled: boolean;
  createdFromMessageId?: string;
  expiresAt?: string;
  matchCount: number;
  lastMatchedAt?: string;
  createdAt?: string;
  updatedAt?: string;
  conflictRuleIds?: string[];
  isEffective?: boolean;
};
export type EmailTriageContext = {
  scope: "compact" | "full" | "message";
  workflowDestinations: Array<{
    view: MailStatus;
    name: string;
    ruleCount: number;
  }>;
  categories: EmailLabelSummary[];
  rules: EmailTriageRuleSummary[];
  ruleSets?: EmailTriageRuleSet[];
  conflicts: Array<{
    ruleId: string;
    competingRuleIds: string[];
    effectiveRuleId: string;
  }>;
  messageDebug?: {
    messageId: string;
    subject: string;
    sender: string;
    classifierSource?: EmailTriageClassifierSource;
    matchedRuleId?: string;
    decisionEvidence?: Record<string, unknown>;
  };
};
export type EmailLabelKind = "system_topic" | "custom";
export type EmailLabelApplicationMode = "auto" | "suggest" | "manual";
export type EmailLabelStatus = "proposed" | "active" | "archived";
export type EmailLabelCreator = "user" | "agent" | "system";
export type EmailLabelProposal = {
  name: string;
  description: string;
  routingInstructions: string;
  counterexamples: string;
  applicationMode: EmailLabelApplicationMode;
  defaultPriority?: EmailTriagePriority;
  isPinned?: boolean;
};
export type EmailLabelProposalResult = EmailLabelProposal & {
  confidence?: number;
  reason: string;
};
export type EmailLabelRefinementProposalResult = {
  id?: string;
  labelId?: string;
  clientRequestId?: string;
  instruction?: string;
  plainLanguageChanges: string[];
  definitionPatch: {
    definition?: string;
    counterexamples?: string;
  };
  ruleChanges: EmailLabelRefinementRuleChange[];
  sourceMessageChange: EmailLabelRefinementSourceMessageChange;
  warnings: string[];
  clarification?: string;
  preview?: {
    scanned: number;
    boundedTo: { days: 30; messages: 100; sample: 20 };
    changes: EmailLabelRefinementPreviewChange[];
  };
  baseLabelUpdatedAt?: string;
  status?: EmailLabelRefinementProposalStatus;
  createdAt?: string;
  updatedAt?: string;
};
export type EmailLabelIntentConditionType =
  | "exact_recipient"
  | "recipient_domain"
  | "exact_sender"
  | "authenticated_sender"
  | "authenticated_domain_family"
  | "visible_domain_family"
  | "list_id"
  | "subject_contains"
  | "body_contains"
  | "text_contains";
export type EmailLabelIntentCondition = {
  type: EmailLabelIntentConditionType;
  value: string;
};
export type EmailLabelIntentConditionGroup = {
  conditions: EmailLabelIntentCondition[];
};
export type EmailLabelIntentModelProposal = {
  hardGroups: EmailLabelIntentConditionGroup[];
  vetoes: EmailLabelIntentCondition[];
  semanticRemainder: string | null;
  explanation: string[];
  clarification?: string;
  clarificationOptions?: string[];
  clauses?: MailPolicyClause[];
};
export type EmailLabelIntentMatch = {
  matched: boolean;
  confidence?: number;
  reason: string;
};
export type EmailLabelPolicyVersionSummary = {
  id: string;
  labelId: string;
  definition: string;
  counterexamples: string;
  definitionHash: string;
  compilerVersion: 1 | 2;
  policy?: CompiledEmailLabelPolicy;
  status:
    | "compiling"
    | "previewing"
    | "ready"
    | "active"
    | "superseded"
    | "cancelled"
    | "failed";
  previewStatus: "pending" | "running" | "succeeded" | "failed";
  previewTotal: number;
  previewCompleted: number;
  previewMatched: number;
  clarification?: string;
  clarificationOptions?: string[];
  failureCode?:
    | "clarification_required"
    | "runtime_contract_failure"
    | "runtime_failure"
    | "invalid_policy"
    | "entitlement_required";
  createdAt?: string;
  confirmedAt?: string;
};
export type EmailLabelAssignmentState = "applied" | "suggested" | "dismissed";
export type EmailLabelCounts = {
  inbox: number;
  unread: number;
  unreadViews: InboxViewCounts;
  actionableUnread: number;
  done: number;
  suggested: number;
  views: InboxViewCounts;
};
export type EmailLabelWithCounts = EmailLabelSummary & {
  counts: EmailLabelCounts;
};
export type EmailLabelSummary = {
  id: string;
  slug: string;
  name: string;
  kind: EmailLabelKind;
  description: string;
  routingInstructions: string;
  counterexamples: string;
  applicationMode: EmailLabelApplicationMode;
  defaultPriority?: EmailTriagePriority;
  status: EmailLabelStatus;
  createdBy: EmailLabelCreator;
  isPinned: boolean;
  isHidden: boolean;
  showInUnfilteredInbox: boolean;
  archivedAt?: string;
  createdAt?: string;
  updatedAt?: string;
  source?: EmailLabelSource;
  confidence?: number;
  reason?: string;
  assignmentState?: EmailLabelAssignmentState;
  decidedAt?: string;
  matchingStatus?: EmailLabelMatchingStatus;
  activePolicyVersionId?: string;
  pendingPolicyVersionId?: string;
  pendingPolicy?: EmailLabelPolicyVersionSummary;
  activePolicy?: CompiledEmailLabelPolicy;
};
export type CompletedEmailRequest = {
  id: string;
  title: string;
  queue: "needs_reply" | "to_do";
  confirmationId: string;
  completedAt: string;
  reason: string;
  updatedAt?: string;
};
export type EmailTriageV2 = {
  confirmedRequest?: boolean;
  nextCheckAt?: string;
  queue: EmailTriageQueue;
  priority: EmailTriagePriority;
  disposition: EmailTriageDisposition;
  flags: EmailTriageFlag[];
  dueAt?: string;
  confidence?: number;
  reason: string;
  summary: string;
  suggestedAction: string;
  labels: EmailLabelSummary[];
  suggestedLabels: EmailLabelSummary[];
  dismissedLabels: EmailLabelSummary[];
  source: EmailTriageSource;
  fallbackSignals?: string[];
  reviewState?: "initial" | "pending" | "delayed" | "completed" | "rule" | "organization_rule" | "edited" | "paused" | "not_required";
  policyGuardReason?: string;
  /** Bulk mail (a newsletter, say) that rules settled without AI. */
  bulkByRules?: true;
  /** Another actor chose Trash and the message was archived instead; the app says so in the reader's language. */
  trashGuarded?: true;
  /** A "never put in" rule moved the message out of `from`; the app says so in the reader's language. */
  ruleExcluded?: { from: MailStatus; to: MailStatus };
  userLockedFields: EmailTriageUserLockedField[];
  version: number;
  updatedAt?: string;
};
export type EmailTriagePatch = {
  expectedConversationHeadId?: string;
  queue?: EmailTriageQueue;
  priority?: EmailTriagePriority;
  disposition?: EmailTriageDisposition;
  flags?: EmailTriageFlag[];
  dueAt?: string | null;
  confidence?: number | null;
  reason?: string;
  addLabelIds?: string[];
  removeLabelIds?: string[];
  clearLabelIds?: string[];
  suggestLabelIds?: string[];
  acceptSuggestedLabelIds?: string[];
  dismissSuggestedLabelIds?: string[];
  clearDismissedLabelIds?: string[];
  resetLockedFields?: EmailTriageUserLockedField[];
  expectedUpdatedAt?: string;
  triageLabel?: EmailTriageLabel;
  triagePriority?: EmailTriagePriority;
};
export type EmailConversationAssessment = {
  nextActor: "user" | "other" | "resolved" | "uncertain";
  confidence: number;
  reason: string;
  evidence: string[];
  nextCheckAt?: string;
};
export type EmailAttachmentSummary = {
  /** A forward includes the original message attachments. */
  forwarded?: boolean;
  id: string;
  /** Provider-stable attachment identity used to suppress replayed imports. */
  providerAttachmentId?: string;
  filename: string;
  contentType: string;
  /** MIME Content-ID for an embedded resource, without the cid: prefix. */
  contentId?: string;
  size?: number;
  disposition?: string;
  downloadUrl?: string;
  preview?: string;
  previewTruncated?: boolean;
  skippedReason?: string;
  /** iTIP method from a text/calendar part's Content-Type (REQUEST, CANCEL, REPLY). */
  calendarMethod?: string;
};
export type EmailRouteSummary = {
  agentEmail: string;
  routeKey: string;
  forwardingVerified: boolean;
  verificationToken: string;
};
export type EmailForwardingConfirmationSummary = {
  provider: EmailProvider;
  receivedAt: string;
  subject: string;
  code?: string;
  confirmationUrl?: string;
};
export type EmailConnectorSummary = {
  provider: EmailProvider;
  fromEmail: string;
  smtpHost: string;
  smtpPort: number;
  smtpUsername: string;
  authMethod?: "smtp" | "oauth";
  gmailSyncActionsBack?: boolean;
  status: EmailConnectorSetupStatus;
  lastError?: string;
  updatedAt?: string;
};
export type EmailSettingsSummary = {
  setupRequired?: boolean;
  error?: string;
  route?: EmailRouteSummary;
  connectors: EmailConnectorSummary[];
};
export type InboundEmailEvent = {
  userId: string;
  provider?: EmailProvider;
  resendEmailId: string;
  routeKey: string;
  from: string;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  text: string;
  html?: string;
  messageId: string;
  references: string[];
  inReplyTo?: string;
  receivedAt: string;
  attachments: EmailAttachmentSummary[];
  verificationMatched: boolean;
  normalizedFromEmail?: string;
  returnPath?: string;
  dkimDomain?: string;
  spfResult?: string;
  dmarcResult?: string;
  listId?: string;
  listUnsubscribe?: string;
  originalRecipientHints?: string[];
  mailingListMetadata?: import("./mailing-lists").MailingListMetadata;
  bulkIndicators?: string[];
  forwardingSource?:
    "automatic_forward" | "manual_forward" | "direct" | "unknown";
  gmailLabels?: string[];
  gmailThreadId?: string | null;
  gmailMessageId?: string;
  /** The mailbox provider already shows this message as read; a newly stored copy starts read. */
  providerRead?: boolean;
  hasOriginalPlainText?: boolean;
  hasSignedNewsletterHeaders?: true;
  direction?: "incoming" | "outgoing";
};
export type EmailThreadItem = {
  id: string;
  kind: "inbound" | "draft" | "sent";
  draftKind?: "reply" | "forward" | "new";
  state?: EmailDraftState;
  fromLabel: string;
  fromEmail: string;
  toEmails: string[];
  ccEmails?: string[];
  bccEmails?: string[];
  subject: string;
  bodyText: string;
  bodyHtml?: string;
  hasBlockedRemoteImages?: boolean;
  blockedRemoteImageCount?: number;
  sendMethod?: "resend" | "smtp";
  provider?: EmailProvider;
  occurredAt: string;
  messageHeaderId?: string;
  inReplyTo?: string;
  attachments?: EmailAttachmentSummary[];
};
export type InboxViewCounts = Record<MailStatus, number>;
export type InboxMessageListItem = RoutedEmailMessage & {
  deliveryCopies?: { id: string; accountId: string; accountEmail?: string; isUnread: boolean; workflowState: MailStatus }[];
  workflowState: MailStatus;
  recommendedAction: InboxRecommendedAction;
  urgencyReasons: string[];
  managerSentence: string;
  replyState: InboxReplyState;
  workState: InboxWorkState;
  workPacketId?: string;
  linkedRecordCount: number;
  updatedAt?: string;
  /**
   * An earlier message in this conversation that still asks something of the owner (needs reply or
   * to-do, not done, and nothing sent since). The row keeps showing the newest message; this keeps
   * the conversation in Suggestions and Today until the request is handled.
   */
  openRequest?: InboxOpenRequest;
};
export type InboxOpenRequest = {
  messageId: string;
  queue: "needs_reply" | "to_do";
  subject: string;
  sender: string;
  receivedAt: string;
  summary?: string;
  suggestedAction?: string;
};
export type InboxMessageBody = {
  bodyText: string;
  bodyHtml?: string;
  hasBlockedRemoteImages: boolean;
  blockedRemoteImageCount: number;
};
export type InboxMessageDetail = InboxMessageListItem & InboxMessageBody & {
  thread: EmailThreadItem[];
  conversation?: EmailConversationPage;
  notificationRuleProposal?: NotificationRuleProposal;
};
export type NotificationRuleProposal = {
  mailbox: string;
  sender: string;
  pattern: string;
  groups: EmailTriageRuleConditionGroup[];
  matches: Array<{ id: string; subject: string; receivedAt: string }>;
  excluded?: { id: string; subject: string };
};
export type SenderImageException = { address: string; addedAt: string | null };
export type EmailConversationMessage = EmailThreadItem & {
  /** The local send represented by this saved outgoing message. */
  outgoingDraftId?: string;
  /** Canonical address with an explicit remote-image exception, when present. */
  senderImageException?: string;
  source: "stored" | "quoted" | "draft";
  /** Existing saved per-email summary; never generated by the reader. */
  summary?: string;
  /** Routine content stays in the graph without a story callout. */
  omitGraphSummary?: true;
  /** Canonical thread key used to distinguish merged related-topic threads. */
  threadKey?: string;
  /** True when included automatically from a separate related thread on the same topic. */
  relatedTopic?: boolean;
  messageHeaderId?: string;
  inReplyTo?: string;
  references?: string[];
  /** A readable attributed reply quote, independent of stored Message-ID links. */
  hasQuotedReply?: boolean;
  quotedInId?: string;
  quotedInIds?: string[];
  quotedForward?: boolean;
  quotedMessageIds?: string[];
  accountEmail?: string;
  dateLabel?: string;
};
export type EmailConversationPage = { messages: EmailConversationMessage[]; nextOffset?: number; truncated?: boolean; allowRemoteImages?: boolean; contentLanguage?: { mode: "product" | "source" | "designated"; language: string } };
export type InboxMessageListResponse = {
  messages: InboxMessageListItem[];
  counts?: InboxViewCounts;
  unreadCounts?: InboxViewCounts;
  hasPinned?: boolean;
  hasUnpinned?: boolean;
  nextCursor?: string;
};
export type EmailWorkQueueStatus = "active" | "deferred" | "done";
export type EmailMessageCommand =
  | "archive"
  | "restore"
  | "mark_fyi"
  | "mark_important"
  | "mark_suggestions"
  | "mark_waiting"
  | "mark_spam"
  | "mark_trash"
  | "not_spam"
  | "flag"
  | "unflag"
  | "pin"
  | "unpin"
  | "snooze"
  | "unsnooze"
  | "mute"
  | "unmute"
  | "permanent_delete"
  | "add_to_work_queue"
  | "defer_work_queue"
  | "reactivate_work_queue"
  | "complete_work_queue"
  | "remove_from_work_queue";
export type EmailSummaryItemStatus =
  | "needs_reply"
  | "to_do"
  | "review"
  | "waiting"
  | "waiting_on_them"
  | "opportunity"
  | "scheduling"
  | "admin"
  | "fyi"
  | "risk"
  | "spam"
  | "trash";
export type EmailSummaryGroup = {
  topics?: EmailSummaryTopic[];
  id: EmailSummaryItemStatus;
  label: string;
  summary: string;
  priority: EmailSummaryPriority;
  /** Total items in the group before any concise-detail cap; items may be shorter. */
  totalItems?: number;
  items: EmailSummaryItem[];
};
export type EmailSummaryTopic = {
  id: string;
  title: string;
  summary: string;
  sourceMessageIds: string[];
  sources?: Array<{ messageId: string; subject: string }>;
  actions?: Array<{ kind: "draft_reply" | "review_draft"; messageId: string; label?: string }>;
};
export type EmailSummaryReport = {
  id?: string;
  title: string;
  windowLabel: string;
  generatedAt: string;
  overview: string;
  groups: EmailSummaryGroup[];
};
export type EmailSummarySourceItem = {
  threadId?: string;
  bodyText?: string;
  messageId: string;
  draftId?: string;
  fromEmail: string;
  subject: string;
  summary: string;
  actionItems: string[];
  triageQueue?: EmailTriageQueue;
  triagePriority?: EmailTriagePriority;
  triageFlags?: EmailTriageFlag[];
  state?: EmailDraftState;
  receivedAt: string;
};
/**
 * A bounded, server-selected email set for an authenticated Manager chat turn.
 * This is intentionally separate from triage context: it can contain private
 * message text, so it is never accepted from the browser or stored as memory.
 */
export type EmailChatContext = {
  evidenceCoverage?: { candidateCount:number; messageCount:number; rounds:number; bounded:true; truncated:boolean; history:"all_saved" };
  requested: boolean;
  status:
    | "ready"
    | "no_connector"
    | "permission_disabled"
    | "unknown_category"
    | "empty";
  windowLabel: string;
  scopeLabel?: string;
  syncStatus?:
    "fresh" | "stored" | "sync_in_progress" | "reauth_required" | "sync_failed";
  messageCount: number;
  messages: Array<{
    messageId: string;
    sender: string;
    subject: string;
    receivedAt: string;
    direction?: string;
    sourceVersion?: string;
    categoryNames: string[];
    triageSummary?: string;
    suggestedAction?: string;
    bodyExcerpt: string;
    bodyTruncated: boolean;
  }>;
};
export type EmailActionType = (typeof emailActionTypes)[number];
export type EmailActionJobStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";
export interface EmailActionJob {
  id: string;
  messageId: string;
  actionType: EmailActionType;
  status: EmailActionJobStatus;
  instructions: string | null;
  draftId: string | null;
  reviewBatchId: string | null;
  noteId: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}
/** The lifecycle state for an email-derived Proposal Bundle. */
type InboxProposalState =
  "none" | "screening" | "pending" | "applied" | "rejected" | "failed";
type EmailTriageClassifierSource =
  | EmailTriageSource
  | "user_rule"
  | "system_rule"
  | "organization_rule"
  | "global_pattern"
  | "policy_guard";
type EmailLabelSource =
  "agent" | "fallback" | "user" | "system" | "gmail_label";
type EmailLabelRefinementRuleChange =
  | {
      action: "disable";
      ruleId: string;
      summary: string;
    }
  | {
      action: "create";
      condition: {
        type: EmailTriageRuleMatchType;
        value: string;
      };
      summary: string;
    };
type EmailLabelRefinementSourceMessageChange = {
  messageId?: string;
  action: "add" | "remove" | "none";
  reason: string;
};
type EmailLabelRefinementProposalStatus = "pending" | "approved" | "rejected";
type EmailLabelRefinementPreviewChange = {
  messageId: string;
  before: "matched" | "not_matched";
  after: "matched" | "not_matched";
  reason: string;
};
export type CompiledEmailLabelIntentV1 = {
  version: 1;
  definitionHash: string;
  hardGroups: EmailLabelIntentConditionGroup[];
  vetoes: EmailLabelIntentCondition[];
  semanticRemainder: string | null;
  explanation: string[];
};
type MailPolicyTarget =
  | { kind: "category"; id: string }
  | { kind: "workflow"; view: MailStatus }
  | { kind: "base_triage"; id?: string };
type MailPolicyClause = {
  conditions: EmailLabelIntentCondition[];
  semanticCondition: string | null;
};
type MailPolicyExecutionClass = "fast" | "smart" | "ai_first";
type CompiledMailPolicyV2 = {
  version: 2;
  definitionHash: string;
  target: MailPolicyTarget;
  clauses: MailPolicyClause[];
  vetoes: EmailLabelIntentCondition[];
  executionClass: MailPolicyExecutionClass;
  explanation: string[];
  clarification?: string;
};
export type CompiledEmailLabelPolicy =
  CompiledEmailLabelIntentV1 | CompiledMailPolicyV2;
export type BundledMailPolicyCandidate = {
  policyId: string;
  policyVersion: number;
  target: MailPolicyTarget;
  clauseIndex: number;
  semanticCondition: string;
};
export type BundledMailPolicyDecision = {
  policyId: string;
  clauseIndex: number;
  matched: boolean;
  confidence?: number;
  reason: string;
};
type EmailLabelMatchingStatus =
  | "legacy"
  | "pending_confirmation"
  | "active"
  | "active_with_pending"
  | "compile_failed"
  | "active_with_compile_failed";
export type RoutedEmailMessage = {
  id: string;
  /** Tenant-scoped identity of an identical message delivered to another mailbox. */
  deliveryKey?: string;
  conversationHeadId?: string;
  conversationActivityAt?: string;
  accountId?: string;
  accountEmail?: string;
  /** The receiving account is an Outlook account connected read-only, so nothing can be sent from it. */
  accountSendDisabled?: boolean;
  provider?: EmailProvider;
  /** "outgoing" for mail the account owner sent, including replies sent from another mail app. */
  direction?: "incoming" | "outgoing";
  fromEmail: string;
  sender: string;
  recipients: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  normalizedFromEmail?: string;
  returnPath?: string;
  dkimDomain?: string;
  spfResult?: string;
  dmarcResult?: string;
  listId?: string;
  listUnsubscribe?: string;
  bulkIndicators?: string[];
  forwardingSource?: string;
  gmailLabels?: string[];
  gmailThreadId?: string;
  gmailMessageId?: string;
  preview: string;
  triage: EmailTriageV2;
  cardPreview: string;
  cardContentFlags: string[];
  verificationMatched: boolean;
  /** Active source-message drafts, one per reply/forward kind. */
  drafts?: PendingEmailDraft[];
  /** @deprecated Compatibility projection for older cached workspace state. */
  draft?: PendingEmailDraft;
  attachments: EmailAttachmentSummary[];
  receivedAt: string;
  openedAt?: string;
  isUnread?: boolean;
  isFlagged?: boolean;
  flaggedAt?: string;
  isPinned?: boolean;
  pinnedAt?: string;
  /** Hidden from Inbox until this time (Albarque only; never mirrored). */
  snoozedUntil?: string;
  /** When a snooze last ended at its chosen time. */
  wokenAt?: string;
  /** When the conversation was muted: later incoming mail arrives archived (Albarque only). */
  mutedAt?: string;
  workQueueStatus?: EmailWorkQueueStatus;
  workQueueAddedAt?: string;
  /** Latest job state; a succeeded fallback is not a completed runtime review. */
  triageProcessingState?: "pending" | "running" | "succeeded" | "failed" | "dead_lettered";
};
type EmailSummaryPriority = "high" | "medium" | "low";
type EmailSummaryItem = {
  id: string;
  messageId?: string;
  draftId?: string;
  fromEmail: string;
  subject: string;
  topic: string;
  summary: string;
  status: EmailSummaryItemStatus;
  receivedAt: string;
  suggestedAction?: string;
};
export const emailActionTypes = ["reply", "contacts", "work", "calendar", "research"] as const;
export type PendingEmailDraft = {
  /** "mailbox": read-only Sent row synced from mail sent in another app. Absent means an Albarque draft. */
  origin?: "mailbox";
  highPriority?: boolean;
  ownerId?: string;
  id: string;
  accountId?: string;
  provider: EmailProvider;
  draftKind?: "reply" | "forward" | "new";
  fromName?: string;
  fromEmail: string;
  senderEmail?: string;
  smtpIdentityId?: string;
  toEmail: string;
  /** All primary recipients. `toEmail` remains the first address for older clients. */
  toEmails?: string[];
  ccEmails?: string[];
  bccEmails?: string[];
  replyMode?: "reply_all" | "sender_only" | "custom";
  /** Original-message reply shortcuts, excluding self, route, and original Bcc. */
  replyRecipients?: { toEmails: string[]; ccEmails: string[] };
  subject: string;
  summary: string;
  suggestedReply: string;
  composeSignature?: EmailDraftSignature;
  replyLanguage?: string;
  actionItems: string[];
  state: EmailDraftState;
  lastError?: string;
  sendMethod?: "resend" | "smtp";
  attachments: EmailAttachmentSummary[];
  receivedAt: string;
  /** Immutable draft creation and confirmed send time; absent for legacy records. */
  createdAt?: string;
  sentAt?: string;
  updatedAt: string;
};
