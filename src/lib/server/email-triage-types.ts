import type { EmailLabelApplicationMode, EmailLabelAssignmentState, EmailLabelCreator, EmailLabelKind, EmailLabelPolicyVersionSummary, EmailLabelStatus, EmailProvider, EmailTriageRuleAction, EmailTriageRuleConditionGroup, EmailTriageRuleMatchType, EmailTriageRuleSource, EmailTriageRuleTarget, EmailTriageDisposition, EmailTriageFlag, EmailTriagePriority, EmailTriageQueue, EmailTriageSource, InboundEmailEvent, MailStatus } from "@/lib/types";
import type { createSupabaseAdmin } from "./supabase-admin";
export class EmailTriageConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmailTriageConflictError";
  }
}
export class EmailLabelConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmailLabelConflictError";
  }
}
export type EmailTriageClassification = {
  queue: EmailTriageQueue;
  priority: EmailTriagePriority;
  disposition: EmailTriageDisposition;
  flags: EmailTriageFlag[];
  dueAt?: string | null;
  confidence?: number | null;
  reason: string;
  summary: string;
  suggestedAction: string;
  source: EmailTriageSource;
  labelSlugs: string[];
  systemReason?: string | null;
  deterministic?: "sign_in_link";
};
export type EmailMessageTriageRow = {
  id: string;
  user_id: string;
  account_id?: string | null;
  route_key?: string;
  provider?: EmailProvider | null;
  gmail_labels?: string[] | null;
  direction?: "incoming" | "outgoing" | null;
  sender: string;
  recipients: string[];
  cc?: string[] | null;
  bcc?: string[] | null;
  subject: string;
  text_body?: string | null;
  html_body?: string | null;
  message_id: string;
  references_header: string[];
  in_reply_to?: string | null;
  attachment_summaries: unknown;
  verification_matched?: boolean;
  triage_priority?: EmailTriagePriority | null;
  triage_source?: EmailTriageSource | null;
  triage_summary?: string | null;
  triage_suggested_action?: string | null;
  triage_updated_at?: string | null;
  triage_queue?: EmailTriageQueue | null;
  triage_disposition?: EmailTriageDisposition | null;
  triage_flags?: string[] | null;
  triage_due_at?: string | null;
  conversation_next_check_at?: string | null;
  /** Projection-only: an earlier open request that holds this conversation in Suggestions. */
  conversation_open_request_id?: string | null;
  conversation_activity_at?: string | null;
  triage_confidence?: number | null;
  triage_reason?: string | null;
  triage_version?: number | null;
  triage_system_reason?: string | null;
  triage_user_locked_fields?: string[] | null;
  normalized_from_email?: string | null;
  return_path?: string | null;
  dkim_domain?: string | null;
  spf_result?: string | null;
  dmarc_result?: string | null;
  list_id?: string | null;
  list_unsubscribe?: string | null;
  bulk_indicators?: string[] | null;
  forwarding_source?: string | null;
  classifier_source?: string | null;
  matched_rule_id?: string | null;
  matched_organization_rule_id?: string | null;
  llm_called?: boolean | null;
  triage_decision_evidence?: unknown;
  received_at: string;
};
export type SupabaseLike = ReturnType<typeof createSupabaseAdmin>;
export type EmailLabelRow = {
  id: string;
  user_id: string;
  slug: string;
  name: string;
  kind: EmailLabelKind;
  description: string;
  routing_instructions: string;
  counterexamples: string;
  application_mode: EmailLabelApplicationMode;
  default_priority: EmailTriagePriority | null;
  status: EmailLabelStatus;
  created_by: EmailLabelCreator;
  is_pinned: boolean;
  is_hidden: boolean;
  show_in_unfiltered_inbox?: boolean;
  created_at?: string;
  updated_at?: string;
  archived_at?: string | null;
  active_policy_version_id?: string | null;
  pending_policy_version_id?: string | null;
};
export type EmailLabelPolicyVersionRow = {
  id: string;
  user_id: string;
  label_id: string;
  definition: string;
  counterexamples: string;
  definition_hash: string;
  compiler_version: number;
  compiled_policy: unknown;
  explanation: unknown;
  clarification?: string | null;
  clarification_options?: unknown;
  failure_code?: string | null;
  status: EmailLabelPolicyVersionSummary["status"];
  preview_status: EmailLabelPolicyVersionSummary["previewStatus"];
  preview_total: number;
  preview_completed: number;
  preview_matched: number;
  created_at?: string;
  confirmed_at?: string | null;
};
export type EmailMessageLabelRow = {
  message_id: string;
  source: EmailTriageSource;
  confidence: number | null;
  reason: string;
  assignment_state?: EmailLabelAssignmentState;
  decided_at?: string | null;
  email_labels?: EmailLabelRow | null;
};
export type EmailTriageRuleRow = {
  id: string;
  user_id: string;
  match_type: EmailTriageRuleMatchType;
  match_value: string;
  action: EmailTriageRuleAction;
  target_kind?: EmailTriageRuleTarget["kind"] | null;
  target_workflow_view?: MailStatus | null;
  category_workflow_view?: MailStatus | null;
  target_priority?: EmailTriagePriority | null;
  target_protection?: "never_spam" | null;
  target_label_id?: string | null;
  scope_label_id?: string | null;
  email_labels?: Pick<EmailLabelRow, "id" | "name"> | null;
  source: EmailTriageRuleSource;
  enabled: boolean;
  created_from_message_id?: string | null;
  expires_at?: string | null;
  match_count?: number | null;
  last_matched_at?: string | null;
  created_at?: string;
  updated_at?: string;
  rule_set_id?: string;
  rule_set_condition_count?: number;
  matched_notification_patterns?: string[];
  legacy_rule_id?: string | null;
};
export type EmailTriageRuleSetRow = {
  id: string;
  user_id: string;
  target_kind: EmailTriageRuleTarget["kind"];
  target_workflow_view?: MailStatus | null;
  category_workflow_view?: MailStatus | null;
  target_label_id?: string | null;
  target_priority?: EmailTriagePriority | null;
  target_protection?: "never_spam" | null;
  scope_label_id?: string | null;
  source: EmailTriageRuleSource;
  original_intent?: string | null;
  legacy_rule_id?: string | null;
  enabled: boolean;
  match_count?: number | null;
  last_matched_at?: string | null;
  created_at?: string;
  updated_at?: string;
  email_triage_rule_conditions?: Array<{
    group_index: number;
    condition_index: number;
    match_type: EmailTriageRuleMatchType;
    match_value: string;
    negated?: boolean | null;
  }>;
};
export type EmailTriageRuleJobRow = {
  id: string;
  user_id: string;
  rule_id?: string | null;
  rule_set_id?: string | null;
  message_id: string;
  status: "pending" | "running" | "succeeded" | "failed" | "dead_letter";
  attempts: number;
  max_attempts: number;
};
export type EmailTriageRulePreviewRunRow = {
  id: string;
  user_id: string;
  groups: Array<EmailTriageRuleConditionGroup & { previewTarget?: EmailTriageRuleTarget }>;
  scope_label_id?: string | null;
  status: "pending" | "running" | "succeeded" | "failed";
  total: number;
  completed: number;
  matched: number;
  failed: number;
  expires_at: string;
};
export type EmailRelevanceInput = Pick<
  InboundEmailEvent,
  "from" | "subject" | "text" | "html"
