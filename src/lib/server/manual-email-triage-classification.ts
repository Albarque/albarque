import { readConfirmedRequestReason } from "@/lib/manual-request-settlement";
import { normalizeStoredDisposition, normalizeTriageFlags, normalizeTriageQueue } from "@/lib/manual-triage-decision";
import { normalizeLegacyTriageLabel, normalizeTriagePriority, normalizeTriageSource } from "./manual-email-triage-normalization";
import type { EmailLabelSummary, EmailTriageDisposition, EmailTriageFlag, EmailTriageLabel, EmailTriagePriority, EmailTriageQueue, EmailTriageSource, EmailTriageV2, MailStatus } from "@/lib/types";
import type { EmailRelevanceInput, EmailBroadcastClassification, EmailTriageClassification, EmailMessageTriageRow } from "./email-triage-types";
import { normalizeLockedFields, asRecord } from "./email-triage-message";
export function classifyEmailBroadcast(
  event: EmailRelevanceInput,
): EmailBroadcastClassification { return {broadcast:false, signals:[], score:0, personalActionException:false}; }
export function fallbackEmailTriageV2(
  event: EmailRelevanceInput,
  options: { verificationMatched: boolean; providerConfirmation: boolean },
): EmailTriageClassification {
  const setup = options.providerConfirmation || options.verificationMatched;
  const labels = event.gmailLabels ?? [];
  const disposition = setup ? "system_hidden" : labels.includes("TRASH") ? "trash" : labels.includes("SPAM") ? "spam" : "inbox";
  return {queue: setup ? "fyi" : "review", priority: "medium", disposition, source: setup ? "system" : "fallback",
    reason: setup ? "Mail setup" : "Manual review", flags: [], labelSlugs: [], summary: "", suggestedAction: "",
    ...(setup && {systemReason: "email_setup" as const})};
}
export function legacyToTriageV2(
  label: EmailTriageLabel | null | undefined,
  priority: EmailTriagePriority | null | undefined = "low",
  source: EmailTriageSource | null | undefined = "fallback",
): EmailTriageClassification {
  const normalizedLabel = normalizeLegacyTriageLabel(label);
  const flags: EmailTriageFlag[] = normalizedLabel === "risk" ? ["risk"] : [];
  const labelSlugs =
    normalizedLabel === "opportunity"
      ? ["opportunity"]
      : normalizedLabel === "scheduling"
        ? ["scheduling"]
        : normalizedLabel === "admin"
          ? ["operations"]
          : [];
  const queue: EmailTriageQueue =
    normalizedLabel === "needs_reply"
      ? "needs_reply"
      : normalizedLabel === "waiting_on_them"
        ? "waiting"
        : normalizedLabel === "admin"
          ? "to_do"
          : ["fyi", "spam", "trash", "setup"].includes(normalizedLabel)
            ? "fyi"
            : "review";
  const disposition: EmailTriageDisposition =
    normalizedLabel === "spam"
      ? "spam"
      : normalizedLabel === "trash"
        ? "trash"
        : normalizedLabel === "setup"
          ? "system_hidden"
          : "inbox";

  return {
    queue,
    priority: normalizeTriagePriority(priority, normalizedLabel),
    disposition,
    flags,
    reason: "Mapped from legacy triage payload.",
    source: normalizeTriageSource(source),
    summary: "",
    suggestedAction: defaultSuggestedActionForQueue(queue, disposition),
    labelSlugs,
    systemReason: normalizedLabel === "setup" ? "email_setup" : undefined,
  };
}
export function buildEmailTriageFromRow(
  row: EmailMessageTriageRow,
  labels: EmailLabelSummary[] = [],
): EmailTriageV2 {
  const queue = normalizeTriageQueue(row.triage_queue) ?? "review";
  const disposition =
    normalizeStoredDisposition(row.triage_disposition) ?? "inbox";
  const confirmation = readConfirmedRequestReason(row.triage_reason);
  const applied = labels.filter(
    (label) =>
      label.assignmentState === "applied" ||
      label.assignmentState === undefined,
  );
  const suggested = labels.filter(
    (label) => label.assignmentState === "suggested",
  );
  const dismissed = labels.filter(
    (label) => label.assignmentState === "dismissed",
  );

  return {
    queue,
    priority: normalizeTriagePriority(row.triage_priority),
    disposition,
    flags: normalizeTriageFlags(row.triage_flags),
    dueAt: row.triage_due_at ?? undefined,
    nextCheckAt: row.conversation_next_check_at ?? undefined,
    ...(disposition === "archived" && confirmation ? { confirmedRequest: true } : {}),
    confirmedRequest: disposition === "archived" && Boolean(confirmation) || undefined,
    confidence:
      typeof row.triage_confidence === "number"
        ? row.triage_confidence
        : undefined,
    reason:
      confirmation?.reason || row.triage_reason?.trim() ||
      row.triage_summary?.trim() ||
      "Email triage metadata.",
    summary: row.triage_summary?.trim() || row.subject || "Routed email",
    suggestedAction:
      row.triage_suggested_action?.trim() ||
      defaultSuggestedActionForQueue(queue, disposition),
    labels: applied,
    suggestedLabels: suggested,
    dismissedLabels: dismissed,
    source: normalizeTriageSource(row.triage_source),
    fallbackSignals: readFallbackTriageSignals(row.triage_decision_evidence),
    reviewState: emailReviewState(row),
    policyGuardReason: readPolicyGuardReason(row.triage_decision_evidence),
    ...(readBulkByRules(row.triage_decision_evidence) ? { bulkByRules: true as const } : {}),
    // Rows written before migration 0019 hold the note in their reason instead.
    ...(asRecord(row.triage_decision_evidence).trashGuard === true ? { trashGuarded: true as const } : {}),
    ...readRuleExclusion(row.triage_decision_evidence),
    userLockedFields: normalizeLockedFields(row.triage_user_locked_fields),
    version: row.triage_version ?? 1,
    updatedAt: row.triage_updated_at ?? undefined,
  };
}
function readRuleExclusion(evidence: unknown): { ruleExcluded?: { from: MailStatus; to: MailStatus } } {
  const note = asRecord(asRecord(evidence).ruleExclusion);
  const statuses = new Set(["suggestions", "important", "waiting", "fyi", "done"]);
  return typeof note.from === "string" && typeof note.to === "string" && statuses.has(note.from) && statuses.has(note.to)
    ? { ruleExcluded: { from: note.from as MailStatus, to: note.to as MailStatus } }
    : {};
}
function emailReviewState(row: EmailMessageTriageRow): NonNullable<EmailTriageV2["reviewState"]> {
  if (row.matched_rule_id || row.classifier_source === "user_rule") return "rule";
  if (row.matched_organization_rule_id || row.classifier_source === "organization_rule") return "organization_rule";
  if (row.triage_source === "user") return "edited";
  const evidence = asRecord(row.triage_decision_evidence);
  if (evidence.reviewState === "delayed" || evidence.reviewState === "paused" || evidence.reviewState === "not_required") return evidence.reviewState;
  if (row.classifier_source === "agent" || row.triage_source === "agent") return "completed";
  if (evidence.reviewState === "completed") return "completed";
  if (Array.isArray(evidence.evidence) && evidence.evidence.some(value =>
    typeof value === "string" && /LLM_BLOCKED|LLM_UNCERTAIN|Runtime returned no email triage/.test(value))) return "delayed";
  if (evidence.skippedLlm === true) return /paused/i.test(String(evidence.skipReason ?? "")) ? "paused" : "not_required";
  if (evidence.needsLlmConfirmation === true) return "pending";
  return "initial";
}
function readFallbackTriageSignals(value: unknown): string[] | undefined {
  const signals = asRecord(value).fallbackSignals;
  if (!Array.isArray(signals)) return undefined;
  const normalized = signals.filter(
    (signal): signal is string =>
      typeof signal === "string" && signal.trim().length > 0,
  );
  return normalized.length > 0 ? normalized : undefined;
}
/** Rules settled this as bulk mail: the deterministic broadcast path records its signals. */
function readBulkByRules(value: unknown) {
  const signals = asRecord(value).broadcastSignals;
  return Array.isArray(signals) && signals.length > 0;
}
function readPolicyGuardReason(value: unknown): string | undefined {
  const reason = asRecord(value).policyGuard;
  return typeof reason === "string" && reason.trim().length > 0
    ? reason
    : undefined;
}
export function defaultSuggestedActionForQueue(
  queue: EmailTriageQueue,
  disposition: EmailTriageDisposition = "inbox",
) { return ""; }
