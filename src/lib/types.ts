import type { LibraryState } from "./knowledge-library";
import type { TriageEvidenceSource } from "./manual-email-triage-evidence";
import type { MemoryKind } from "./memory-retention";
import type { RelativeLimit } from "./memory-limit";
import type { BundledMailPolicyCandidate, BundledMailPolicyDecision, CompiledEmailLabelIntentV1, PendingEmailDraft, RoutedEmailMessage } from "./email-types";
export type { CompiledEmailLabelIntentV1, CompiledEmailLabelPolicy, PendingEmailDraft, RoutedEmailMessage } from "./email-types";
import type { EmailProvider, EmailDraftingTone, EmailDraftingPreferences, EmailTriageRuleProposal, EmailTriageContext, EmailLabelApplicationMode, EmailLabelProposalResult, EmailLabelRefinementProposalResult, EmailLabelIntentModelProposal, EmailLabelIntentMatch, EmailLabelSummary, EmailConversationAssessment, EmailRouteSummary, InboundEmailEvent, EmailSummaryReport, EmailSummarySourceItem, EmailChatContext } from "./email-types";
export type { EmailProvider, EmailConnectorSetupStatus, EmailDraftState, EmailDraftingTone, EmailDraftingFontFamily, EmailDraftingLanguageOverride, EmailDraftingPreferences, EmailDraftSignature, EmailRecipientSuggestion, EmailTriageLabel, EmailTriageSource, InboxRecommendedAction, InboxSort, InboxReplyState, InboxWorkState, EmailTriageUserLockedField, EmailTriageRuleMatchType, EmailTriageRuleAction, EmailTriageRuleTarget, ExcludableMailStatus, EmailTriageRuleCondition, EmailTriageRuleConditionGroup, EmailTriageRuleSet, EmailTriageRuleProposal, EmailTriageRuleSource, EmailTriageRuleSummary, EmailTriageContext, EmailLabelKind, EmailLabelApplicationMode, EmailLabelStatus, EmailLabelCreator, EmailLabelProposalResult, EmailLabelRefinementProposalResult, EmailLabelIntentConditionType, EmailLabelIntentCondition, EmailLabelIntentConditionGroup, EmailLabelIntentModelProposal, EmailLabelIntentMatch, EmailLabelPolicyVersionSummary, EmailLabelAssignmentState, EmailLabelCounts, EmailLabelWithCounts, EmailLabelSummary, EmailTriageV2, EmailTriagePatch, EmailConversationAssessment, EmailAttachmentSummary, EmailRouteSummary, EmailForwardingConfirmationSummary, EmailConnectorSummary, EmailSettingsSummary, InboundEmailEvent, EmailThreadItem, InboxViewCounts, InboxMessageListItem, InboxMessageBody, InboxMessageDetail, EmailConversationMessage, EmailConversationPage, InboxMessageListResponse, EmailWorkQueueStatus, EmailMessageCommand, EmailSummaryReport, EmailSummarySourceItem, EmailChatContext, EmailActionType, EmailActionJob } from "./email-types";
import type { WorkspaceProposalBatch, ProposalSource, ProposalFieldEvidence, ProposalDependency, ProposalMatchCandidate } from "./proposal-types";
export type { WorkspaceProposalBatch, ProposalSource, ProposalFieldEvidence, ProposalDependency, ProposalMatchCandidate, ProposalConversationSummary, ProposalSummary } from "./proposal-types";
import type { ProjectOverviewState } from "@/lib/project-workspace";
import type { AppLocale, LocalePreference } from "./preferences";
import type { InboxQuery } from "./inbox-query";
import type { EmailTriageDisposition, EmailTriageFlag, EmailTriagePriority, EmailTriageQueue, MailStatus } from "./manual-triage-decision";
export type { EmailTriageDisposition, EmailTriageFlag, EmailTriagePriority, EmailTriageQueue, MailStatus };
export type TrustState =
  "working" | "candidate" | "approved" | "rejected" | "archived";
export type MemoryAutoMode = "safe" | "suggest_only" | "off";
export type CanonicalMemorySection =
  | "manager_identity"
  | "communication_style"
  | "operating_rules"
  | "user_profile"
  | "preferences"
  | "tools"
  | "durable_memory"
  | "routines";
export type CanonicalMemoryStatus =
  "active" | "suggested" | "archived" | "deleted";
export type CanonicalMemoryConfidence = "high" | "medium" | "low";
export type CanonicalMemorySensitivity = "normal" | "sensitive";
export type CanonicalMemoryEntry = {
  targetEntryId?: string;
  reconciliation?: {
    kind?: "merge" | "update" | "conflict";
    reason: string;
    targets: Array<{ id: string; revision: number; title: string; bodyMd: string }>;
    sources: Array<{ sourceId?: string; sourceHash?: string; verified?: boolean; entryId?: string; sourceLabel: string; sourceType: string; evidenceQuote?: string; observedAt?: string; proposalBatchId?: string }>;
    supersededIds: string[];
    noteLearning?: { noteId: string; quote: string; expiresOn?: string | null };
    retention?: import("./memory-retention").MemoryRetention;
    recurringContext?: { identity: string; generatedRevision: number; withdrawn?: boolean };
  };
  id: string;
  section: CanonicalMemorySection;
  /** A user-facing, model-generated topic such as "Musical interests". */
  topicTitle?: string;
  topicKey?: string;
  revision?: number;
  bodyMd: string;
  normalizedKey: string;
  status: CanonicalMemoryStatus;
  confidence: CanonicalMemoryConfidence;
  sensitivity: CanonicalMemorySensitivity;
  sourceType: SourceType | "system";
  sourceLabel: string;
  reason: string;
  createdBy: "user" | "agent" | "system";
  firstObservedAt: string;
  lastObservedAt: string;
  lastReviewedAt?: string;
  createdAt: string;
  updatedAt: string;
};
export type CanonicalMemoryEvent = {
  id: string;
  entryId?: string;
  eventType: string;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  reason: string;
  source: string;
  createdAt: string;
};
export type NoteType =
  | "identity"
  | "soul"
  | "user"
  | "index"
  | "skill"
  | "inbox"
  | "sponsor"
  | "brand"
  | "campaign"
  | "person"
  | "rate"
  | "rule"
  | "task"
  | "memory"
  | "research"
  | "archive";
export type SourceType = "gmail" | "outlook" | "email" | "chat" | "manual";
export type ConnectorKind = "gmail" | "outlook" | "instagram" | "tiktok";
export type ConnectorStatus =
  | "not_connected"
  | "mock_connected"
  | "connected"
  | "coming_soon"
  | "needs_review";