> &
  Partial<
    Pick<
      InboundEmailEvent,
      "listId" | "listUnsubscribe" | "bulkIndicators" | "gmailLabels"
    >
  >;
export type EmailBroadcastClassification = {
  broadcast: boolean;
  signals: string[];
  score: number;
  personalActionException: boolean;
  exceptionReason?: string;
};
export type EmailTriageRuleWriteInput = {
  matchType: EmailTriageRuleMatchType;
  matchValue?: string;
  target?: EmailTriageRuleTarget;
  action?: EmailTriageRuleAction;
  targetLabelId?: string | null;
  scopeLabelId?: string | null;
  source?: EmailTriageRuleSource;
  expiresAt?: string | null;
};
export type EmailTriageRuleRecentPreview = {
  scanned: number;
  matched: number;
  messageIds: string[];
  boundedTo: { days: 30; messages: 100 } | { days: 30 };
};
export type EmailTriageRulePreviewRun = {
  id: string;
  status: "pending" | "running" | "succeeded" | "failed";
  total: number;
  completed: number;
  matched: number;
  failed: number;
  examples?: Array<{ id: string; sender: string; subject: string; receivedAt?: string }>;
};
type EmailLabelMatchingBasis =
  | { kind: "sender_domain_family"; domains: string[] }
  | { kind: "semantic_policy" };
export type EmailLabelPolicyMessage = Pick<
  EmailMessageTriageRow,
  | "sender"
  | "subject"
  | "text_body"
  | "html_body"
  | "normalized_from_email"
  | "return_path"
  | "dkim_domain"
  | "spf_result"
  | "dmarc_result"
>;
export type CompiledEmailLabelPolicy = {
  positiveDomains: string[];
  negativeDomains: string[];
  positivePhrases: string[][];
  negativePhrases: string[][];
  matchingBasis: EmailLabelMatchingBasis;
};
export type EmailLabelRecentPreview = {
  scanned: number;
  matched: number;
  definition: string;
  matchingBasis: EmailLabelMatchingBasis;
  boundedTo: { days: 30 };
  messages: Array<{
    id: string;
    sender: string;
    subject: string;
    receivedAt: string;
    snippet: string;
  }>;
};
export type EmailLabelPolicyInterpretationPreview = {
  version: EmailLabelPolicyVersionSummary;
  boundedTo: { days: 30; messages: 100 };
  messages: Array<{
    id: string;
    sender: string;
    subject: string;
    receivedAt: string;
    snippet: string;
    confidence?: number;
    reason: string;
  }>;
};
