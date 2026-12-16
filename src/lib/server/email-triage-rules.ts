import { matchingSemanticRuleGroups, hasSemanticRuleGroups, assertSemanticRuleTarget } from "./email-semantic-workflow-rules";
import type { EmailLabelSummary, EmailTriageRuleAction, EmailTriageRuleCondition, EmailTriageRuleConditionGroup, EmailTriageRuleMatchType, EmailTriageRuleSet, EmailTriageRuleSummary, EmailTriageRuleTarget, EmailTriageDisposition, EmailTriagePatch, EmailTriagePriority, EmailTriageQueue, EmailTriageUserLockedField, ExcludableMailStatus, MailStatus } from "@/lib/types";
import { patchForMailStatus } from "@/lib/triage-decision";
import { isExcludableMailStatus } from "@/lib/mail-status-exclusions";
import { createSupabaseAdmin } from "./supabase-admin";
import type { SupabaseLike, EmailTriageRuleRow, EmailTriageRuleSetRow, EmailTriageRuleWriteInput, EmailMessageTriageRow, EmailTriageRuleRecentPreview, EmailTriageRulePreviewRun, EmailTriageRulePreviewRunRow, EmailTriageRuleJobRow } from "./email-triage-types";
import { EmailTriageConflictError } from "./email-triage-types";
import { hydrateEmailLabelsForMessages, listEmailLabels, getEmailLabel } from "./email-triage-label-store";
import { asRecord, normalizeAddress, hasAuthenticatedSender, normalizeLockedFields, matchValueForMessage, normalizeRuleMatchValue, ruleMatchesMessageValue, conditionMatchesMessage } from "./email-triage-message";
import { resolveConfirmedEmailLabelMatches } from "./email-triage-label-policy";
export async function listEmailTriageRules(
  userId: string,
  db: SupabaseLike = createSupabaseAdmin(),
): Promise<EmailTriageRuleSummary[]> {
  const { data, error } = await db
    .from("email_triage_rules")
    .select("*")
    .eq("user_id", userId)
    .order("enabled", { ascending: false })
    .order("updated_at", { ascending: false });
  if (error) throw new Error(error.message);
  return decorateEmailTriageRuleConflicts(
    ((data ?? []) as EmailTriageRuleRow[]).map(mapEmailTriageRuleRow),
  );
}
export async function listEmailTriageRuleSets(
  userId: string,
  db: SupabaseLike = createSupabaseAdmin(),
): Promise<EmailTriageRuleSet[]> {
  const { data, error } = await db
    .from("email_triage_rule_sets")
    .select(
      "*, email_triage_rule_conditions(group_index,condition_index,match_type,match_value,negated)",
    )
    .eq("user_id", userId)
    .order("enabled", { ascending: false })
    .order("updated_at", { ascending: false });
  if (error) throw new Error(error.message);
  return ((data ?? []) as EmailTriageRuleSetRow[]).map(
    mapEmailTriageRuleSetRow,
  );
}
export async function createEmailTriageRuleSet(
  userId: string,
  input: {
    target: EmailTriageRuleTarget;
    groups: EmailTriageRuleConditionGroup[];
    originalIntent?: string;
    scopeLabelId?: string;
  },
  db: SupabaseLike = createSupabaseAdmin(),
): Promise<EmailTriageRuleSet> {
  const groups = normalizeEmailTriageRuleGroups(input.groups);
  assertSemanticRuleTarget(groups, input.target);
  assertMailboxNotificationRule(groups, input.target);
  if (input.target.kind === "category" || input.target.kind === "exclude_category")
    await assertActiveCustomCategory(userId, input.target.labelId, db);
  if (input.scopeLabelId)
    await assertActiveCustomCategory(userId, input.scopeLabelId, db);
  const { data, error } = await db
    .from("email_triage_rule_sets")
    .insert({
      user_id: userId,
      ...emailTriageRuleSetTargetColumns(input.target),
      scope_label_id: input.scopeLabelId ?? null,
      source: "user_explicit",
      original_intent: input.originalIntent?.slice(0, 1000) ?? null,
      enabled: true,
    })
    .select("*")
    .single();
  if (error || !data)
    throw new Error(error?.message ?? "Could not create triage rule set.");
  const row = data as EmailTriageRuleSetRow;
  const conditions = groups.flatMap((group, groupIndex) =>
    group.conditions.map((condition, conditionIndex) => ({
      user_id: userId,
      rule_set_id: row.id,
      group_index: groupIndex,
      condition_index: conditionIndex,
      match_type: condition.matchType,
      match_value: normalizeRuleMatchValue(
        condition.matchType,
        condition.matchValue,
      ),
      negated: Boolean(condition.negated),
    })),
  );
  const inserted = await db
    .from("email_triage_rule_conditions")
    .insert(conditions);
  if (inserted.error) throw new Error(inserted.error.message);
  return { ...mapEmailTriageRuleSetRow(row), groups };
}
export async function updateEmailTriageRuleSet(
  userId: string,
  ruleSetId: string,
  input: Partial<{
    target: EmailTriageRuleTarget;
    groups: EmailTriageRuleConditionGroup[];
    enabled: boolean;
    originalIntent: string;
    scopeLabelId: string | null;
  }>,
  db: SupabaseLike = createSupabaseAdmin(),
): Promise<EmailTriageRuleSet> {
  if (input.groups || input.target || input.enabled === true) {
    const existing = await getEmailTriageRuleSetRow(userId, ruleSetId, db);
    const groups = input.groups ?? mapEmailTriageRuleSetRow(existing).groups;
    const target = input.target ?? emailTriageRuleTargetForRow(existing);
    assertSemanticRuleTarget(groups, target);
    assertMailboxNotificationRule(groups, target);
  }
  if (input.target?.kind === "category" || input.target?.kind === "exclude_category")
    await assertActiveCustomCategory(userId, input.target.labelId, db);
  if (input.scopeLabelId)
    await assertActiveCustomCategory(userId, input.scopeLabelId, db);
  const update: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };
  if (input.target)
    Object.assign(update, emailTriageRuleSetTargetColumns(input.target));
  if (input.scopeLabelId !== undefined)
    update.scope_label_id = input.scopeLabelId;
  if (typeof input.enabled === "boolean") update.enabled = input.enabled;
  if (input.originalIntent !== undefined)
    update.original_intent = input.originalIntent.slice(0, 1000);
  const { data, error } = await db
    .from("email_triage_rule_sets")
    .update(update)
    .eq("user_id", userId)
    .eq("id", ruleSetId)
    .select("*")
    .single();
  if (error || !data)
    throw new Error(error?.message ?? "Triage rule set not found.");
  const row = data as EmailTriageRuleSetRow;
  if (input.groups) {
    const groups = normalizeEmailTriageRuleGroups(input.groups);
    const removed = await db
      .from("email_triage_rule_conditions")
      .delete()
      .eq("user_id", userId)
      .eq("rule_set_id", ruleSetId);
    if (removed.error) throw new Error(removed.error.message);
    const inserted = await db.from("email_triage_rule_conditions").insert(
      groups.flatMap((group, groupIndex) =>
        group.conditions.map((condition, conditionIndex) => ({
          user_id: userId,
          rule_set_id: ruleSetId,
          group_index: groupIndex,
          condition_index: conditionIndex,
          match_type: condition.matchType,
          match_value: normalizeRuleMatchValue(
            condition.matchType,
            condition.matchValue,
          ),
          negated: Boolean(condition.negated),
        })),
      ),
    );
    if (inserted.error) throw new Error(inserted.error.message);
    return { ...mapEmailTriageRuleSetRow(row), groups };
  }
  return mapEmailTriageRuleSetRow(row);
}
export async function deleteEmailTriageRuleSet(
  userId: string,
  ruleSetId: string,
  db: SupabaseLike = createSupabaseAdmin(),
) {
  const { error } = await db
    .from("email_triage_rule_sets")
    .delete()
    .eq("user_id", userId)
    .eq("id", ruleSetId);
  if (error) throw new Error(error.message);
}
export async function createEmailTriageRuleFromMessage(
  userId: string,
  messageId: string | null,
  input: EmailTriageRuleWriteInput,
  db: SupabaseLike = createSupabaseAdmin(),
): Promise<EmailTriageRuleSummary> {
  const message = messageId
    ? await getMessageForRule(userId, messageId, db)
    : null;
  const matchValue =
    input.matchValue?.trim() || matchValueForMessage(message, input.matchType);
  if (!matchValue) {
    throw new Error(
      `This message does not have a reliable ${input.matchType} identity.`,
    );
  }
  const target = normalizeEmailTriageRuleTarget(input);
  if (target.kind === "category")
    await assertActiveCustomCategory(userId, target.labelId, db);
  if (input.scopeLabelId)
    await assertActiveCustomCategory(userId, input.scopeLabelId, db);
  if (target.kind === "category" && target.workflowView) throw new Error("Category workflow overrides require a rule set.");
  if (target.kind === "exclude_workflow" || target.kind === "exclude_category") throw new Error("\"Never put in\" rules require a rule set.");
  const action = legacyActionForEmailTriageRuleTarget(target);

  const now = new Date().toISOString();
  const { data, error } = await db
    .from("email_triage_rules")
    .insert({
      user_id: userId,
      match_type: input.matchType,
      match_value: normalizeRuleMatchValue(input.matchType, matchValue),
      action,
      ...emailTriageRuleTargetColumns(target),
      scope_label_id: input.scopeLabelId ?? null,
      source: input.source ?? "user_explicit",
      enabled: true,
      created_from_message_id: messageId,
      expires_at: input.expiresAt ?? null,
      updated_at: now,
    })
    .select("*")
    .single();
  if (error || !data) {
    if (isDatabaseDuplicateError(error)) {
      throw new EmailTriageConflictError(
        "An identical triage rule already exists.",
      );
    }
    throw new Error(error?.message ?? "Could not create triage rule.");
  }

  return mapEmailTriageRuleRow(data as EmailTriageRuleRow);
}
export async function updateEmailTriageRule(
  userId: string,
  ruleId: string,
  input: Partial<{
    matchType: EmailTriageRuleMatchType;
    matchValue: string;
    target: EmailTriageRuleTarget;
    action: EmailTriageRuleAction;
    targetLabelId: string | null;
    scopeLabelId: string | null;
    enabled: boolean;
    expiresAt: string | null;
  }>,
  db: SupabaseLike = createSupabaseAdmin(),
): Promise<EmailTriageRuleSummary> {
  const update: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };
  if (input.matchType !== undefined) update.match_type = input.matchType;
  if (input.matchValue !== undefined) {
    if (!input.matchValue.trim())
      throw new Error("Rule condition must not be empty.");
    const matchType =
      input.matchType ??
      (await getEmailTriageRule(userId, ruleId, db)).matchType;
    update.match_value = normalizeRuleMatchValue(matchType, input.matchValue);
  }
  if (
    input.target !== undefined ||
    input.action !== undefined ||
    input.targetLabelId !== undefined
  ) {
    const target = normalizeEmailTriageRuleTarget(input);
    if (target.kind === "category")
      await assertActiveCustomCategory(userId, target.labelId, db);
    if (target.kind === "category" && target.workflowView) throw new Error("Category workflow overrides require a rule set.");
    if (target.kind === "exclude_workflow" || target.kind === "exclude_category") throw new Error("\"Never put in\" rules require a rule set.");
    update.action = legacyActionForEmailTriageRuleTarget(target);
    Object.assign(update, emailTriageRuleTargetColumns(target));
  }
  if (input.scopeLabelId !== undefined) {
    if (input.scopeLabelId)
      await assertActiveCustomCategory(userId, input.scopeLabelId, db);
    update.scope_label_id = input.scopeLabelId;
  }
  if (typeof input.enabled === "boolean") update.enabled = input.enabled;
  if (input.expiresAt !== undefined) update.expires_at = input.expiresAt;

  const { data, error } = await db
    .from("email_triage_rules")
    .update(update)
    .eq("user_id", userId)
    .eq("id", ruleId)
    .select("*")
    .single();
  if (error || !data) {
    if (isDatabaseDuplicateError(error)) {
      throw new EmailTriageConflictError(
        "An identical triage rule already exists.",
      );
    }
    throw new Error(error?.message ?? "Could not update triage rule.");
  }
  return mapEmailTriageRuleRow(data as EmailTriageRuleRow);
}
export async function deleteEmailTriageRule(
  userId: string,
  ruleId: string,
  db: SupabaseLike = createSupabaseAdmin(),
) {
  const { error } = await db
    .from("email_triage_rules")
    .delete()
    .eq("user_id", userId)
    .eq("id", ruleId);
  if (error) throw new Error(error.message);
}
/**
 * The Personal rule placement a message earns, if any. Reads only: triage
 * settlement persists the placement, its provenance and the match counters in
 * the same transaction as the rest of the Triage Decision.
 */