export type AgentEmailTriageResult = {
  /** A disposable citation for Today discovery. Independent of inbox placement. */
  todayCandidateQuote?: string;
  workInvitation?: { contextIndex: number; contextQuote: string; date: string; quote: string };
  assessment?: import("./manual-email-triage-evidence").TriageAssessment;
  conversation?: EmailConversationAssessment;
  queue: EmailTriageQueue;
  priority: EmailTriagePriority;
  disposition: EmailTriageDisposition;
  relevance?:
    | "actionable_work"
    | "useful_work_context"
    | "generic_bulk"
    | "unrelated"
    | "abusive";
  action?: "reply" | "do" | "decide" | "wait" | "none";
  topicSlugs: string[];
  customLabelSlugs: string[];
  flags: EmailTriageFlag[];
  dueAt?: string;
  confidence?: number;
  reason: string;
  summary: string;
  suggestedAction: string;
  evidence?: string[];
};
type AgentEmailWorkspaceProposalKind =
  | "relationship"
  | "affiliation"
  | "opportunity"
  | "task"
  | "calendar_item"
  | "project"
  | "note"
  | "none";
type AgentEmailWorkspaceExistingMatch = {
  objectType:
    | "relationship"
    | "opportunity"
    | "project"
    | "task"
    | "calendar_item"
    | "note";
  objectId: string;
  matchReason: string;
};
export type AgentEmailWorkspaceProposalSpec = {
  /** An owned, supplied record to update instead of creating a duplicate. */
  existingObjectId?: string;
  suggestionAssessment?: import("./manual-work-suggestion-policy").SuggestionAssessment;
  suggestionContextFingerprint?: string;
  id?: string;
  kind: AgentEmailWorkspaceProposalKind;
  title?: string;
  summary?: string;
  reason: string;
  evidence: string[];
  confidence?: number;
  dedupeKey?: string;
  dependsOnProposalIds?: string[];
  /** A Task's related Project proposal. Resolved only after that Project is created. */
  projectProposalId?: string;
  selected?: boolean;
  relationship?: Partial<WorkspaceContactDraft>;
  opportunity?: Partial<WorkspaceOpportunityDraft>;
  task?: Partial<WorkspaceTaskDraft>;
  calendarItem?: Partial<WorkspaceCalendarItemDraft> & { endsAtQuote?: string };
  project?: Partial<WorkspacePlanDraft>;
  affiliation?: Partial<WorkspaceRelationshipAffiliationDraft>;
  note?: {
    noteId?: string;
    title?: string;
    folderPath?: string;
    noteType?: NoteType;
    bodyMd?: string;
  };
};
export type AgentEmailWorkspaceProposalResult = {
  replySuggested?: boolean;
  packetTitle: string;
  summary: string;
  reason: string;
  confidence?: number;
  existingMatches: AgentEmailWorkspaceExistingMatch[];
  proposals: AgentEmailWorkspaceProposalSpec[];
};
export type BulkEmailMessageAction =
  | "mark_read"
  | "mark_unread"
  | "move_suggestions"
  | "move_important"
  | "move_waiting"
  | "move_fyi"
  | "move_done"
  | "mark_spam"
  | "delete"
  | "flag"
  | "unflag"
  | "pin"
  | "unpin"
  | "snooze"
  | "unsnooze"
  | "mute"
  | "unmute"
  | "add_to_work_queue"
  | "add_category"
  | "remove_category";
export type BulkEmailMessageQuerySelection = {
  mode: "query";
  /** The list's own query, so the selection covers exactly the messages the list shows. */
  query: InboxQuery;
  excludedMessageIds: string[];
};
export type BulkEmailMessageResult = {
  updatedCount: number;
  updated: string[];
  skipped: string[];
  errors: Array<{ messageId: string; error: string }>;
};
export type AgentPermission =
  | "email_polling"
  | "email_summary"
  | "draft_replies"
  | "note_creation"
  | "sns_metric_tracking"
  | "comment_monitoring";
export type SessionItemStatus =
  | "waiting_to_reply"
  | "draft_ready"
  | "dismissed"
  | "monitoring"
  | "needs_review";
type AgentSessionKind =
  | "continuous_chat"
  | "daily_briefing"
  | "live_email_summary"
  | "memory_review"
  | "content_analytics";
