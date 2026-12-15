import { patchForMailStatus } from "@/lib/manual-triage-decision";
import type { EmailTriagePriority, EmailTriageRuleMatchType } from "@/lib/types";
import { createSupabaseAdmin } from "./supabase-admin";
import { organizationRuleMatchesMessage, organizationRuleProtectionReason } from "./organization-triage-rules";
import type { OrganizationRuleDefinition, OrganizationRuleMessageEvidence, OrganizationRuleSource, OrganizationRuleStatus, OrganizationRuleWorkflow } from "./organization-triage-rules";
type Db = ReturnType<typeof createSupabaseAdmin>;
type ConditionRow = { group_index: number; condition_index: number; match_type: EmailTriageRuleMatchType; match_value: string };
type RuleRow = {
  id: string; organization_scope: string; status: OrganizationRuleStatus; source: OrganizationRuleSource; intent: string;
  target_workflow_view: OrganizationRuleWorkflow | null; target_priority?: EmailTriagePriority | null;
  definition_fingerprint: string; version?: number | null; evidence_count?: number | null; redacted_examples?: unknown;
  match_count?: number | null; false_positive_count?: number | null; distinct_correction_users?: number | null;
  last_matched_at?: string | null; last_corrected_at?: string | null; reviewed_by_admin?: string | null;
  reviewed_at?: string | null; review_reason?: string | null; replaces_rule_id?: string | null;
  superseded_by_rule_id?: string | null; migration_warning?: string | null; created_at?: string; updated_at?: string;
  email_organization_triage_rule_conditions?: ConditionRow[];
  email_organization_triage_rule_previews?: Record<string, unknown>[];
  email_organization_triage_rule_apply_runs?: Record<string, unknown>[];
};
type MessageRow = {
  id: string; user_id: string; sender?: string | null; normalized_from_email?: string | null;
  dkim_domain?: string | null; spf_result?: string | null; dmarc_result?: string | null; return_path?: string | null;
  list_id?: string | null; subject?: string | null; text_body?: string | null; html_body?: string | null;
  triage_queue?: string | null; triage_priority?: string | null; triage_disposition?: string | null;
  triage_flags?: string[] | null; triage_user_locked_fields?: string[] | null; classifier_source?: string | null;
  matched_rule_id?: string | null; triage_updated_at?: string | null; updated_at?: string | null;
  triage_decision_evidence?: unknown;
};
export type OrganizationRulePreview = {
  id: string; status: "running" | "succeeded" | "failed"; definitionFingerprint: string;
  scannedCount: number; matchedCount: number; protectedCount: number; conflictCount: number;
  workflowCounts: Record<string, number>; conflictingRuleIds: string[]; redactedExamples: string[];
  failureReason?: string; startedAt?: string; completedAt?: string;
};
export type OrganizationRuleApplyRun = {
  id: string; status: "pending" | "running" | "succeeded" | "failed"; total: number; completed: number;
  applied: number; skipped: number; failed: number; failureReason?: string; createdAt?: string; completedAt?: string;
};
type OrganizationTriageRule = OrganizationRuleDefinition & {
  id: string; organizationScope: string; status: OrganizationRuleStatus; source: OrganizationRuleSource; version: number;
  definitionFingerprint: string; evidenceCount: number; redactedExamples: string[]; matchCount: number;
  correctionCount: number; distinctCorrectionUsers: number; lastMatchedAt?: string; lastCorrectedAt?: string;
  reviewedByAdmin?: string; reviewedAt?: string; reviewReason?: string; replacesRuleId?: string;
  supersededByRuleId?: string; migrationWarning?: string; createdAt?: string; updatedAt?: string;
  latestPreview?: OrganizationRulePreview; latestApplyRun?: OrganizationRuleApplyRun;
};
const RULE_SELECT = "*";
export async function listOrganizationTriageRules(
  options: { status?: OrganizationRuleStatus | "all"; source?: OrganizationRuleSource | "all"; limit?: number } = {},
  db: Db = createSupabaseAdmin()
) {
  let query = db.from("email_organization_triage_rules").select(RULE_SELECT).eq("organization_scope", organizationScope()).order("updated_at", { ascending: false })
    .limit(Math.min(Math.max(Math.floor(options.limit ?? 100), 1), 500));
  if (options.status && options.status !== "all") query = query.eq("status", options.status);
  if (options.source && options.source !== "all") query = query.eq("source", options.source);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  const rows = await hydrateRuleRows((data ?? []) as RuleRow[], db);
  return rows.map(mapRule);
}
async function hydrateRuleRows(rows: RuleRow[], db: Db): Promise<RuleRow[]> {
  if (!rows.length) return rows;
  const ruleIds = rows.map((row) => row.id);
  const [conditionsResult, previewsResult, applyRunsResult] = await Promise.all([
    db.from("email_organization_triage_rule_conditions")
      .select("rule_id,group_index,condition_index,match_type,match_value").in("rule_id", ruleIds),
    db.from("email_organization_triage_rule_previews").select("*").in("rule_id", ruleIds),
    db.from("email_organization_triage_rule_apply_runs").select("*").in("rule_id", ruleIds)
  ]);
  if (conditionsResult.error) throw new Error(conditionsResult.error.message);
  if (previewsResult.error) throw new Error(previewsResult.error.message);
  if (applyRunsResult.error) throw new Error(applyRunsResult.error.message);
  const conditionsByRule = groupRowsByRuleId((conditionsResult.data ?? []) as Array<ConditionRow & { rule_id: string }>);
  const previewsByRule = groupRowsByRuleId((previewsResult.data ?? []) as Array<Record<string, unknown> & { rule_id: string }>);
  const applyRunsByRule = groupRowsByRuleId((applyRunsResult.data ?? []) as Array<Record<string, unknown> & { rule_id: string }>);
  return rows.map((row) => ({
    ...row,
    email_organization_triage_rule_conditions: conditionsByRule.get(row.id) ?? [],
    email_organization_triage_rule_previews: previewsByRule.get(row.id) ?? [],
    email_organization_triage_rule_apply_runs: applyRunsByRule.get(row.id) ?? []
  }));
}
function groupRowsByRuleId<T extends { rule_id: string }>(rows: T[]) {
  const grouped = new Map<string, T[]>();
  for (const row of rows) grouped.set(row.rule_id, [...(grouped.get(row.rule_id) ?? []), row]);
  return grouped;
}
/** The Organization rule effect a message earns. */
export type OrganizationTriageRuleMatch = {
  matched: true; ruleIds: string[]; scope: string; queue: string | null; priority: EmailTriagePriority | null;
  intent: string; source: OrganizationRuleSource; version: number; priorityOnly: boolean;
};
/**
 * Which active Organization rules match a message, and the effect they agree on. Reads the
 * message as given and writes nothing to it: triage settlement applies the effect, its audit
 * event and the match counters in one transaction (ADR-0001). A previously unseen divergent
 * overlap applies no effect and flags every matching rule for review.
 */