export type PersonalTriageRuleMatch = {
  matched: true;
  rule: EmailTriageRuleSummary;
  rules: EmailTriageRuleSummary[];
  matchedNotificationPatterns?: string[];
  claimedFields: EmailTriageUserLockedField[];
  neverSpam: boolean;
  /** The rule claims queue or disposition, so it settles where the message stands. */
  routesMail: boolean;
  /**
   * What "never put in" rules keep this message out of. Settlement moves the
   * message out of an excluded status after classification, and keeps excluded
   * categories off it. Status exclusions are empty once a rule settles the route.
   */
  exclusions: { views: ExcludableMailStatus[]; labelIds: string[] };
  /** Every rule that applied is a "never put in" rule, so classification still runs. */
  onlyExclusions: boolean;
  placement: {
    queue?: EmailTriageQueue;
    priority?: EmailTriagePriority;
    disposition?: EmailTriageDisposition;
    addLabelIds?: string[];
    reason: string;
    claimedFields: EmailTriageUserLockedField[];
    neverSpam: boolean;
    matchedRuleId: string | null;
    classifierSource: "user_rule" | "system_rule";
    evidence: Record<string, unknown>;
    ruleIds: string[];
    ruleSetIds: string[];
  };
};
/**
 * The saved rules that could place one message, already read: the rules that
 * match it, in the order they compete, and what scoping and dismissed categories
 * need. The placement decision reads nothing else.
 */
export type PersonalTriageRuleInputs = {
  /** Matching rules from mergePersonalTriageRuleCandidates, before category scopes apply. */
  candidates: EmailTriageRuleRow[];
  /** The message's current categories. A rule does not add one the user dismissed. */
  currentLabels: Pick<EmailLabelSummary, "id" | "assignmentState">[];
  /** Active customized categories the message belongs to. Read only when a candidate is scoped. */
  matchingScopeIds: ReadonlySet<string>;
};
export async function evaluatePersonalTriageRules(
  userId: string,
  message: EmailMessageTriageRow,
  db: SupabaseLike = createSupabaseAdmin(),
): Promise<{ matched: false } | PersonalTriageRuleMatch> {
  const inputs = await loadPersonalTriageRules(userId, message, db);
  return inputs ? decidePersonalTriageRulePlacement(message, inputs) : { matched: false };
}
/**
 * Reads the rules that could place a message: enabled single rules for the
 * identities it has, the rule sets whose groups match it, its categories and,
 * when a matching rule is scoped, the categories it belongs to. Returns
 * undefined when the message has no identity a single rule can match, as rule
 * sets are then not read either.
 */
async function loadPersonalTriageRules(
  userId: string,
  message: EmailMessageTriageRow,
  db: SupabaseLike,
): Promise<PersonalTriageRuleInputs | undefined> {
  const messageId = message.id;
  const matches = candidateRuleMatches(message);
  if (matches.length === 0) return undefined;

  const { data, error } = await db
    .from("email_triage_rules")
    .select("*, email_labels!email_triage_rules_target_label_fk(id,name)")
    .eq("user_id", userId)
    .eq("enabled", true)
    .in(
      "match_type",
      matches.map((match) => match.matchType),
    );
  if (error) throw new Error(error.message);

  const now = new Date();
  const currentLabels =
    (await hydrateEmailLabelsForMessages(userId, [messageId], db)).get(
      messageId,
    ) ?? [];
  const ruleSetCandidates = await matchingEmailTriageRuleSetRows(
    userId,
    message,
    db,
  );
  const candidates = mergePersonalTriageRuleCandidates(
    message,
    (data ?? []) as EmailTriageRuleRow[],
    ruleSetCandidates,
    now,
  );

  let matchingScopeIds: ReadonlySet<string> = new Set<string>();
  if (candidates.some((rule) => rule.scope_label_id)) {
    const labels = await listEmailLabels(userId, { status: "active" }, db);
    matchingScopeIds = await matchingCategoryScopeIds(
      userId,
      message,
      labels,
      currentLabels,
      db,
    );
  }
  return { candidates, currentLabels, matchingScopeIds };
}
/**
 * Folds single rules into the rule sets that matched, as rules compete in one
 * list. Keeps a single rule only while it is unexpired, its condition matches
 * the message and no matching rule set already represents it, then sorts every
 * candidate into competition order: scoped, more specific, more conditions,
 * then newer first.
 */