export type SourceRef = {
  id: string;
  sourceType: SourceType;
  label: string;
  excerpt: string;
  capturedAt: string;
};
export type Note = {
  library?: LibraryState;
  assistedLines?: number[];
  createdBy?: "user" | "agent" | "system";
  createdAt?: string;
  id: string;
  folderPath: string;
  title: string;
  noteType: NoteType;
  bodyMd: string;
  frontmatter: Record<string, string | number | boolean | string[]>;
  trustState: TrustState;
  tags: string[];
  sourceRefs: SourceRef[];
  updatedAt: string;
};
export type NoteFolder = {
  id: string;
  path: string;
  createdBy: "user" | "agent";
  role?: string;
  routingGuidance?: string;
  approvedAt?: string;
};
export type Connector = {
  id: string;
  kind: ConnectorKind;
  label: string;
  description: string;
  status: ConnectorStatus;
  email?: string;
  emailAuthMethod?: "smtp" | "oauth";
  enabledPermissions: AgentPermission[];
  availablePermissions: AgentPermission[];
};
export type AgentSessionItem = {
  id: string;
  title: string;
  detail: string;
  status: SessionItemStatus;
  sourceRefIds: string[];
};
export type AgentSession = {
  id: string;
  kind: AgentSessionKind;
  title: string;
  description: string;
  status: SessionItemStatus;
  updatedAt: string;
  items: AgentSessionItem[];
  lastRotatedAt?: string;
  messageCount?: number;
  doctorWarnings?: string[];
};
export type MemoryCandidate = {
  id: string;
  title: string;
  body: string;
  suggestedFolder: string;
  sourceRefs: SourceRef[];
  state: "pending" | "approved" | "rejected";
};
export type MemoryFact = {
  id: string;
  text: string;
  noteId: string;
  sourceRefIds: string[];
  approvedAt: string;
};
export type ChatMessage = {
  recurringPublication?: import("./recurring-run-link").RecurringPublication;
  recurringTaskMatches?: import("./recurring-tasks").RecurringTaskMatch[];
  todayReview?: {kind:"proposal"|"email";id:string;sourceIds:string[]};
  duplicateReviewId?: string;
  reviewProposalIds?: string[];
  updateThread?: import("./update-threads").UpdateThreadSummary;
  updateReadAt?: string;
  updateSnapshotRootId?: string;
  personProposal?: {id:string;label:string};
  calendarReceipt?: {timeUnspecified?:boolean;items:WorkspaceCalendarItem[];sync:Array<{calendarItemId:string;status:string}>};
  /** Persisted admission provenance; clientTurnId is the local render identity. */
  chatRunId?: string;
  contextualChat?: import("./contextual-chat").ContextualChat;
  clientTurnId?: string;
  chatAttachmentNames?: string[];
  calendarGap?: { sourceId: string; sourceVersion: string; sourceTitle?: string; relatedLinks?: import("./updates-related-links").UpdateRelatedLink[]; event: import("./server/calendar-gap-evidence").CalendarGapSuggestion };
  updateFinding?: {
    id: string; summary: string; significance: string; nextStep: string; urgent: boolean; dismissed?: boolean;
    importance?: import("./manual-updates-importance").UpdateImportance;
    calendarComparison?: import("./manual-calendar-consistency").CalendarComparison; scheduleRisks?: import("./updates-schedule").ScheduleRisk[];
    calendarReview?: { key: string; hasDeletionProposals?: boolean; deletionProposals?: import("./schedule-deletion-proposals").ScheduleDeletionProposal[]; occurrences?: import("./updates-calendar-reconciliation").ReviewOccurrence[] };
    relatedLinks?: import("./updates-related-links").UpdateRelatedLink[];
    sources: Array<import("./manual-updates-policy").UpdateEvidenceSource & {quotes?:string[]}>;
  };
  createdAt?: string;
  proactive?: { eventId: string; sourceMessageId: string; sender: string; receivedAt: string; details?: string;
    highlight?: { urgent?: boolean; importance?: import("./manual-updates-importance").UpdateImportance; relatedLinks?: import("./updates-related-links").UpdateRelatedLink[]; topic?: "security"; confirmedFacts?:Array<{text:string;evidence:Array<{messageId:string;quote:string}>}>; unresolvedFacts?:string[]; evidenceCoverage?:EmailChatContext["evidenceCoverage"];sourceVersions?:Array<{messageId:string;version:string;accountRevision?:number}>; sourceReferences?: Array<{ messageId: string; label: string }>; attachmentCoverage?: Array<{filename: string;status: string;truncated?: boolean}>; postSendReview?: boolean; attachmentEvidence?: Array<{ messageId: string; attachmentId: string; filename: string; sha256: string; location: string; quote: string }>; kind: "attention" | "development" | "opportunity"; summary: string; significance: string; nextStep: string; replyAppropriate: boolean; relevanceEvidence?: Array<{ contextId: string; quote: string }>; evidence: Array<{ messageId: string; quote: string }> } };
  replyTo?: { messageId: string; preview: string; sourceMessageId?: string };
  emailDraftId?: string;
  recurringRun?: { taskId: string; runId: string };
  pendingEmailSend?: {
    draftId: string;
    expectedUpdatedAt?: string;
    subject?: string;
    fromEmail?: string;
    toEmails: string[];
    ccEmails?: string[];
    bccEmails?: string[];
    externalDomains: string[];
  };
  id: string;
  role: "user" | "assistant";
  body: string;
  citations?: SourceRef[];
  inlineAction?: {
    kind?: "connect_email";
    label: string;
    provider?: EmailProvider;
  };
  inlineProposal?: {
    labelId: string;
    name: string;
    description: string;
    routingInstructions: string;
    counterexamples: string;
    applicationMode: EmailLabelApplicationMode;
    defaultPriority?: EmailTriagePriority;
    isPinned: boolean;
    confidence?: number;
    reason: string;
  };
  memoryEntryIds?: string[];
  /** Links a routine-generated briefing message to its durable run and report records. */
  briefing?: {
    routineRunId: string;
    reportId: string;
    /** Read-only hydration from the owner-scoped saved report. Never persisted in message metadata. */
    report?: EmailSummaryReport;
  };
};
export type AgentSetupAction = {
  kind: "connect_email";
  label?: string;
  provider?: EmailProvider;
};
export type RelationshipActivity = {
  id: string;
  summary: string;
  occurredAt: string;
};
export type RelationshipProjectSummary = {
  id: string;
  title: string;
  status: WorkspaceProject["status"];
  updatedAt: string;
  sharedEmailCount: number;
};
export type RelationshipTag = {
  id: string;
  label: string;
  contactIds: string[];
  createdAt: string;
  updatedAt: string;
};
export type RelationshipTagSuggestion = {
  id: string;
  proposalId: string;
  contactId: string;
  tagId: string;
  tagLabel: string;
  reason: string;
  evidence: string[];
  updatedAt: string;
};
export type WorkspaceContact = {
  id: string;
  label: string;
  localizedLabels?: Record<string, string>;
  kind:
    | "client"
    | "sponsor"
    | "partner"
    | "student"
    | "subscriber"
    | "collaborator"
    | "customer"
    | "other";
  email?: string;
  organization?: string;
  relationshipToUser?: string | null;
  phone?: string | null;
  location?: string | null;
  organizationContactId?: string;
  parentOrganizationId?: string | null;
  status: "active" | "lead" | "paused" | "archived";
  notes: string;
  entityType?: "person" | "organization";
  primaryEmailNormalized?: string;
  identities?: WorkspaceContactIdentity[];
  affiliations?: WorkspaceRelationshipAffiliation[];
  importance?: "vip" | "high" | "normal" | "low";
  relationshipSummary?: string;
  lastInteractionAt?: string;
  nextFollowUpAt?: string;
  color?: string;
  avatarMode?: "auto" | "manual" | "initials";
  avatarUpdatedAt?: string;
  hasManualAvatar?: boolean;
  hasAutomaticAvatar?: boolean;
  avatarAutomaticCheckedAt?: string;
  sourceRefs?: WorkspaceObjectSourceRef[];
  updatedAt: string;
};
/** A person's role at an organization. Multiple current and historical rows are allowed. */
export type WorkspaceRelationshipAffiliation = {
  id: string;
  personId: string;
  organizationId: string;
  title?: string;
  department?: string;
  startsAt?: string;
  endsAt?: string;
  status: "current" | "former";
  isPrimary: boolean;
  createdAt?: string;
  updatedAt: string;
};
type WorkspaceContactIdentity = {
  id?: string;
  contactId?: string;
  type: "email" | "domain" | "dkim_domain" | "list_id";
  value: string;
  source?: "user_explicit" | "email_extraction" | "system";
  verified?: boolean;
  createdFromMessageId?: string;
  lastSeenAt?: string;
};
export type WorkspaceOpportunity = {
  id: string;
  title: string;
  kind:
    | "booking"
    | "sponsor_deal"
    | "course_lead"
    | "product_sale"
    | "subscriber_campaign"
    | "partnership"
    | "other";
  contactId?: string;
  status: "open" | "won" | "lost" | "paused" | "archived";
  stage?:
    | "new"
    | "qualifying"
    | "negotiating"
    | "decision"
    | "won"
    | "lost"
    | "archived";
  valueLabel?: string;
  valueAmount?: number;
  valueCurrency?: string;
  deadlineAt?: string;
  nextAction?: string;
  nextActionDueAt?: string;
  decisionAt?: string;
  convertedProjectId?: string;
  riskSummary?: string;
  lastActivityAt?: string;
  isPaused?: boolean;
  sourceRefs?: WorkspaceObjectSourceRef[];
  notes: string;
  updatedAt: string;
};
export type WorkspaceTask = {
  id: string;
  title: string;
  status: "open" | "in_progress" | "waiting" | "done" | "dismissed";
  priority?: "high" | "medium" | "low";
  owner?: "user" | "manager";
  sourceType?: "contact" | "opportunity" | "calendar_item" | "plan" | "note" | "update";
  sourceId?: string;
  projectId?: string;
  opportunityId?: string;
  contactId?: string;
  sourceEmailMessageId?: string;
  sourceProposalBatchId?: string;
  dueAt?: string;
  deadlineAt?: string;
  /** A date-only deadline (YYYY-MM-DD), preserved without timezone conversion. */
  deadlineDate?: string;
  scheduledStartAt?: string;
  scheduledEndAt?: string;
  categoryKey?: string;
  calendarItemId?: string;
  googleTaskId?: string;
  blockedReason?: string;
  completedAt?: string;
  dismissedAt?: string;
  sourceRefs?: WorkspaceObjectSourceRef[];
  updatedAt: string;
};
export type WorkspaceCalendarItem = {
  id: string;
  title: string;
  kind: "call" | "deadline" | "launch" | "deliverable" | "reminder" | "other";
  startsAt: string;
  endsAt?: string;
  allDay?: boolean;
  location?: string;
  externalEventId?: string;
  /** iCalendar UID of the email invite this item answers (step 7d); set only by an RSVP. */
  icalUid?: string;
  notes?: string;
  colorId?: string;
  reminderMinutes?: number;
  sourceType?: "contact" | "opportunity" | "task" | "plan" | "note";
  sourceId?: string;
  sourceRefs?: WorkspaceObjectSourceRef[];
  updatedAt: string;
};
export type WorkspaceObjectSourceRef = {
  confirmationOnly?: boolean;
  id: string;
  objectType:
    | "relationship"
    | "opportunity"
    | "project"
    | "task"
    | "calendar_item"
    | "note";
  objectId: string;
  sourceRefId?: string;
  emailMessageId?: string;
  proposalBatchId?: string;
  relation: "origin" | "evidence" | "update" | "activity";
  createdAt: string;
};
export type WorkspaceLinkedObjectSummary = {
  id: string;
  objectType: WorkspaceObjectSourceRef["objectType"];
  title: string;
  subtitle?: string;
  status?: string;
  date?: string;
};
export type WorkspaceSourceEmailSummary = {
  id: string;
  sender: string;
  subject: string;
  summary?: string;
  preview?: string;
  receivedAt: string;
  interactionKey?: string;
  aiSummary?: string;
};
export type WorkspaceObjectTimelineEvent = {
  id: string;
  kind:
    | "source"
    | "review"
    | "email"
    | "task"
    | "calendar"
    | "opportunity"
    | "project"
    | "relationship"
    | "update";
  title: string;
  detail?: string;
  occurredAt?: string;
  source?: string;
};
export type WorkspaceObjectDetailContext = {
  objectType: WorkspaceObjectSourceRef["objectType"];
  objectId: string;
  sourceRefs: WorkspaceObjectSourceRef[];
  sourceEmails: WorkspaceSourceEmailSummary[];
  linked: {
    relationships: WorkspaceLinkedObjectSummary[];
    opportunities: WorkspaceLinkedObjectSummary[];
    projects: WorkspaceLinkedObjectSummary[];
    tasks: WorkspaceLinkedObjectSummary[];
    calendarItems: WorkspaceLinkedObjectSummary[];
  };
  timeline: WorkspaceObjectTimelineEvent[];
};
export type WorkspaceProjectMilestone = {
  archivedAt?: string;
  deletedAt?: string;
  details?: string;
  id: string;
  projectId: string;
  title: string;
  status: "open" | "in_progress" | "done" | "dismissed";
  dueAt?: string;
  completedAt?: string;
  sortOrder: number;
  updatedAt: string;
};
export type WorkspaceProject = {
  overview?: ProjectOverviewState;
  context?: import("./project-workspace").ProjectContext | null;
  id: string;
  title: string;
  kind:
    | "client_pipeline"
    | "launch_plan"
    | "growth_plan"
    | "course_plan"
    | "partnership_plan"
    | "weekly_priorities"
    | "other";
  status: "planned" | "active" | "paused" | "complete" | "archived";
  goalIds: CreatorGoal[];
  summary: string;
  outcome?: string;
  startsAt?: string;
  targetAt?: string;
  progressPercent?: number;
  riskSummary?: string;
  blockerSummary?: string;
  opportunityId?: string;
  nextActionTaskId?: string;
  projectVersion?: number;
  milestones?: WorkspaceProjectMilestone[];
  sourceRefs?: WorkspaceObjectSourceRef[];
  updatedAt: string;
};
/** @deprecated Use WorkspaceProject in new code. */
export type WorkspacePlan = WorkspaceProject;
export type BootstrapStep = "creator" | "goals" | "personalization";
export type CreatorGoal =
  | "book_clients"
  | "grow_audience"
  | "sell_products"
  | "sell_courses"
  | "grow_subscribers"
  | "manage_partnerships"
  | "improve_inbox"
  | "organize_memory"
  | "custom";