export async function matchOrganizationTriageRules(
  message: MessageRow, db: Db = createSupabaseAdmin()
): Promise<{ matched: false; reason?: string } | OrganizationTriageRuleMatch> {
  const reason = protectionReasonForMessage(message);
  if (reason) return { matched: false, reason };
  const rules = (await listOrganizationTriageRules({ status: "all", limit: 500 }, db))
    .filter((rule) => rule.status === "active" || rule.status === "needs_review")
    .filter((rule) => organizationRuleMatchesMessage(rule, evidenceForMessage(message)));
  if (!rules.length) return { matched: false };
  const first = rules[0];
  const divergent = rules.some((rule) => rule.effect.workflow !== first.effect.workflow || (rule.effect.priority ?? null) !== (first.effect.priority ?? null));
  if (divergent) {
    const now = new Date().toISOString();
    await db.from("email_organization_triage_rules").update({
      status: "needs_review", needs_review_at: now,
      review_reason: "A previously unseen divergent overlap matched future mail.", updated_at: now
    }).in("id", rules.map((rule) => rule.id)).in("status", ["active", "needs_review"]);
    return { matched: false, reason: "Conflicting organization rules matched; normal triage continues." };
  }
  const ruleIds = rules.map((rule) => rule.id);
  if (!first.effect.workflow) ruleIds.sort();
  return {
    matched: true, ruleIds, scope: first.organizationScope, queue: queueForWorkflow(first.effect.workflow) ?? null,
    priority: first.effect.priority ?? null, intent: first.intent, source: first.source, version: first.version,
    priorityOnly: !first.effect.workflow,
  };
}
function mapRule(row: RuleRow): OrganizationTriageRule {
  const grouped = new Map<number, ConditionRow[]>();
  for (const condition of row.email_organization_triage_rule_conditions ?? []) {
    grouped.set(condition.group_index, [...(grouped.get(condition.group_index) ?? []), condition]);
  }
  const groups = Array.from(grouped.entries()).sort(([a], [b]) => a - b).map(([, conditions]) => ({
    conditions: conditions.sort((a, b) => a.condition_index - b.condition_index)
      .map((item) => ({ matchType: item.match_type, matchValue: item.match_value }))
  }));
  const previews = (row.email_organization_triage_rule_previews ?? []).map(mapPreview)
    .sort((a, b) => String(b.startedAt ?? "").localeCompare(String(a.startedAt ?? "")));
  const applyRuns = (row.email_organization_triage_rule_apply_runs ?? []).map(mapApplyRun)
    .sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")));
  return {
    id: row.id, organizationScope: row.organization_scope, status: row.status, source: row.source, intent: row.intent, groups,
    effect: { ...(row.target_workflow_view ? { workflow: row.target_workflow_view } : {}), ...(row.target_priority ? { priority: row.target_priority } : {}) },
    version: row.version ?? 1, definitionFingerprint: row.definition_fingerprint,
    evidenceCount: row.evidence_count ?? 0, redactedExamples: examples(row.redacted_examples),
    matchCount: row.match_count ?? 0, correctionCount: row.false_positive_count ?? 0,
    distinctCorrectionUsers: row.distinct_correction_users ?? 0,
    ...(row.last_matched_at ? { lastMatchedAt: row.last_matched_at } : {}),
    ...(row.last_corrected_at ? { lastCorrectedAt: row.last_corrected_at } : {}),
    ...(row.reviewed_by_admin ? { reviewedByAdmin: row.reviewed_by_admin } : {}),
    ...(row.reviewed_at ? { reviewedAt: row.reviewed_at } : {}),
    ...(row.review_reason ? { reviewReason: row.review_reason } : {}),
    ...(row.replaces_rule_id ? { replacesRuleId: row.replaces_rule_id } : {}),
    ...(row.superseded_by_rule_id ? { supersededByRuleId: row.superseded_by_rule_id } : {}),
    ...(row.migration_warning ? { migrationWarning: row.migration_warning } : {}),
    ...(row.created_at ? { createdAt: row.created_at } : {}),
    ...(row.updated_at ? { updatedAt: row.updated_at } : {}),
    ...(previews[0] ? { latestPreview: previews[0] } : {}),
    ...(applyRuns[0] ? { latestApplyRun: applyRuns[0] } : {})
  };
}
function mapApplyRun(row: Record<string, unknown>): OrganizationRuleApplyRun {
  return {
    id: String(row.id), status: row.status as OrganizationRuleApplyRun["status"],
    total: Number(row.total ?? 0), completed: Number(row.completed ?? 0), applied: Number(row.applied ?? 0),
    skipped: Number(row.skipped ?? 0), failed: Number(row.failed ?? 0),
    ...(row.failure_reason ? { failureReason: String(row.failure_reason) } : {}),
    ...(row.created_at ? { createdAt: String(row.created_at) } : {}),
    ...(row.completed_at ? { completedAt: String(row.completed_at) } : {})
  };
}
function mapPreview(row: Record<string, unknown>): OrganizationRulePreview {
  return {
    id: String(row.id), status: row.status as OrganizationRulePreview["status"],
    definitionFingerprint: String(row.definition_fingerprint), scannedCount: Number(row.scanned_count ?? 0),
    matchedCount: Number(row.matched_count ?? 0), protectedCount: Number(row.protected_count ?? 0),
    conflictCount: Number(row.conflict_count ?? 0), workflowCounts: numberRecord(row.workflow_counts),
    conflictingRuleIds: stringArray(row.conflicting_rule_ids), redactedExamples: examples(row.redacted_examples),
    ...(row.failure_reason ? { failureReason: String(row.failure_reason) } : {}),
    ...(row.started_at ? { startedAt: String(row.started_at) } : {}),
    ...(row.completed_at ? { completedAt: String(row.completed_at) } : {})
  };
}
function evidenceForMessage(message: MessageRow): OrganizationRuleMessageEvidence {
  const authenticated = String(message.dmarc_result ?? "").toLowerCase() === "pass"
    || String(message.spf_result ?? "").toLowerCase() === "pass" || Boolean(message.dkim_domain);
  const sender = address(message.normalized_from_email ?? message.sender);
  return {
    normalizedFromEmail: sender, authenticatedSender: authenticated ? sender : undefined,
    authenticatedDomain: authenticated ? domain(message.dkim_domain) ?? domainFromAddress(message.return_path) ?? domainFromAddress(sender) : undefined,
    listId: message.list_id, subject: message.subject ?? "",
    text: ((message.text_body ?? "") + " " + (message.html_body ?? "").replace(/<[^>]*>/g, " ")).toLowerCase()
  };
}
function protectionReasonForMessage(message: MessageRow) {
  return organizationRuleProtectionReason({
    matchedRuleId: message.matched_rule_id,
    classifierSource: message.classifier_source,
    disposition: message.triage_disposition,
    lockedFields: message.triage_user_locked_fields
  });
}
function queueForWorkflow(workflow?: OrganizationRuleWorkflow) {
  if (!workflow) return null;
  return (workflow === "suggestions"
    ? patchForMailStatus("suggestions", "to_do")
    : patchForMailStatus(workflow)).queue;
}
function examples(value: unknown) {
  return (Array.isArray(value) ? value : []).map((item) => String(item).replace(/\s+/g, " ").trim())
    .filter(Boolean).slice(0, 5).map((item) => item.slice(0, 240));
}
function stringArray(value: unknown) { return Array.isArray(value) ? value.map(String) : []; }
function numberRecord(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).map(([key, count]) => [key, Number(count ?? 0)]));
}
function organizationScope() {
  const configured = process.env.ALBARQUE_ORGANIZATION_SCOPE?.trim().toLowerCase();
  if (!configured) return "default";
  if (!/^[a-z0-9][a-z0-9_-]{0,119}$/.test(configured)) {
    throw new Error("ALBARQUE_ORGANIZATION_SCOPE must be a stable lowercase slug.");
  }
  return configured;
}
function address(value?: string | null) {
  if (!value) return undefined;
  const normalized = (value.match(/<([^>]+)>/)?.[1] ?? value).trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized) ? normalized : undefined;
}
function domain(value?: string | null) {
  if (!value) return undefined;
  const normalized = value.trim().toLowerCase().replace(/^@/, "");
  return /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$/i.test(normalized) ? normalized : undefined;
}
function domainFromAddress(value?: string | null) { return value?.split("@")[1]?.toLowerCase(); }