export function mergePersonalTriageRuleCandidates(
  message: EmailMessageTriageRow,
  singleRules: EmailTriageRuleRow[],
  ruleSetCandidates: EmailTriageRuleRow[],
  now: Date = new Date(),
): EmailTriageRuleRow[] {
  const matches = candidateRuleMatches(message);
  const legacyCandidates = singleRules
    .filter(
      (rule) =>
        !rule.expires_at || new Date(rule.expires_at).getTime() > now.getTime(),
    )
    .filter((rule) =>
      matches.some((match) => ruleMatchesMessageValue(rule, match)),
    );
  const representedLegacyRuleIds = new Set(
    ruleSetCandidates.flatMap((rule) =>
      rule.legacy_rule_id ? [rule.legacy_rule_id] : [],
    ),
  );
  return [
    ...legacyCandidates.filter(
      (rule) => !representedLegacyRuleIds.has(rule.id),
    ),
    ...ruleSetCandidates,
  ].sort(compareEmailTriageRules);
}
/**
 * The placement a message earns from rules that are already loaded. Pure: it
 * reads no database, so the competition between rules is testable on its own.
 */
export function decidePersonalTriageRulePlacement(
  message: EmailMessageTriageRow,
  inputs: PersonalTriageRuleInputs,
): { matched: false } | PersonalTriageRuleMatch {
  const { currentLabels, matchingScopeIds } = inputs;
  const candidates = inputs.candidates.filter(
    (rule) => !rule.scope_label_id || matchingScopeIds.has(rule.scope_label_id),
  );

  if (candidates.length === 0) return { matched: false };

  const targets = candidates.map((rule) => ({
    rule,
    target: emailTriageRuleTargetForRow(rule),
  }));
  const neverSpamRule = targets.find(
    (candidate) =>
      candidate.target.kind === "protection" &&
      candidate.target.protection === "never_spam",
  );
  // Rules compete in their sorted order (scoped, more specific, then newer
  // first). A "never put in" rule that sorts ahead of a rule moving mail into the
  // same status or category wins over it; one that sorts behind it loses.
  const excludedViews = new Set<ExcludableMailStatus>();
  const exclusionRules: typeof targets = [];
  let workflowRule: (typeof targets)[number] | undefined;
  for (const candidate of targets) {
    if (workflowRule) break;
    const target = candidate.target;
    if (target.kind === "exclude_workflow") {
      excludedViews.add(target.view);
      exclusionRules.push(candidate);
      continue;
    }
    // A category rule has an additive effect even when its workflow effect loses.
    // Project its optional override into the same ordered workflow competition.
    const view = target.kind === "workflow" ? target.view : target.kind === "category" ? target.workflowView : undefined;
    if (!view) continue;
    if (view === "spam" && neverSpamRule) continue;
    if (isExcludableMailStatus(view) && excludedViews.has(view)) continue;
    workflowRule = { ...candidate, target: { kind: "workflow" as const, view } };
  }
  const workflowCandidates = targets.flatMap((candidate) => {
    if (candidate.target.kind === "workflow") return [candidate];
    if (candidate.target.kind === "category" && candidate.target.workflowView) {
      return [{ ...candidate, target: { kind: "workflow" as const, view: candidate.target.workflowView } }];
    }
    return [];
  });
  const priorityRule = targets.find(
    (candidate) => candidate.target.kind === "priority",
  );
  const dismissedIds = new Set(
    currentLabels
      .filter((label) => label.assignmentState === "dismissed")
      .map((label) => label.id),
  );
  const decidedLabels = new Set<string>();
  const excludedLabelIds: string[] = [];
  const categoryRules: typeof targets = [];
  for (const candidate of targets) {
    const target = candidate.target;
    if (target.kind !== "category" && target.kind !== "exclude_category") continue;
    if (decidedLabels.has(target.labelId)) continue;
    decidedLabels.add(target.labelId);
    if (target.kind === "exclude_category") {
      excludedLabelIds.push(target.labelId);
      exclusionRules.push(candidate);
    } else {
      categoryRules.push(candidate);
    }
  }
  const categoryIds = categoryRules.flatMap(({ target }) =>
    target.kind === "category" && !dismissedIds.has(target.labelId)
      ? [target.labelId]
      : [],
  );
  // Once a rule settles the route, "never put in" rules for statuses have nothing left to do.
  const statusExclusions = workflowRule ? [] : Array.from(excludedViews);

  const applied = [
    ...categoryRules.filter(
      ({ target }) =>
        target.kind === "category" && categoryIds.includes(target.labelId),
    ),
    workflowRule,
    priorityRule,
    neverSpamRule,
    ...exclusionRules.filter(({ target }) => target.kind === "exclude_category" || statusExclusions.length > 0),
  ].filter(
    (
      candidate,
    ): candidate is {
      rule: EmailTriageRuleRow;
      target: EmailTriageRuleTarget;
    } => Boolean(candidate),
  ).filter((candidate, index, all) => all.findIndex((other) => other.rule.id === candidate.rule.id) === index);
  const patch = composeEmailTriageRulePatch({
    categoryIds,
    workflowTarget: workflowRule?.target,
    priorityTarget: priorityRule?.target,
    neverSpam: Boolean(neverSpamRule),
    message,
  });
  const claimedFields = emailTriageRuleClaimedFields({
    workflowTarget: workflowRule?.target,
    priorityTarget: priorityRule?.target,
  });
  const primary = workflowRule ?? priorityRule ?? neverSpamRule ?? applied[0];
  if (!primary) return { matched: false };
  // Rule-set IDs are not valid email_triage_rules foreign keys. Keep the linked
  // legacy rule only when it exists; rule-set provenance stays in the evidence.
  const persistedMatchedRuleId = primary.rule.rule_set_id
    ? (primary.rule.legacy_rule_id ?? null)
    : primary.rule.id;
  const neverSpam = Boolean(neverSpamRule);
  const exclusions = { views: statusExclusions, labelIds: excludedLabelIds };
  const onlyExclusions = applied.every((candidate) =>
    candidate.target.kind === "exclude_workflow" || candidate.target.kind === "exclude_category");

  return {
    matched: true,
    rule: mapEmailTriageRuleRow(primary.rule),
    matchedNotificationPatterns: workflowRule?.rule.matched_notification_patterns,
    rules: applied.map((candidate) => mapEmailTriageRuleRow(candidate.rule)),
    claimedFields,
    neverSpam,
    routesMail: claimedFields.some((field) => field === "queue" || field === "disposition"),
    exclusions,
    onlyExclusions,
    placement: {
      ...(patch.queue ? { queue: patch.queue } : {}),
      ...(patch.priority ? { priority: patch.priority } : {}),
      ...(patch.disposition ? { disposition: patch.disposition } : {}),
      ...(patch.addLabelIds?.length ? { addLabelIds: patch.addLabelIds } : {}),
      reason: patch.reason ?? "Applied saved user triage rules.",
      claimedFields,
      neverSpam,
      matchedRuleId: persistedMatchedRuleId,
      classifierSource: primary.rule.source === "system" ? "system_rule" : "user_rule",
      evidence: {
        matchedRuleIds: candidates.map((candidate) => candidate.id),
        appliedRuleIds: applied.map((candidate) => candidate.rule.id),
        claimedFields,
        neverSpam,
        ...(exclusions.views.length || exclusions.labelIds.length ? { exclusions } : {}),
        conflicts: emailTriageRuleRuntimeConflicts([...targets.filter((candidate) => candidate.target.kind !== "workflow"), ...workflowCandidates], [...applied, ...(workflowRule ? [workflowRule] : [])]),
      },
      ruleIds: candidates.filter((candidate) => !candidate.rule_set_id).map((candidate) => candidate.id),
      ruleSetIds: candidates.filter((candidate) => candidate.rule_set_id).map((candidate) => candidate.id),
    },
  };
}
export async function previewEmailTriageRuleRecentMatches(
  userId: string,
  input: {
    ruleId?: string;
    matchType?: EmailTriageRuleMatchType;
    matchValue?: string;
    scopeLabelId?: string;
  },
  db: SupabaseLike = createSupabaseAdmin(),
): Promise<EmailTriageRuleRecentPreview> {
  let rule: Pick<
    EmailTriageRuleRow,
    "match_type" | "match_value" | "scope_label_id"
  >;
  if (input.ruleId) {
    const row = await getEmailTriageRuleRow(userId, input.ruleId, db);
    rule = row;
  } else {
    if (!input.matchType || !input.matchValue?.trim())
      throw new Error("A rule or structured condition is required.");
    rule = {
      match_type: input.matchType,
      match_value: normalizeRuleMatchValue(input.matchType, input.matchValue),
      scope_label_id: input.scopeLabelId ?? null,
    };
  }

  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await db
    .from("email_messages")
    .select("*")
    .eq("user_id", userId)
    .gte("received_at", since)
    .neq("triage_disposition", "system_hidden")
    .neq("triage_disposition", "trash")
    .order("received_at", { ascending: false })
    .limit(100);
  if (error) throw new Error(error.message);

  const rows = (data ?? []) as EmailMessageTriageRow[];
  const labels = rule.scope_label_id
    ? await listEmailLabels(userId, { status: "active" }, db)
    : [];
  const assignments = rule.scope_label_id
    ? await hydrateEmailLabelsForMessages(
        userId,
        rows.map((message) => message.id),
        db,
      )
    : new Map<string, EmailLabelSummary[]>();
  const messageIds = (
    await Promise.all(
      rows.map(async (message) => {
        if (
          !candidateRuleMatches(message).some((match) =>
            ruleMatchesMessageValue(rule, match),
          )
        )
          return null;
        if (rule.scope_label_id) {
          const scopes = await matchingCategoryScopeIds(
            userId,
            message,
            labels,
            assignments.get(message.id) ?? [],
            db,
          );
          if (!scopes.has(rule.scope_label_id)) return null;
        }
        return message.id;
      }),
    )
  ).filter((messageId): messageId is string => Boolean(messageId));
  return {
    scanned: rows.length,
    matched: messageIds.length,
    messageIds,
    boundedTo: { days: 30, messages: 100 },
  };
}
export async function previewEmailTriageRuleSetRecentMatches(
  userId: string,
  input: {
    ruleSetId?: string;
    groups?: EmailTriageRuleConditionGroup[];
    scopeLabelId?: string;
    semanticCandidatesOnly?: boolean;
  },
  db: SupabaseLike = createSupabaseAdmin(),
): Promise<EmailTriageRuleRecentPreview> {
  let groups: EmailTriageRuleConditionGroup[];
  let scopeLabelId = input.scopeLabelId;
  let target: EmailTriageRuleTarget = { kind: "workflow", view: "important" };
  if (input.ruleSetId) {
    const row = await getEmailTriageRuleSetRow(userId, input.ruleSetId, db);
    const ruleSet = mapEmailTriageRuleSetRow(row);
    groups = normalizeEmailTriageRuleGroups(ruleSet.groups);
    scopeLabelId = ruleSet.scopeLabelId;
    target = ruleSet.target;
  } else {
    groups = normalizeEmailTriageRuleGroups(input.groups ?? []);
  }
  if (scopeLabelId) await assertActiveCustomCategory(userId, scopeLabelId, db);

  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const labels = scopeLabelId
    ? await listEmailLabels(userId, { status: "active" }, db)
    : [];
  const messageIds: string[] = [];
  const pageSize = 1000;
  let scanned = 0;
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await db
      .from("email_messages")
      .select("*")
      .eq("user_id", userId)
      .gte("received_at", since)
      .neq("triage_disposition", "system_hidden")
      .neq("triage_disposition", "trash")
      .order("received_at", { ascending: false })
      .range(from, from + pageSize - 1);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as EmailMessageTriageRow[];
    scanned += rows.length;
    const assignments = scopeLabelId
      ? await hydrateEmailLabelsForMessages(
          userId,
          rows.map((message) => message.id),
          db,
        )
      : new Map<string, EmailLabelSummary[]>();
    for (const message of rows) {
      const candidateGroups = input.semanticCandidatesOnly ? groups.map(group => ({ conditions: group.conditions.filter(condition => condition.matchType !== "semantic_matches") })) : groups;
      const matches = await matchingRuleGroups(userId, message, [{ id: "preview", groups: candidateGroups, target }], db);
      const matched = matches.size > 0;
      if (!matched) continue;
      if (scopeLabelId && !input.semanticCandidatesOnly) {
        const scopes = await matchingCategoryScopeIds(
          userId,
          message,
          labels,
          assignments.get(message.id) ?? [],
          db,
        );
        if (!scopes.has(scopeLabelId)) continue;
      }
      messageIds.push(message.id);
    }
    if (rows.length < pageSize) break;
  }
  return {
    scanned,
    matched: messageIds.length,
    messageIds,
    boundedTo: { days: 30 },
  };
}
function previewMessageColumns(groups: EmailTriageRuleConditionGroup[]) {
  const fields = new Set(["id"]);
  const fieldsByType: Record<EmailTriageRuleMatchType, string[]> = {
    exact_sender: ["sender", "normalized_from_email"],
    authenticated_sender: ["sender", "normalized_from_email", "dkim_domain", "spf_result", "dmarc_result"],
    authenticated_domain: ["normalized_from_email", "dkim_domain", "return_path", "spf_result", "dmarc_result"],
    list_id: ["list_id"],
    subject_contains: ["subject"],
    semantic_matches: ["sender", "subject", "text_body", "html_body"],
    text_contains: ["subject", "text_body", "html_body"],
    sender_domain: ["sender", "normalized_from_email"],
    recipient: ["recipients", "cc"],
    account: ["account_id"],
    sender_name_contains: ["sender"],
    has_attachment: ["attachment_summaries"],
    notification_pattern: ["sender", "subject", "text_body", "html_body", "account_id", "dmarc_result", "direction", "attachment_summaries"],
  };
  for (const group of groups) for (const condition of group.conditions) {
    for (const field of fieldsByType[condition.matchType]) fields.add(field);
  }
  return [...fields].join(",");
}
const previewExampleLimit = 30;
async function previewExamples(userId: string, ids: string[], db: SupabaseLike) {
  if (!ids.length) return [];
  // Keep the full mailbox scan narrow. Only fetch headers for the bounded sample.
  const { data, error } = await db.from("email_messages")
    .select("id,sender,subject,received_at")
    .eq("user_id", userId)
    .in("id", ids.slice(0, previewExampleLimit))
    .neq("triage_disposition", "system_hidden")
    .neq("triage_disposition", "trash")
    .order("received_at", { ascending: false });
  if (error) throw new Error(error.message);
  return ((data ?? []) as Pick<EmailMessageTriageRow, "id" | "sender" | "subject" | "received_at">[])
    .map(({ id, sender, subject, received_at }) => ({ id, sender, subject, receivedAt: received_at ?? undefined }));
}
export async function startEmailTriageRuleSetRecentPreview(
  userId: string,
  input: { groups: EmailTriageRuleConditionGroup[]; scopeLabelId?: string; target?: EmailTriageRuleTarget },
  db: SupabaseLike = createSupabaseAdmin(),
): Promise<EmailTriageRulePreviewRun> {
  const groups = normalizeEmailTriageRuleGroups(input.groups);
  if (input.scopeLabelId)
    await assertActiveCustomCategory(userId, input.scopeLabelId, db);
  const messageIds: string[] = [];
  const semanticPreview = hasSemanticRuleGroups(groups);
  if (semanticPreview && input.target) {
    assertSemanticRuleTarget(groups, input.target);
    if (input.target.kind === "category" || input.target.kind === "exclude_category")
      await assertActiveCustomCategory(userId, input.target.labelId, db);
  }
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const pageSize = semanticPreview ? 100 : 1000;
  scan: for (let from = 0; ; from += pageSize) {
    const { data, error } = await db
      .from("email_messages")
      .select(previewMessageColumns(groups))
      .eq("user_id", userId)
      .gte("received_at", since)
      .neq("triage_disposition", "system_hidden")
      .neq("triage_disposition", "trash")
      .order("received_at", { ascending: false })
      .range(from, from + pageSize - 1)
      .returns<EmailMessageTriageRow[]>();
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as EmailMessageTriageRow[];
    for (const message of rows) {
      if (
        groups.some((group) =>
          group.conditions.every((condition) =>
            condition.matchType === "semantic_matches" || conditionMatchesMessage(message, condition)),
        )
      ) {
        messageIds.push(message.id);
        if (semanticPreview && messageIds.length >= 30) break scan;
      }
    }
    if (rows.length < pageSize) break;
  }
  const now = new Date().toISOString();
  const needsEvaluation = Boolean(input.scopeLabelId) || hasSemanticRuleGroups(groups);
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const { data: inserted, error: insertError } = await db
    .from("email_triage_rule_preview_runs")
    .insert({
      user_id: userId,
      // Keep the destination with the JSON draft for asynchronous evaluation. Older runs lack it.
      groups: semanticPreview && input.target ? groups.map(group => ({ ...group, previewTarget: input.target })) : groups,
      scope_label_id: input.scopeLabelId ?? null,
      status: needsEvaluation && messageIds.length ? "pending" : "succeeded",
      total: messageIds.length,
      completed: needsEvaluation ? 0 : messageIds.length,
      matched: needsEvaluation ? 0 : messageIds.length,
      failed: 0,
      expires_at: expiresAt,
      updated_at: now,
    })
    .select("*")
    .single();
  if (insertError || !inserted)
    throw new Error(insertError?.message ?? "Could not start rule preview.");
  if (needsEvaluation && messageIds.length) {
    for (let from = 0; from < messageIds.length; from += 500) {
      const { error } = await db.from("email_triage_rule_preview_items").insert(
        messageIds.slice(from, from + 500).map((messageId) => ({
          run_id: (inserted as EmailTriageRulePreviewRunRow).id,
          user_id: userId,
          message_id: messageId,
          status: "pending",
          updated_at: now,
        })),
      );
      if (error) throw new Error(error.message);
    }
  }
  const preview = mapEmailTriageRulePreviewRun(inserted as EmailTriageRulePreviewRunRow);
  if (!needsEvaluation) preview.examples = await previewExamples(userId, messageIds, db);
  return preview;
}
export async function getEmailTriageRuleSetRecentPreview(
  userId: string,
  previewId: string,
  db: SupabaseLike = createSupabaseAdmin(),
): Promise<EmailTriageRulePreviewRun> {
  const { data, error } = await db
    .from("email_triage_rule_preview_runs")
    .select("*")
    .eq("id", previewId)
    .eq("user_id", userId)
    .single();
  if (error || !data)
    throw new Error(error?.message ?? "Rule preview not found.");
  const run = data as EmailTriageRulePreviewRunRow;
  if (
    (run.status === "pending" || run.status === "running") &&
    new Date(run.expires_at).getTime() <= Date.now()
  ) {
    const { error: updateError } = await db
      .from("email_triage_rule_preview_runs")
      .update({
        status: "failed",
        updated_at: new Date().toISOString(),
      })
      .eq("id", previewId)
      .eq("user_id", userId);
    if (updateError) throw new Error(updateError.message);
    run.status = "failed";
  }
  const preview = mapEmailTriageRulePreviewRun(run);
  if (run.status === "succeeded" && run.matched && (run.scope_label_id || hasSemanticRuleGroups(run.groups))) {
    const { data: items, error: itemsError } = await db.from("email_triage_rule_preview_items")
      .select("message_id").eq("user_id", userId).eq("run_id", previewId)
      .eq("matched", true).eq("status", "succeeded")
      .order("created_at").order("id").limit(previewExampleLimit);
    if (itemsError) throw new Error(itemsError.message);
    const ids = ((items ?? []) as Array<{ message_id: string }>).map(item => item.message_id);
    preview.examples = await previewExamples(userId, ids, db);
  }
  return preview;
}
function mapEmailTriageRulePreviewRun(
  row: EmailTriageRulePreviewRunRow,
): EmailTriageRulePreviewRun {
  return {
    id: row.id,
    status: row.status,
    total: row.total,
    completed: row.completed,
    matched: row.matched,
    failed: row.failed,
  };
}
export async function enqueueEmailTriageRuleSetRecentJobs(
  userId: string,
  ruleSetId: string,
  db: SupabaseLike = createSupabaseAdmin(),
) {
  const row = await getEmailTriageRuleSetRow(userId, ruleSetId, db);
  if (!row.enabled)
    throw new Error("Enable this rule before applying it to recent mail.");
  const preview = await previewEmailTriageRuleSetRecentMatches(
    userId,
    { ruleSetId, semanticCandidatesOnly: hasSemanticRuleGroups(mapEmailTriageRuleSetRow(row).groups) },
    db,
  );
  if (preview.messageIds.length === 0) return { ...preview, enqueued: 0 };

  const existing = new Set<string>();
  const existingPageSize = 1000;
  for (let from = 0; ; from += existingPageSize) {
    const { data: openJobs, error: openJobsError } = await db
      .from("email_triage_rule_jobs")
      .select("message_id")
      .eq("user_id", userId)
      .eq("rule_set_id", ruleSetId)
      .in("status", ["pending", "running", "failed"])
      .range(from, from + existingPageSize - 1);
    if (openJobsError) throw new Error(openJobsError.message);
    const page = (openJobs ?? []) as Array<{ message_id: string }>;
    for (const job of page) existing.add(job.message_id);
    if (page.length < existingPageSize) break;
  }
  const rows = preview.messageIds
    .filter((messageId) => !existing.has(messageId))
    .map((messageId) => ({
      user_id: userId,
      rule_id: null,
      rule_set_id: ruleSetId,
      message_id: messageId,
      status: "pending",
    }));
  const insertBatchSize = 500;
  for (let from = 0; from < rows.length; from += insertBatchSize) {
    const { error } = await db
      .from("email_triage_rule_jobs")
      .insert(rows.slice(from, from + insertBatchSize));
    if (error) throw new Error(error.message);
  }
  return { ...preview, enqueued: rows.length };
}
export async function getEmailTriageRuleSetRecentJobProgress(
  userId: string,
  ruleSetId: string,
  db: SupabaseLike = createSupabaseAdmin(),
) {
  await getEmailTriageRuleSetRow(userId, ruleSetId, db);
  const jobs: Array<{ status: EmailTriageRuleJobRow["status"] }> = [];
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await db
      .from("email_triage_rule_jobs")
      .select("status")
      .eq("user_id", userId)
      .eq("rule_set_id", ruleSetId)
      .order("created_at", { ascending: false })
      .range(from, from + pageSize - 1);
    if (error) throw new Error(error.message);
    const page = (data ?? []) as Array<{
      status: EmailTriageRuleJobRow["status"];
    }>;
    jobs.push(...page);
    if (page.length < pageSize) break;
  }
  const counts = {
    pending: 0,
    running: 0,
    succeeded: 0,
    failed: 0,
    deadLetter: 0,
  };
  for (const job of jobs) {
    if (job.status === "dead_letter") counts.deadLetter += 1;
    else counts[job.status] += 1;
  }
  return { total: jobs.length, ...counts };
}
export async function enqueueEmailTriageRuleRecentJobs(
  userId: string,
  ruleId: string,
  db: SupabaseLike = createSupabaseAdmin(),
) {
  const rule = await getEmailTriageRuleRow(userId, ruleId, db);
  if (!rule.enabled)
    throw new Error("Enable this rule before applying it to recent mail.");
  const preview = await previewEmailTriageRuleRecentMatches(
    userId,
    { ruleId },
    db,
  );
  if (preview.messageIds.length === 0) return { ...preview, enqueued: 0 };

  const { data: openJobs, error: openJobsError } = await db
    .from("email_triage_rule_jobs")
    .select("message_id")
    .eq("user_id", userId)
    .eq("rule_id", ruleId)
    .in("status", ["pending", "running", "failed"]);
  if (openJobsError) throw new Error(openJobsError.message);
  const existing = new Set(
    ((openJobs ?? []) as Array<{ message_id: string }>).map(
      (job) => job.message_id,
    ),
  );
  const rows = preview.messageIds
    .filter((messageId) => !existing.has(messageId))
    .map((messageId) => ({
      user_id: userId,
      rule_id: ruleId,
      message_id: messageId,
      status: "pending",
    }));
  if (rows.length > 0) {
    const { error } = await db.from("email_triage_rule_jobs").insert(rows);
    if (error) throw new Error(error.message);
  }
  return { ...preview, enqueued: rows.length };
}
export async function getEmailTriageRuleRecentJobProgress(
  userId: string,
  ruleId: string,
  db: SupabaseLike = createSupabaseAdmin(),
) {
  await getEmailTriageRuleRow(userId, ruleId, db);
  const { data, error } = await db
    .from("email_triage_rule_jobs")
    .select("status")
    .eq("user_id", userId)
    .eq("rule_id", ruleId)
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) throw new Error(error.message);
  const counts = {
    pending: 0,
    running: 0,
    succeeded: 0,
    failed: 0,
    deadLetter: 0,
  };
  for (const job of (data ?? []) as Array<{
    status: EmailTriageRuleJobRow["status"];
  }>) {
    if (job.status === "dead_letter") counts.deadLetter += 1;
    else counts[job.status] += 1;
  }
  return { total: (data ?? []).length, ...counts };
}
async function getEmailTriageRuleRow(
  userId: string,
  ruleId: string,
  db: SupabaseLike,
) {
  const { data, error } = await db
    .from("email_triage_rules")
    .select("*")
    .eq("user_id", userId)
    .eq("id", ruleId)
    .single();
  if (error || !data)
    throw new Error(error?.message ?? "Triage rule not found.");
  return data as EmailTriageRuleRow;
}
async function getEmailTriageRuleSetRow(
  userId: string,
  ruleSetId: string,
  db: SupabaseLike,
) {
  const { data, error } = await db
    .from("email_triage_rule_sets")
    .select(
      "*, email_triage_rule_conditions(group_index,condition_index,match_type,match_value,negated)",
    )
    .eq("user_id", userId)
    .eq("id", ruleSetId)
    .single();
  if (error || !data)
    throw new Error(error?.message ?? "Triage rule set not found.");
  return data as EmailTriageRuleSetRow;
}
export async function recordEmailSenderSignal(
  userId: string,
  messageId: string,
  signal: "spam" | "not_spam" | "done" | "reply_sent" | "work_created",
  db: SupabaseLike = createSupabaseAdmin(),
) {
  const message = await getMessageForRule(userId, messageId, db);
  const identityValue =
    message.normalized_from_email || normalizeAddress(message.sender);
  if (!identityValue) return;

  const column =
    signal === "spam"
      ? "spam_marks"
      : signal === "not_spam"
        ? "not_spam_marks"
        : signal === "done"
          ? "done_count"
          : signal === "reply_sent"
            ? "replies_sent"
            : "work_created";
  const until =
    signal === "not_spam" && hasAuthenticatedSender(message)
      ? new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString()
      : undefined;
  const { data: existing } = await db
    .from("email_sender_profiles")
    .select("*")
    .eq("user_id", userId)
    .eq("identity_type", "sender")
    .eq("identity_value", identityValue)
    .maybeSingle();

  const current = existing as Record<string, unknown> | null;
  await db.from("email_sender_profiles").upsert(
    {
      user_id: userId,
      identity_type: "sender",
      identity_value: identityValue,
      [column]: Number(current?.[column] ?? 0) + 1,
      protected_from_model_spam_until:
        until ?? current?.protected_from_model_spam_until ?? null,
      last_seen_at: message.received_at,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id,identity_type,identity_value" },
  );
}
export async function disableSpamRulesForMessage(
  userId: string,
  messageId: string,
  db: SupabaseLike = createSupabaseAdmin(),
) {
  const message = await getMessageForRule(userId, messageId, db);
  const matches = candidateRuleMatches(message);
  if (matches.length === 0) return;

  const now = new Date().toISOString();
  for (const match of matches) {
    await db
      .from("email_triage_rules")
      .update({ enabled: false, updated_at: now })
      .eq("user_id", userId)
      .eq("enabled", true)
      .eq("action", "always_spam")
      .eq("match_type", match.matchType)
      .eq("match_value", match.matchValue);
  }
}
function mapEmailTriageRuleRow(
  row: EmailTriageRuleRow,
): EmailTriageRuleSummary {
  return {
    id: row.id,
    matchType: row.match_type,
    matchValue: row.match_value,
    action: row.action,
    target: emailTriageRuleTargetForRow(row),
    ...(row.target_label_id ? { targetLabelId: row.target_label_id } : {}),
    ...(row.email_labels?.name
      ? { targetLabelName: row.email_labels.name }
      : {}),
    ...(row.scope_label_id ? { scopeLabelId: row.scope_label_id } : {}),
    source: row.source,
    enabled: row.enabled,
    ...(row.created_from_message_id
      ? { createdFromMessageId: row.created_from_message_id }
      : {}),
    ...(row.expires_at ? { expiresAt: row.expires_at } : {}),
    matchCount: row.match_count ?? 0,
    ...(row.last_matched_at ? { lastMatchedAt: row.last_matched_at } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
function mapEmailTriageRuleSetRow(
  row: EmailTriageRuleSetRow,
): EmailTriageRuleSet {
  const groups = new Map<number, EmailTriageRuleCondition[]>();
  for (const condition of row.email_triage_rule_conditions ?? []) {
    const current = groups.get(condition.group_index) ?? [];
    current.push({
      matchType: condition.match_type,
      matchValue: condition.match_value,
      ...(condition.negated ? { negated: true } : {}),
    });
    groups.set(condition.group_index, current);
  }
  return {
    id: row.id,
    target: emailTriageRuleTargetForRow(row),
    groups: Array.from(groups.entries())
      .sort(([left], [right]) => left - right)
      .map(([, conditions]) => ({ conditions })),
    ...(row.scope_label_id ? { scopeLabelId: row.scope_label_id } : {}),
    ...(row.legacy_rule_id ? { legacyRuleId: row.legacy_rule_id } : {}),
    source: row.source,
    enabled: row.enabled,
    ...(row.original_intent ? { originalIntent: row.original_intent } : {}),
    matchCount: row.match_count ?? 0,
    ...(row.last_matched_at ? { lastMatchedAt: row.last_matched_at } : {}),
    ...(row.created_at ? { createdAt: row.created_at } : {}),
    ...(row.updated_at ? { updatedAt: row.updated_at } : {}),
  };
}
function assertMailboxNotificationRule(groups: EmailTriageRuleConditionGroup[], target: EmailTriageRuleTarget) {
  if (!groups.some(group => group.conditions.some(condition => condition.matchType === "notification_pattern"))) return;
  if (target.kind !== "workflow" || target.view !== "fyi" || groups.some(group =>
    !group.conditions.some(condition => condition.matchType === "notification_pattern" && !condition.negated) ||
    !group.conditions.some(condition => condition.matchType === "account" && !condition.negated) ||
    !group.conditions.some(condition => condition.matchType === "exact_sender" && !condition.negated) ||
    group.conditions.some(condition => condition.matchType === "semantic_matches")
  )) throw new Error("Notification rules require a specific mailbox, sender and pattern, and route to FYI.");
}
export function normalizeEmailTriageRuleGroups(
  groups: EmailTriageRuleConditionGroup[],
) {
  if (!Array.isArray(groups) || groups.length < 1 || groups.length > 3) {
    throw new Error("A rule needs one to three OR groups.");
  }
  return groups.map((group) => {
    if (
      !Array.isArray(group.conditions) ||
      group.conditions.length < 1 ||
      group.conditions.length > 4
    ) {
      throw new Error("Each AND group needs one to four conditions.");
    }
    if (group.conditions.every((condition) => condition.negated)) {
      throw new Error("Each AND group needs at least one condition that is not an exception.");
    }
    return {
      conditions: group.conditions.map((condition) => {
        if (!condition.matchValue?.trim())
          throw new Error("Rule condition must not be empty.");
        if (condition.negated && condition.matchType === "semantic_matches")
          throw new Error("A meaning condition can't be an exception.");
        return {
          matchType: condition.matchType,
          matchValue: normalizeRuleMatchValue(
            condition.matchType,
            condition.matchValue,
          ),
          ...(condition.negated ? { negated: true } : {}),
        };
      }),
    };
  });
}
function emailTriageRuleTargetForRow(
  row: Pick<
    EmailTriageRuleRow,
    | "target_kind"
    | "target_workflow_view"
    | "target_label_id"
    | "target_priority"
    | "target_protection"
  > & { action?: EmailTriageRuleAction; category_workflow_view?: MailStatus | null },
): EmailTriageRuleTarget {
  if (row.target_kind === "workflow" && row.target_workflow_view) {
    return { kind: "workflow", view: row.target_workflow_view };
  }
  if (row.target_kind === "category" && row.target_label_id) {
    return { kind: "category", labelId: row.target_label_id, ...(row.category_workflow_view ? { workflowView: row.category_workflow_view } : {}) };
  }
  if (row.target_kind === "priority" && row.target_priority) {
    return { kind: "priority", priority: row.target_priority };
  }
  if (row.target_kind === "protection") {
    return { kind: "protection", protection: "never_spam" };
  }
  if (row.target_kind === "exclude_workflow" && isExcludableMailStatus(row.target_workflow_view)) {
    return { kind: "exclude_workflow", view: row.target_workflow_view };
  }
  if (row.target_kind === "exclude_category" && row.target_label_id) {
    return { kind: "exclude_category", labelId: row.target_label_id };
  }

  if (row.action === "assign_category" && row.target_label_id)
    return { kind: "category", labelId: row.target_label_id };
  if (row.action === "priority_sender")
    return { kind: "priority", priority: row.target_priority ?? "high" };
  if (row.action === "never_spam")
    return { kind: "protection", protection: "never_spam" };
  return {
    kind: "workflow",
    view: mailStatusForLegacyRuleAction(row.action ?? "always_fyi"),
  };
}
function mailStatusForLegacyRuleAction(
  action: EmailTriageRuleAction,
): MailStatus {
  if (action === "mark_suggestions") return "suggestions";
  if (action === "mark_important") return "important";
  if (action === "mark_waiting") return "waiting";
  if (action === "auto_archive") return "done";
  if (action === "always_spam") return "spam";
  if (action === "always_trash") return "trash";
  return "fyi";
}
function legacyActionForEmailTriageRuleTarget(
  target: EmailTriageRuleTarget,
): EmailTriageRuleAction {
  // Exclusions have no legacy action; the row's target_kind carries them.
  if (target.kind === "category" || target.kind === "exclude_category") return "assign_category";
  if (target.kind === "priority") return "priority_sender";
  if (target.kind === "protection") return "never_spam";
  if (target.view === "suggestions") return "mark_suggestions";
  if (target.view === "important") return "mark_important";
  if (target.view === "waiting") return "mark_waiting";
  if (target.view === "done") return "auto_archive";
  if (target.view === "spam") return "always_spam";
  if (target.view === "trash") return "always_trash";
  return "always_fyi";
}
function normalizeEmailTriageRuleTarget(input: {
  target?: EmailTriageRuleTarget;
  action?: EmailTriageRuleAction;
  targetLabelId?: string | null;
}): EmailTriageRuleTarget {
  if (input.target) return input.target;
  if (!input.action) throw new Error("A triage rule target is required.");
  if (input.action === "assign_category") {
    if (!input.targetLabelId)
      throw new Error("Category rules require a target label.");
    return { kind: "category", labelId: input.targetLabelId };
  }
  return emailTriageRuleTargetForRow({
    action: input.action,
    target_label_id: input.targetLabelId,
  });
}
function emailTriageRuleTargetColumns(target: EmailTriageRuleTarget) {
  return {
    target_kind: target.kind,
    target_workflow_view: target.kind === "workflow" || target.kind === "exclude_workflow" ? target.view : null,
    target_label_id: target.kind === "category" || target.kind === "exclude_category" ? target.labelId : null,
    target_priority: target.kind === "priority" ? target.priority : null,
    target_protection: target.kind === "protection" ? target.protection : null,
  };
}
function emailTriageRuleSetTargetColumns(target: EmailTriageRuleTarget) {
  return {
    ...emailTriageRuleTargetColumns(target),
    category_workflow_view: target.kind === "category" ? target.workflowView ?? null : null,
  };
}
async function matchingCategoryScopeIds(
  userId: string,
  message: EmailMessageTriageRow,
  labels: EmailLabelSummary[],
  currentAssignments: EmailLabelSummary[],
  db: SupabaseLike,
) {
  const activeCustomLabels = labels.filter(
    (label) => label.kind === "custom" && label.status === "active",
  );
  const activeById = new Map(
    activeCustomLabels.map((label) => [label.id, label]),
  );
  const matching = new Set(
    currentAssignments
      .filter(
        (label) =>
          label.assignmentState === "applied" && activeById.has(label.id),
      )
      .map((label) => label.id),
  );
  const confirmedSlugs = await resolveConfirmedEmailLabelMatches(
    userId,
    activeCustomLabels,
    currentAssignments,
    message,
    db,
  );
  for (const label of activeCustomLabels) {
    if (confirmedSlugs.includes(label.slug)) matching.add(label.id);
  }
  return matching;
}
async function assertActiveCustomCategory(
  userId: string,
  labelId: string,
  db: SupabaseLike,
) {
  const label = await getEmailLabel(userId, labelId, db);
  if (label.kind !== "custom" || label.status !== "active") {
    throw new Error("Category rules require an active customized category.");
  }
}
async function getEmailTriageRule(
  userId: string,
  ruleId: string,
  db: SupabaseLike,
) {
  const { data, error } = await db
    .from("email_triage_rules")
    .select("*")
    .eq("user_id", userId)
    .eq("id", ruleId)
    .single();
  if (error || !data)
    throw new Error(error?.message ?? "Triage rule not found.");
  return mapEmailTriageRuleRow(data as EmailTriageRuleRow);
}
function isDatabaseDuplicateError(error: unknown) {
  const record = asRecord(error);
  return (
    record.code === "23505" ||
    String(record.message ?? "")
      .toLowerCase()
      .includes("duplicate")
  );
}
function decorateEmailTriageRuleConflicts(rules: EmailTriageRuleSummary[]) {
  const decorated = rules.map((rule) => ({ ...rule }));
  for (const rule of decorated) {
    const dimension = emailTriageRuleDimension(rule.target);
    if (!dimension || dimension === "category") continue;
    const competing = decorated
      .filter((candidate) => candidate.id !== rule.id)
      .filter((candidate) => candidate.enabled && rule.enabled)
      .filter(
        (candidate) =>
          candidate.matchType === rule.matchType &&
          candidate.matchValue === rule.matchValue,
      )
      .filter((candidate) => candidate.scopeLabelId === rule.scopeLabelId)
      .filter(
        (candidate) =>
          emailTriageRuleDimension(candidate.target) === dimension ||
          isNeverSpamConflict(rule.target, candidate.target),
      );
    if (competing.length === 0) continue;
    const protectionWinner = [rule, ...competing].find(
      (candidate) => candidate.target.kind === "protection",
    );
    const ordered = protectionWinner
      ? [protectionWinner]
      : [rule, ...competing].sort(compareEmailTriageRuleSummaries);
    rule.conflictRuleIds = competing.map((candidate) => candidate.id);
    rule.isEffective = ordered[0]?.id === rule.id;
  }
  return decorated;
}
function compareEmailTriageRuleSummaries(
  left: EmailTriageRuleSummary,
  right: EmailTriageRuleSummary,
) {
  const updated =
    Date.parse(right.updatedAt ?? right.createdAt ?? "") -
    Date.parse(left.updatedAt ?? left.createdAt ?? "");
  return Number.isFinite(updated) && updated !== 0
    ? updated
    : left.id.localeCompare(right.id);
}
function emailTriageRuleDimension(target: EmailTriageRuleTarget) {
  if (target.kind === "category") return "category";
  if (target.kind === "priority") return "priority";
  if (target.kind === "protection") return "protection";
  return "workflow";
}
function isNeverSpamConflict(
  left: EmailTriageRuleTarget,
  right: EmailTriageRuleTarget,
) {
  return (
    (left.kind === "workflow" &&
      left.view === "spam" &&
      right.kind === "protection" &&
      right.protection === "never_spam") ||
    (right.kind === "workflow" &&
      right.view === "spam" &&
      left.kind === "protection" &&
      left.protection === "never_spam")
  );
}
export async function getMessageForRule(
  userId: string,
  messageId: string,
  db: SupabaseLike,
) {
  const { data, error } = await db
    .from("email_messages")
    .select("*")
    .eq("user_id", userId)
    .eq("id", messageId)
    .single();
  if (error || !data)
    throw new Error(error?.message ?? "Email message not found.");
  return data as EmailMessageTriageRow;
}
function candidateRuleMatches(message: EmailMessageTriageRow) {
  const matches: Array<{
    matchType: EmailTriageRuleMatchType;
    matchValue: string;
  }> = [];
  const exactSender = matchValueForMessage(message, "exact_sender");
  const authenticatedSender = matchValueForMessage(
    message,
    "authenticated_sender",
  );
  const listId = matchValueForMessage(message, "list_id");
  const authenticatedDomain = matchValueForMessage(
    message,
    "authenticated_domain",
  );
  const subject = matchValueForMessage(message, "subject_contains");
  const text = matchValueForMessage(message, "text_contains");

  if (exactSender)
    matches.push({ matchType: "exact_sender", matchValue: exactSender });
  if (authenticatedSender)
    matches.push({
      matchType: "authenticated_sender",
      matchValue: authenticatedSender,
    });
  if (listId) matches.push({ matchType: "list_id", matchValue: listId });
  if (authenticatedDomain)
    matches.push({
      matchType: "authenticated_domain",
      matchValue: authenticatedDomain,
    });
  if (subject)
    matches.push({ matchType: "subject_contains", matchValue: subject });
  if (text) matches.push({ matchType: "text_contains", matchValue: text });

  return matches;
}
async function matchingEmailTriageRuleSetRows(
  userId: string,
  message: EmailMessageTriageRow,
  db: SupabaseLike,
): Promise<EmailTriageRuleRow[]> {
  try {
    const { data, error } = await db
      .from("email_triage_rule_sets")
      .select(
        "*, email_triage_rule_conditions(group_index,condition_index,match_type,match_value,negated)",
      )
      .eq("user_id", userId)
      .eq("enabled", true);
    if (error) throw error;
    const sets = (data ?? []) as EmailTriageRuleSetRow[];
    const matched = await matchingRuleGroups(userId, message, sets.map(set => ({ id: set.id, groups: mapEmailTriageRuleSetRow(set).groups, target: emailTriageRuleTargetForRow(set) })), db, "ranking");
    return sets.flatMap((set) => {
      const grouped = mapEmailTriageRuleSetRow(set).groups;
      const matchedGroups = grouped.filter((_, index) => matched.has(`${set.id}:${index}`));
      if (matchedGroups.length === 0) return [];
      const matchedConditions = matchedGroups.flatMap((group) => group.conditions);
      const notificationPatterns = matchedConditions
        .filter(condition => condition.matchType === "notification_pattern" && !condition.negated)
        .map(condition => condition.matchValue);
      const representative = matchedConditions
        .sort(
          (left, right) =>
            emailTriageRuleSpecificity({ match_type: right.matchType }) -
            emailTriageRuleSpecificity({ match_type: left.matchType }),
        )[0];
      if (!representative) return [];
      return [
        {
          id: set.id,
          user_id: set.user_id,
          match_type: representative.matchType,
          match_value: representative.matchValue,
          action: legacyActionForEmailTriageRuleTarget(
            emailTriageRuleTargetForRow(set),
          ),
          target_kind: set.target_kind,
          target_workflow_view: set.target_workflow_view,
          category_workflow_view: set.category_workflow_view,
          target_label_id: set.target_label_id,
          target_priority: set.target_priority,
          target_protection: set.target_protection,
          scope_label_id: set.scope_label_id,
          source: set.source,
          enabled: set.enabled,
          match_count: set.match_count,
          last_matched_at: set.last_matched_at,
          created_at: set.created_at,
          updated_at: set.updated_at,
          rule_set_id: set.id,
          matched_notification_patterns: notificationPatterns,
          legacy_rule_id: set.legacy_rule_id,
          rule_set_condition_count: Math.max(
            ...matchedGroups.map((group) => group.conditions.length),
          ),
        } satisfies EmailTriageRuleRow,
      ];
    });
  } catch {
    // Existing deployments may not have the additive migration yet; legacy rules remain authoritative until then.
    return [];
  }
}
function emailTriageRuleSpecificity(
  rule: Pick<EmailTriageRuleRow, "match_type">,
) {
  if (
    rule.match_type === "list_id" ||
    rule.match_type === "authenticated_sender"
  )
    return 6;
  if (rule.match_type === "notification_pattern") return 5.5;
  if (rule.match_type === "exact_sender") return 5;
  if (rule.match_type === "authenticated_domain") return 4;
  if (rule.match_type === "subject_contains") return 3;
  return 2;
}
function compareEmailTriageRules(
  left: EmailTriageRuleRow,
  right: EmailTriageRuleRow,
) {
  const scoped =
    Number(Boolean(right.scope_label_id)) -
    Number(Boolean(left.scope_label_id));
  if (scoped !== 0) return scoped;
  const specificity =
    emailTriageRuleSpecificity(right) - emailTriageRuleSpecificity(left);
  if (specificity !== 0) return specificity;
  const conditionCount =
    (right.rule_set_condition_count ?? 1) -
    (left.rule_set_condition_count ?? 1);
  if (conditionCount !== 0) return conditionCount;
  const updated =
    Date.parse(right.updated_at ?? right.created_at ?? "") -
    Date.parse(left.updated_at ?? left.created_at ?? "");
  if (Number.isFinite(updated) && updated !== 0) return updated;
  return left.id.localeCompare(right.id);
}
function composeEmailTriageRulePatch(input: {
  categoryIds: string[];
  workflowTarget?: EmailTriageRuleTarget;
  priorityTarget?: EmailTriageRuleTarget;
  neverSpam: boolean;
  message: EmailMessageTriageRow;
}): EmailTriagePatch {
  const patch: EmailTriagePatch = {
    reason: "Applied saved user triage rules.",
    ...(input.categoryIds.length > 0
      ? { addLabelIds: Array.from(new Set(input.categoryIds)) }
      : {}),
  };
  if (input.workflowTarget?.kind === "workflow") {
    const view = input.workflowTarget.view;
    const workflowPatch =
      view === "suggestions"
        ? patchForMailStatus("suggestions", "to_do")
        : patchForMailStatus(view);
    Object.assign(patch, workflowPatch);
  } else if (input.neverSpam && input.message.triage_disposition === "spam") {
    patch.disposition = "inbox";
  }
  if (input.priorityTarget?.kind === "priority")
    patch.priority = input.priorityTarget.priority;
  return patch;
}
function emailTriageRuleClaimedFields(input: {
  workflowTarget?: EmailTriageRuleTarget;
  priorityTarget?: EmailTriageRuleTarget;
}) {
  const fields: EmailTriageUserLockedField[] = [];
  if (input.workflowTarget?.kind === "workflow") {
    fields.push("disposition");
    if (
      input.workflowTarget.view === "suggestions" ||
      input.workflowTarget.view === "important" ||
      input.workflowTarget.view === "waiting" ||
      input.workflowTarget.view === "fyi"
    ) {
      fields.push("queue");
    }
  }
  if (input.priorityTarget) fields.push("priority");
  return fields;
}
function emailTriageRuleRuntimeConflicts(
  matched: Array<{ rule: EmailTriageRuleRow; target: EmailTriageRuleTarget }>,
  applied: Array<{ rule: EmailTriageRuleRow; target: EmailTriageRuleTarget }>,
) {
  const appliedIds = new Set(applied.map((candidate) => `${candidate.rule.id}:${emailTriageRuleDimension(candidate.target)}`));
  return matched.flatMap((candidate) => {
    const dimension = emailTriageRuleDimension(candidate.target);
    if (dimension === "category" || appliedIds.has(`${candidate.rule.id}:${dimension}`))
      return [];
    const winner = applied.find(
      (appliedCandidate) =>
        emailTriageRuleDimension(appliedCandidate.target) === dimension ||
        isNeverSpamConflict(candidate.target, appliedCandidate.target),
    );
    return winner
      ? [
          {
            losingRuleId: candidate.rule.id,
            winningRuleId: winner.rule.id,
            dimension,
          },
        ]
      : [];
  });
}
function userRuleDecisionFromMessage(message: EmailMessageTriageRow) {
  const evidence = asRecord(message.triage_decision_evidence);
  const userRules = asRecord(evidence.userRules);
  const allowed = new Set<EmailTriageUserLockedField>([
    "queue",
    "priority",
    "disposition",
    "flags",
    "due_at",
    "labels",
  ]);
  const claimedFields = Array.isArray(userRules.claimedFields)
    ? userRules.claimedFields.filter(
        (field): field is EmailTriageUserLockedField =>
          typeof field === "string" &&
          allowed.has(field as EmailTriageUserLockedField),
      )
    : [];
  return { claimedFields, neverSpam: userRules.neverSpam === true };
}
export function messageWithUserRuleClaims(
  message: EmailMessageTriageRow,
): EmailMessageTriageRow {
  const claimed = userRuleDecisionFromMessage(message).claimedFields;
  return {
    ...message,
    triage_user_locked_fields: Array.from(
      new Set([
        ...normalizeLockedFields(message.triage_user_locked_fields),
        ...claimed,
      ]),
    ),
  };
}
function matchingRuleGroups(userId: string, message: EmailMessageTriageRow, rules: Parameters<typeof matchingSemanticRuleGroups>[2], db: SupabaseLike, mode: "membership" | "ranking" = "membership") {
  return matchingSemanticRuleGroups(userId, message, rules, db, condition => conditionMatchesMessage(message, condition), mode);
}