export type RevenueModel =
  | "client_services"
  | "digital_products"
  | "courses"
  | "subscriptions"
  | "commissions"
  | "partnerships"
  | "ads"
  | "events"
  | "other";
export type CreatorProfile = {
  creatorType: string;
  channels: string[];
  contentOrOffer: string;
  audience: string;
  goals: CreatorGoal[];
  customGoal?: string;
  revenueModels: RevenueModel[];
  importantRelationships: string;
  boundariesAndPreferences: string;
};
export type AgentVoicePreset =
  | "strict_professional"
  | "warm_friend"
  | "creative_partner"
  | "sharp_manager"
  | "calm_operator";
export type OnboardingTodoKind = "connect_email";
export type OnboardingTodoItem = {
  id: string;
  kind: OnboardingTodoKind;
  label: string;
  description: string;
  done: boolean;
  completedAt?: string;
};
export type PersonalProfile = {
  preferredName: string;
  about: string;
  birthdayMonth: number | null;
  birthdayDay: number | null;
  mbti: string;
  friendlyTeasing: boolean;
};
export type BootstrapAnswers = {
  personalProfile?: PersonalProfile;
  introductionStatus?: "pending" | "completed" | "skipped";
  creatorProfile?: CreatorProfile;
  influencerType?: string;
  platforms?: string;
  contentTypes?: string;
  audience?: string;
  sponsorGoals?: string;
  brandCategories?: string;
  dealPreferences?: string;
  tone: string;
  workflowStyle: string;
  folderPreference: string;
  agentName: string;
  agentNameCustom: string;
  voicePreset: AgentVoicePreset;
  voiceInstructions: string;
};
export type WorkspaceContactDraft = Pick<
  WorkspaceContact,
  | "label"
  | "localizedLabels"
  | "kind"
  | "email"
  | "organization"
  | "relationshipToUser"
  | "phone"
  | "location"
  | "organizationContactId"
  | "parentOrganizationId"
  | "status"
  | "notes"
  | "entityType"
  | "primaryEmailNormalized"
  | "identities"
  | "importance"
  | "relationshipSummary"
  | "lastInteractionAt"
  | "nextFollowUpAt"
  | "color"
> & {
  /** Extraction hints only; confirmed organization links are stored separately. */
  organizationParentName?: string;
  organizationRole?: string;
};
type WorkspaceRelationshipAffiliationDraft = Pick<
  WorkspaceRelationshipAffiliation,
  | "personId"
  | "organizationId"
  | "title"
  | "department"
  | "startsAt"
  | "endsAt"
  | "status"
  | "isPrimary"
>;
export type WorkspaceOpportunityDraft = Pick<
  WorkspaceOpportunity,
  | "title"
  | "kind"
  | "contactId"
  | "status"
  | "stage"
  | "valueLabel"
  | "valueAmount"
  | "valueCurrency"
  | "deadlineAt"
  | "nextAction"
  | "nextActionDueAt"
  | "decisionAt"
  | "convertedProjectId"
  | "riskSummary"
  | "lastActivityAt"
  | "isPaused"
  | "notes"
>;
export type WorkspaceTaskDraft = Pick<
  WorkspaceTask,
  | "title"
  | "status"
  | "priority"
  | "owner"
  | "sourceType"
  | "sourceId"
  | "projectId"
  | "opportunityId"
  | "contactId"
  | "sourceEmailMessageId"
  | "sourceProposalBatchId"
  | "dueAt"
  | "deadlineAt"
  | "deadlineDate"
  | "scheduledStartAt"
  | "scheduledEndAt"
  | "categoryKey"
  | "blockedReason"
  | "completedAt"
  | "dismissedAt"
>;
/** Fields an update_task patch can explicitly clear by sending null. */
export type WorkspaceTaskUpdatePatch = Partial<
  Omit<WorkspaceTaskDraft, "dueAt" | "deadlineAt" | "deadlineDate" | "scheduledStartAt" | "scheduledEndAt" | "completedAt">
> & {
  dueAt?: string | null;
  deadlineAt?: string | null;
  deadlineDate?: string | null;
  scheduledStartAt?: string | null;
  scheduledEndAt?: string | null;
  completedAt?: string | null;
};
export type WorkspaceCalendarItemDraft = Pick<
  WorkspaceCalendarItem,
  | "title"
  | "kind"
  | "startsAt"
  | "endsAt"
  | "allDay"
  | "location"
  | "icalUid"
  | "notes"
  | "colorId"
  | "reminderMinutes"
  | "sourceType"
  | "sourceId"
>;
export type WorkspacePlanDraft = Pick<
  WorkspacePlan,
  | "title"
  | "kind"
  | "status"
  | "goalIds"
  | "summary"
  | "outcome"
  | "startsAt"
  | "targetAt"
  | "progressPercent"
  | "riskSummary"
  | "blockerSummary"
  | "opportunityId"
  | "nextActionTaskId"
  | "projectVersion"
>;
type WorkspaceMutationProposalMetadata = {
  identityConflicts?: import("./suggestion-identity").SuggestionValueConflict[];
  contactReconciliation?: import("./contact-reconciliation").ContactReconciliation;
  reconciliationCandidate?: import("./contact-reconciliation").ContactCandidate;
  targetSnapshot?: { table: string; id: string; digest: string };
  suggestionAssessment?: import("./manual-work-suggestion-policy").SuggestionAssessment;
  suggestionContextFingerprint?: string;
  proposalBatchId?: string;
  sequenceNo?: number;
  dedupeKey?: string;
  reason?: string;
  evidence?: string[];
  confidence?: number;
  dependsOnMutationIds?: string[];
  selected?: boolean;
  userEditedFields?: string[];
};
type WorkspaceAppliedObjectType =
  | "affiliation"
  | "relationship_tag_membership"
  | "relationship"
  | "opportunity"
  | "project"
  | "task"
  | "calendar_item"
  | "note"
  | "folder"
  | "session_item";
export type WorkspaceAppliedMutationRef = {
  mutationId: string;
  kind: ProposedWorkspaceMutation["kind"];
  operation: "insert" | "update" | "upsert";
  objectType: WorkspaceAppliedObjectType;
  objectId: string;
  table: string;
  sourceRelation?: WorkspaceObjectSourceRef["relation"];
};
type ProposedWorkspaceMutationEnvelope<T extends { id: string; kind: string }> =
  T & WorkspaceMutationProposalMetadata;
export type ProposedWorkspaceMutation =
  | ProposedWorkspaceMutationEnvelope<{
      id: string;
      kind: "create_note";
      assisted?: boolean;
      title: string;
      folderPath: string;
      noteType: NoteType;
      bodyMd: string;
    }>
  | ProposedWorkspaceMutationEnvelope<{
      id: string;
      kind: "update_note";
      assisted?: boolean;
      noteId: string;
      patch: Partial<
        Pick<Note, "title" | "folderPath" | "noteType" | "bodyMd">
      >;
    }>
  | ProposedWorkspaceMutationEnvelope<{
      id: string;
      kind: "create_folder";
      path: string;
      role: string;
      routingGuidance: string;
    }>
  | ProposedWorkspaceMutationEnvelope<{
      id: string;
      kind: "update_session";
      sessionId: string;
      title: string;
      detail: string;
      status: SessionItemStatus;
    }>
  | ProposedWorkspaceMutationEnvelope<{
      id: string;
      kind: "add_contact_tag";
      contactTag: {
        contactId: string;
        tagId: string;
        tagLabel: string;
        sourceMessageId: string;
      };
    }>
  | ProposedWorkspaceMutationEnvelope<{
      id: string;
      kind: "create_contact";
      contact: WorkspaceContactDraft;
    }>
  | ProposedWorkspaceMutationEnvelope<{
      id: string;
      kind: "update_contact";
      contactId: string;
      patch: Partial<Omit<WorkspaceContactDraft, "color" | "nextFollowUpAt">> & { color?: string | null; nextFollowUpAt?: string | null };
    }>
  | ProposedWorkspaceMutationEnvelope<{
      id: string;
      kind: "create_affiliation";
      affiliation: WorkspaceRelationshipAffiliationDraft;
    }>
  | ProposedWorkspaceMutationEnvelope<{
      id: string;
      kind: "update_affiliation";
      affiliationId: string;
      patch: Partial<WorkspaceRelationshipAffiliationDraft>;
    }>
  | ProposedWorkspaceMutationEnvelope<{
      id: string;
      kind: "create_opportunity";
      opportunity: WorkspaceOpportunityDraft;
    }>
  | ProposedWorkspaceMutationEnvelope<{
      id: string;
      kind: "update_opportunity";
      opportunityId: string;
      patch: Partial<WorkspaceOpportunityDraft>;
    }>
  | ProposedWorkspaceMutationEnvelope<{
      id: string;
      kind: "create_task";
      task: WorkspaceTaskDraft;
    }>
  | ProposedWorkspaceMutationEnvelope<{
      id: string;
      kind: "update_task";
      taskId: string;
      patch: WorkspaceTaskUpdatePatch;
    }>
  | ProposedWorkspaceMutationEnvelope<{
      id: string;
      kind: "create_calendar_item";
      calendarItem: WorkspaceCalendarItemDraft;
    }>
  | ProposedWorkspaceMutationEnvelope<{
      id: string;
      kind: "update_calendar_item";
      calendarItemId: string;
      patch: Partial<WorkspaceCalendarItemDraft>;
    }>
  | ProposedWorkspaceMutationEnvelope<{
      id: string;
      kind: "create_plan";
      plan: WorkspacePlanDraft;
    }>
  | ProposedWorkspaceMutationEnvelope<{
      id: string;
      kind: "update_plan";
      planId: string;
      patch: Partial<WorkspacePlanDraft>;
    }>;
export type AgentMode =
  | "chat"
  | "manage_memory"
  | "bootstrap_profile"
  | "propose_folder_tree"
  | "revise_folder_tree"
  | "generate_indexes"
  | "generate_agent_skill"
  | "process_email_event"
  | "triage_email_event"
  | "propose_workspace_updates_from_email"
  | "summarize_email_report"
  | "propose_email_label"
  | "propose_email_label_refinement"
  | "propose_email_triage_rule"
  | "compile_email_label_intent"
  | "evaluate_email_label_intent"
  | "evaluate_email_policies"
  | "structure_outreach_brief"
  | "qualify_outreach_candidate"
  | "draft_outreach_email"
  | "email_research"
  | "learn_from_sent_email";
export type AgentRequestPayload = {
  contextualChat?: import("./contextual-chat").ContextualChat;
  chatAttachments?: import("./calendar-intake-attachments").CalendarReviewAttachment[];
  /** Server-extracted document excerpts. Client values are discarded. */
  chatAttachmentContext?: unknown;
  todayChat?: import("./today-context").TodayScope;
  /** Canonical summary-only Today context; always replaced server-side. */
  todayContext?: import("./today-context").TodayContext;
  projectChat?: { projectId: string; proposeChanges?: true };

  emailReplyStyle?: { language: string; closingPhrase: string; signatureName: string; greetingTemplate: string; greeting?: string; fixedClosing: boolean; tone: EmailDraftingTone };
  mode: AgentMode;
  userMessage: string;
  userDisplayName?: string;
  clientTimeZone?: string;
  clientTurnId?: string;
  workspaceSnapshot: Workspace;
  activeSessionId?: string;
  /** A persistent Manager conversation. The server derives the OpenClaw session key; clients never send it. */
  conversationId?: string;
  /** Server-derived recent message bodies of this conversation, used to keep earlier-named Relationship cards in context. */
  recentConversation?: string[];
  /** Server-derived signal to return a short title for a newly created Manager chat. */
  conversationTitleRequested?: boolean;
  replyToMessageId?: string;
  /** Server-derived selected message; client values are discarded. */
  reviewOnly?: boolean;
  reviewProposalId?: string;
  selectedMessageContext?: { updateMessageId?: string; messageId: string; role: "user" | "assistant"; body: string };
  updatesAction?: "draft";
  bootstrapAnswers?: BootstrapAnswers;
  inboundEmailEvent?: InboundEmailEvent;
  emailSummarySourceItems?: EmailSummarySourceItem[];
  emailChatContext?: EmailChatContext;
  emailTriageLabels?: EmailLabelSummary[];
  emailTriageEvidence?: import("./manual-email-triage-evidence").TriageEvidencePacket;
  emailTriageFiles?: { sources: TriageEvidenceSource[]; coverage: "complete" | "partial" };
  /** Bounded, owner-scoped context supplied by the Inbox worker for event invitations. */
  emailTriageWorkContext?: string[];
  /** Server-owned, exact mailbox/header-linked exchange; source text is untrusted. */
  emailConversationContext?: { latestMessageId: string; complete: boolean; now: string; messages: Array<{ id: string; direction: "incoming" | "outgoing"; sender: string; recipients: string[]; body: string; receivedAt: string; queue: string | null; disposition?: string; nextCheckAt?: string }> };
  emailLabelIntentInput?: {
    definition: string;
    counterexamples: string;
  };
  emailLabelIntentPolicy?: CompiledEmailLabelIntentV1;
  bundledMailPolicyInput?: {
    senderOrganizations?: string[];
    candidates: BundledMailPolicyCandidate[];
  };
  emailTriageContext?: EmailTriageContext;
  requestedEmailTriageContext?: {
    categoryId?: string;
    ruleId?: string;
    messageId?: string;
  };
  outreachBriefInput?: {
    rawRequest: string;
  };
  outreachQualificationInput?: {
    brief: Record<string, unknown>;
    prospect: {
      title: string;
      url: string;
      snippet: string;
      fetchedText?: string;
    };
  };
  outreachDraftInput?: {
    brief: Record<string, unknown>;
    candidate: Record<string, unknown>;
    jurisdictionCode: string;
    senderIdentity: string;
    postalAddress: string;
    optOutText: string;
  };
  sentEmailLearningInput?: {
    subject: string;
    body: string;
    language: string;
    revisionWeight: number;
    occurredAt: string;
  };
  researchEmail?: {
    subject: string;
    from: string;
    date: string;
    excerpt: string;
    question: string;
  };
  locale?: AppLocale;
};
export type AgentMemoryWrite = {
  correctionScope?: "occurrence" | "context" | "standing";
  memoryKind?: MemoryKind;
  timeLimit?: RelativeLimit | null;
  title?: string;
  bodyMd: string;
  evidenceQuote: string;
  sourceType?: SourceType;
  sourceLabel?: string;
  capturedAt?: string;
};
export type MemoryTopicMutation = {
  kind: "create" | "update" | "delete";
  entryId?: string;
  title?: string;
  bodyMd?: string;
};
export type MemoryCaptureResult = {
  correctionTiming?: { expiresOn?: string; reviewTiming?: boolean; kind: MemoryKind };
  entryId: string;
  section: CanonicalMemorySection;
  status: Extract<CanonicalMemoryStatus, "active" | "suggested">;
  bodyMd: string;
};
export type AgentRuntimeUsage = {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  raw: Record<string, unknown>;
};
export type AgentRuntimeUsageEstimate = {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  method: "char_ratio_v1";
  confidence: "low";
};
export type AgentResponsePayload = {
  /** Server-owned advisory; chat cards derive their visible notice from current text. */
  emailDraftReview?: { needsReview: true };
  /** Server-owned execution status; completed does not mean all source facts are confirmed. */
  emailDraftCheck?: {
    status: "completed" | "unavailable";
    attempts: number;
    reviewedDrafts: number;
    elapsedMs: number;
    sourceComplete: boolean;
    reason?: "runtime_error" | "invalid_review" | "unsafe_review" | "missing_sources" | "context_too_large" | "deadline" | "incomplete_draft";
    model?: string;
    responseId?: string;
  };
  memoryReconciliation?: import("./memory-reconciliation").MemoryReconciliationPlan | null;
  reply: string;
  /** Optional short summary for the first exchange of a persistent Manager chat. */
  conversationTitle?: string;
  citations: SourceRef[];
  proposedMutations: ProposedWorkspaceMutation[];
  memoryWrites?: AgentMemoryWrite[];
  memoryTopicMutations?: MemoryTopicMutation[];
  memoryCapture?: MemoryCaptureResult[];
  runtimeMetadata?: {
    formatRecovered?: boolean;
    reused?: boolean;
    connectionId?: string;
    modelId?: string;
    model?: string;
    routeVersion?: number;
    qmd?: {
      attempted: boolean;
      status: "ok" | "empty" | "degraded" | "unavailable";
      resultCount: number;
      sources: Array<{ path?: string; score?: number }>;
      toolCalls?: string[];
      durationMs?: number;
    };
    lcm?: {
      attempted: boolean;
      status: "ok" | "empty" | "degraded" | "unavailable";
      toolCalls: string[];
      durationMs?: number;
    };
    usage?: AgentRuntimeUsage;
    usageEstimate?: AgentRuntimeUsageEstimate;
    requestId?: string;
    responseId?: string;
  };
  sentEmailLearning?: {
    writingProfile?: { language?: string; guidance?: string };
    activities?: Array<{ summary?: string; confidence?: "high" | "medium" | "low"; sensitivity?: "normal" | "sensitive"; occurredAt?: string }>;
  };
  emailDraft?: {
    summary: string;
    suggestedReply: string;
    actionItems: string[];
  };
  emailTriage?: AgentEmailTriageResult;
  emailWorkspaceProposal?: AgentEmailWorkspaceProposalResult;
  emailSummaryReport?: EmailSummaryReport;
  emailLabelProposal?: EmailLabelProposalResult;
  emailLabelRefinementProposal?: EmailLabelRefinementProposalResult;
  emailTriageRuleProposal?: EmailTriageRuleProposal;
  emailLabelIntentProposal?: EmailLabelIntentModelProposal;
  emailLabelIntentMatch?: EmailLabelIntentMatch;
  bundledMailPolicyResult?: {
    decisions: BundledMailPolicyDecision[];
  };
  outreachBrief?: {
    title?: string;
    location?: string | null;
    collaborationTypes?: string[];
    topics?: string[];
    channels?: string[];
    audienceFit?: string | null;
    deliverables?: string[];
    compensationTypes?: string[];
    minimumRate?: number | null;
    rateCurrency?: string | null;
    startsAt?: string | null;
    endsAt?: string | null;
    exclusions?: string[];
    preferences?: string[];
  };
  outreachCandidateQualification?: {
    displayName?: string;
    organizationName?: string | null;
    websiteUrl?: string | null;
    summary?: string;
    fit?: "strong" | "possible" | "weak";
    fitReason?: string;
    contactReadiness?: "outreach_ready" | "discovery" | "no_public_contact";
    publicBusinessEmail?: string | null;
    gaps?: string[];
    unknowns?: string[];
    claims?: Array<{
      claimType: string;
      value: unknown;
      verificationStatus: "verified" | "unknown" | "conflicting";
      evidenceUrls: string[];
    }>;
  };
  outreachDraft?: {
    subject: string;
    body: string;
  };
  setupAction?: AgentSetupAction;
  workspaceProposalBatches?: WorkspaceProposalBatch[];
  setupRequired?: boolean;
  error?: string;
};
type WorkspaceSettings = {
  onboardingComplete: boolean;
  bootstrapAnswers?: BootstrapAnswers;
  bootstrapStep?: BootstrapStep;
  memoryAutoMode?: MemoryAutoMode;
  emailDraftingPreferences?: EmailDraftingPreferences;
  startupDestination?: "today" | "inbox" | "manager" | "briefing" | "last_visited";
  startupRoutineId?: string;
  settingsOpen: boolean;
  onboardingTodos: OnboardingTodoItem[];
  identityNoteId?: string;
  soulNoteId?: string;
  agentsNoteId?: string;
  agentSkillNoteId?: string;
  localePreference?: LocalePreference;
  welcomedAt?: string;
};
type WorkspaceProposals = {
  pendingMutations: ProposedWorkspaceMutation[];
  proposalBatches?: WorkspaceProposalBatch[];
};
type WorkspaceMail = {
  connectors: Connector[];
  emailRoute?: EmailRouteSummary;
  emailDrafts: PendingEmailDraft[];
  emailMessages: RoutedEmailMessage[];
  recentEmailActivities?: Array<{ summary: string; occurredAt: string }>;
};
type WorkspaceKnowledge = {
  noteFolders: NoteFolder[];
  notes: Note[];
  memoryCandidates: MemoryCandidate[];
  memoryFacts: MemoryFact[];
  canonicalMemoryEntries?: CanonicalMemoryEntry[];
};
type WorkspaceRecords = {
  contacts: WorkspaceContact[];
  opportunities: WorkspaceOpportunity[];
  tasks: WorkspaceTask[];
  calendarItems: WorkspaceCalendarItem[];
  plans: WorkspacePlan[];
};
type WorkspaceConversations = {
  sessions: AgentSession[];
  chatMessages: ChatMessage[];
};
export type Workspace = WorkspaceSettings & WorkspaceProposals & WorkspaceMail
  & WorkspaceKnowledge & WorkspaceRecords & WorkspaceConversations;
export type WorkspaceView =
  | "agent"
  | "email_summaries"
  | "notebook"
  | "inbox"
  | "approvals"
  | "people"
  | "opportunities"
  | "tasks"
  | "calendar"
  | "plans"
  | "memory";
export type GenerateDraftResult =
  | { ok: true; draft?: PendingEmailDraft }
  | { ok: false; reason: "unavailable" | "error"; message: string };
export type CalendarReviewEvent = Pick<WorkspaceCalendarItem, "id" | "title" | "startsAt" | "endsAt" | "allDay" | "location">;
/** A note as it is now, shown beside a suggested edit. `changed` is true when it no longer matches what the Manager read. */
export type ReviewNoteSnapshot = { id: string; title: string; folderPath: string; noteType: string; bodyMd: string; updatedAt: string; changed: boolean };
export type ReviewPacketSummary = {
  currentCalendarItems?: CalendarReviewEvent[];
  currentNotes?: ReviewNoteSnapshot[];
  calendarTimeZone?: string;
  duplicateGroup?: import("./suggestion-identity").SuggestionDuplicateGroup;
  identityConflicts?: import("./suggestion-identity").SuggestionValueConflict[];
  reviewDependencies?: Array<{mutationId:string;destination:"relationships"|"work"|"knowledge"|"inbox";title:string}>;
  id: string;
  title: string;
  summary: string;
  reason: string;
  confidence?: number;
  primaryKind?: string;
  priority?: string;
  sourceCount?: number;
  proposalRevision?: number;
  canonicalIdentityKey?: string;
  topicKey?: string;
  userEditedFields?: string[];
  /** Stable provider-thread/reply-chain identity for email proposal bundles. */
  conversationKey?: string;
  sources?: Array<{
    id: string;
    sender: string;
    subject: string;
    summary: string;
    overview?: string;
    priority?: string;
    preview: string;
    receivedAt: string;
  }>;
  proposalSources?: ProposalSource[];
  fieldEvidence?: ProposalFieldEvidence[];
  proposalDependencies?: ProposalDependency[];
  possibleDuplicates?: ProposalMatchCandidate[];
  conflicts?: Array<{
    field: string;
    existingValue: unknown;
    incomingValue: unknown;
  }>;
  status:
    "pending" | "partially_approved" | "approved" | "rejected" | "superseded";
  updatedAt: string;
  source?: {
    type: string;
    messageId?: string;
    email?: {
      id: string;
      sender: string;
      subject: string;
      summary: string;
      overview?: string;
      priority?: string;
      preview: string;
      receivedAt: string;
    };
  };
  mutations: Array<{
    id: string;
    kind: string;
    contactReconciliation?: import("./contact-reconciliation").ContactReconciliation;
    reconciliationCandidate?: import("./contact-reconciliation").ContactCandidate;
    title?: string;
    path?: string;
    reason?: string;
    evidence?: string[];
    confidence?: number;
    selected?: boolean;
    dependsOnMutationIds?: string[];
    contact?: {
      label?: string;
      localizedLabels?: Record<string,string>;
      organization?: string;
      parentOrganizationId?: string | null;
      organizationParentName?: string;
      organizationRole?: string;
      email?: string;
      entityType?: string;
      relationshipSummary?: string;
    };
    opportunity?: {
      title?: string;
    };
    calendarItem?: {
      colorId?: string;
      title?: string;
      kind?: string;
      startsAt?: string;
      endsAt?: string;
      allDay?: boolean;
      location?: string;
    };
    affiliation?: {
      title?: string;
    };
    patch?: {
      colorId?: string;
      title?: string;
      startsAt?: string;
      endsAt?: string;
      allDay?: boolean;
      location?: string | null;
      label?: string;
      localizedLabels?: Record<string,string>;
      email?: string;
      organization?: string;
      parentOrganizationId?: string | null;
      organizationParentName?: string;
      organizationRole?: string;
      relationshipSummary?: string;
    };
    contactId?: string;
    contactTag?: {
      contactId?: string;
      tagId?: string;
      tagLabel?: string;
      sourceMessageId?: string;
    };
    opportunityId?: string;
    calendarItemId?: string;
    affiliationId?: string;
    noteId?: string;
    task?: {
      title?: string;
      priority?: string;
      dueAt?: string;
      projectId?: string;
      contactId?: string;
      opportunityId?: string;
      blockedReason?: string;
    };
    plan?: {
      title?: string;
      outcome?: string;
      summary?: string;
      targetAt?: string;
      opportunityId?: string;
    };
  }>;
  selectedMutationIds: string[];
  dependencies: Array<{
    mutationId: string;
    missingSelectedDependencyIds: string[];
    selected: boolean;
  }>;
  canApproveSelected: boolean;
  knowledgeSuggestions?: Array<{
    id: string;
    revision?: number;
    topicTitle?: string;
    sourceLabel?: string;
    bodyMd: string;
    reason: string;
    status: "active" | "suggested" | "archived" | "deleted";
  }>;
};
