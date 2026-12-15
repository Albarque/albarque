import { normalizeStoredDisposition, normalizeTriageFlags, normalizeTriageQueue } from "@/lib/manual-triage-decision";
import type { EmailTriageDisposition, EmailTriagePatch, EmailTriagePriority, EmailTriageQueue } from "@/lib/types";
import { evidenceTriageMode } from "@/lib/manual-email-triage-evidence";
import { syncDraftFreshnessAfterTriage } from "./email-draft-freshness";
import { createSupabaseAdmin } from "./supabase-admin";
import type { EmailMessageTriageRow, EmailTriageClassification, SupabaseLike } from "./email-triage-types";
import { EmailTriageConflictError } from "./email-triage-types";
import { ensureDefaultEmailLabels, getEmailLabelIdsForSlugs } from "./email-triage-label-store";
import { legacyToTriageV2 } from "./manual-email-triage-classification";
import { asRecord, normalizeLockedFields, uniqueStringArray } from "./email-triage-message";
import { mailStatusExclusionPlacement } from "@/lib/mail-status-exclusions";
import { evaluatePersonalTriageRules, messageWithUserRuleClaims, type PersonalTriageRuleMatch } from "./email-triage-rules";
import { matchOrganizationTriageRules, type OrganizationTriageRuleMatch } from "./organization-triage-rule-store";
/**
 * Who is placing the message. The User acts through commands; the Agent and the
 * deterministic fallback classify; provider placement mirrors Gmail Trash or
 * Spam; system covers lifecycle and policy guards. Personal and Organization
 * rules are applied by settlement itself.
 */
export type EmailTriageActor = "user" | "agent" | "fallback" | "system" | "provider";
/** The Settlement actor (CONTEXT.md): the actor a caller passes, or a rule that settlement applied. */
export type SettlementActor = EmailTriageActor | "personal_rule" | "organization_rule";
/** Presentation and provenance written with the placement. Omitted keys keep their stored value. */
export type EmailTriageCopy = {
  summary?: string;
  suggestedAction?: string;
  classifierSource?: string;
  llmCalled?: boolean;
  systemReason?: string | null;
  /** Merged over the stored decision evidence. */
  evidence?: Record<string, unknown>;
};
/** A classification of the message, before precedence. */
export type EmailTriageCandidate = {
  actor: Exclude<EmailTriageActor, "user">;
  patch: EmailTriagePatch;
  copy?: EmailTriageCopy;
};
/** What a classifier is told about the rules that already hold. */
export type EmailTriageSettlementContext = {
  /** The stored message with the matched rules' effects projected onto it. */
  message: EmailMessageTriageRow;
  /** The same message with Personal-rule claims folded into its user locks, for classification policy. */
  lowerLayerMessage: EmailMessageTriageRow;
  personalRule?: PersonalTriageRuleMatch;
  organizationRule?: OrganizationTriageRuleMatch;
};
export type EmailTriageSettlement = {
  /** The message as persisted, or as stored when nothing was written. */
  message: EmailMessageTriageRow;
  /**
   * rules: a Personal or Organization rule settled the route and no classifier ran.
   * classification: the route is classification's. Any candidate offered was settled
   *   under the rules; without one, only the partial rule effects (an Organization
   *   priority, a non-routing Personal rule's labels) were written.
   * unchanged: nothing matched and the classifier offered nothing, so nothing was written.
   */
  settledBy: "rules" | "classification" | "unchanged";
  personalRule?: { ruleId: string; claimedFields: string[] };
  organizationRule?: { ruleIds: string[]; priorityOnly: boolean };
};
/**
 * Who may put a message in Trash: the User, the provider mirroring its own
 * Trash, and a Personal rule the User wrote. Anyone else's Trash is stored as
 * Archived. om_apply_email_triage_update (migration 0010) enforces the same
 * list; the Trash-by-actor integration test keeps the two in step.
 */
export function mayPlaceTrash(actor: SettlementActor) {
  return actor === "user" || actor === "provider" || actor === "personal_rule";
}
/**
 * Resolves the Triage Decision for a message and persists it in one transaction.
 *
 * `classify` runs only when no rule settled the route. It receives the rules that
 * hold and returns a candidate, or undefined to leave the stored placement as it
 * is (for example when classification is deferred to the background drain).
 * Rule evaluation and persistence errors propagate; nothing is written then.
 */
export async function settleEmailTriage(input: {
  userId: string;
  messageId: string;
  db?: SupabaseLike;
  /** The stored row, when the caller has just read it. */
  message?: EmailMessageTriageRow;
  classify?: (context: EmailTriageSettlementContext) => Promise<EmailTriageCandidate | undefined>;
}): Promise<EmailTriageSettlement> {
  const { userId, messageId } = input;
  const db = input.db ?? createSupabaseAdmin();
  const stored = input.message ?? await loadMessage(userId, messageId, db);

  const personal = await evaluatePersonalTriageRules(userId, stored, db);
  const personalRule = personal.matched ? personal : undefined;
  // A Personal rule match protects the message from every Organization rule.
  const organization = personalRule ? undefined : await matchOrganizationTriageRules(stored, db);
  const organizationRule = organization?.matched ? organization : undefined;

  // Before evidence-based triage, any Personal rule match settled the message.
  // "Never put in" rules never settle on their own: classification still runs
  // and they shape its result below.
  const rulesSettle = Boolean(
    (personalRule && (personalRule.routesMail || (!evidenceTriageMode() && !personalRule.onlyExclusions))) ||
    (organizationRule && !organizationRule.priorityOnly),
  );

  let candidate: EmailTriageCandidate | undefined;
  if (!rulesSettle && input.classify) {
    const projected = projectRuleEffects(stored, personalRule, organizationRule);
    candidate = await input.classify({
      message: projected,
      lowerLayerMessage: messageWithUserRuleClaims(projected),
      ...(personalRule ? { personalRule } : {}),
      ...(organizationRule ? { organizationRule } : {}),
    });
  }

  const outcome = {
    ...(personalRule ? { personalRule: { ruleId: personalRule.rule.id, claimedFields: personalRule.claimedFields } } : {}),
    ...(organizationRule ? { organizationRule: { ruleIds: organizationRule.ruleIds, priorityOnly: organizationRule.priorityOnly } } : {}),
  };
  if (!candidate && !personalRule && !organizationRule) {
    return { message: stored, settledBy: "unchanged", ...outcome };
  }

  const excluded = personalRule ? await applyRuleExclusions(userId, stored, personalRule, candidate, db) : undefined;
  const decision: Record<string, unknown> = candidate
    ? { ...await normalizeEmailTriagePatch(userId, excluded?.candidate?.patch ?? candidate.patch, db), respectPersonalClaims: true }
    : {};
  if (candidate?.copy) decision.copy = candidate.copy;
  if (personalRule) decision.personalRule = excluded?.placement ?? personalRule.placement;

  if (excluded?.statusNote !== undefined) {
    const copy = (decision.copy ?? {}) as EmailTriageCopy;
    decision.copy = { ...copy, evidence: { ...copy.evidence, ruleExclusion: excluded.statusNote } };
  }
  if (organizationRule) {
    decision.organizationRule = {
      scope: organizationRule.scope, ruleIds: organizationRule.ruleIds, queue: organizationRule.queue,
      priority: organizationRule.priority, intent: organizationRule.intent, source: organizationRule.source,
      version: organizationRule.version,
    };
  }
  const actor = candidate?.actor ?? (personalRule ? "personal_rule" : "organization_rule");
  const message = await persistDecision(userId, messageId, decision, actor, db);
  return { message, settledBy: rulesSettle ? "rules" : "classification", ...outcome };
}
/**
 * Writes one actor's placement directly, without rules: User commands and
 * lifecycle writers (stale requests, delivery markers, Gmail archive, Send and
 * done, label policy, sender checks). User locks hold against every other actor;
 * a User write locks the fields it sets. The Trash guard applies as in settlement.
 */
export async function writeEmailTriage(
  userId: string,
  messageId: string,
  patch: EmailTriagePatch,
  actor: EmailTriageActor = "user",
  db: SupabaseLike = createSupabaseAdmin(),
  copy?: EmailTriageCopy,
): Promise<EmailMessageTriageRow> {
  const decision: Record<string, unknown> = await normalizeEmailTriagePatch(userId, patch, db);
  if (copy) decision.copy = copy;
  const row = await persistDecision(userId, messageId, decision, actor, db);
  if (actor === "user" && ("queue" in decision || "disposition" in decision)) {
    await runUserDraftFreshnessSync(userId, messageId, actor, db);
  }
  return row;
}
/**
 * The triage columns a new message is stored with: its first placement. The
 * Trash guard applies here too; only provider placement or the User may store Trash.
 * It leaves no note: arrival settles the message straight afterwards, and that
 * placement records the guard if it still applies.
 */
export function triageInsertFields(
  classification: EmailTriageClassification,
  now = new Date().toISOString(),
) {
  const actor = classification.source === "gmail_label" ? "provider" : classification.source;
  const guarded = classification.disposition === "trash" && !mayPlaceTrash(actor);
  return {
    triage_queue: classification.queue,
    triage_priority: classification.priority,
    triage_disposition: guarded ? "archived" as const : classification.disposition,
    triage_flags: classification.flags,
    triage_due_at: classification.dueAt ?? null,
    triage_confidence: classification.confidence ?? null,
    triage_reason: classification.reason,
    triage_source: classification.source,
    triage_summary: classification.summary,
    triage_suggested_action: classification.suggestedAction,
    triage_version: 2,
    triage_system_reason: classification.systemReason ?? null,
    triage_user_locked_fields: [] as string[],
    triage_updated_at: now,
  };
}
/** After a User changes Mail status, drafts written for the old status may be stale. */
export async function runUserDraftFreshnessSync(
  userId: string,
  messageId: string,
  actor: EmailTriageActor,
  db: SupabaseLike,
) {
  if (actor !== "user") return;
  try {
    await syncDraftFreshnessAfterTriage(userId, messageId, db);
  } catch (error) {
    console.error("[email-triage] draft freshness sync failed", {
      messageId,
      message: error instanceof Error ? error.message : String(error),
    });
  }
}
async function persistDecision(
  userId: string,
  messageId: string,
  decision: Record<string, unknown>,
  actor: SettlementActor,
  db: SupabaseLike,
): Promise<EmailMessageTriageRow> {
  const { data, error } = await db.rpc("om_apply_email_triage_update", {
    p_user_id: userId,
    p_message_id: messageId,
    p_patch: decision,
    p_actor: actor,
  });
  if (error?.message?.includes("[conflict]")) {
    throw new EmailTriageConflictError("This message changed. Refresh Inbox and try again.");
  }
  if (error || !data) throw new Error(error?.message ?? "Email message not found.");
  return data as EmailMessageTriageRow;
}
async function loadMessage(userId: string, messageId: string, db: SupabaseLike) {
  const { data, error } = await db
    .from("email_messages")
    .select("*")
    .eq("user_id", userId)
    .eq("id", messageId)
    .single();
  if (error || !data) throw new Error(error?.message ?? "Email message not found.");
  return data as EmailMessageTriageRow;
}
/**
 * Applies "never put in" rules to a settlement. Status exclusions move the
 * message to the nearest allowed status when the classifier (AI or the no-AI
 * fallback) or its stored placement would leave it in an excluded one; the move
 * rides on the Personal-rule layer, so it wins over classification but not over
 * a field the User locked, and it claims nothing, so the next triage chooses
 * again. Category exclusions drop the category from the classifier's labels and
 * take it off where it was applied automatically; the User's own labels stay.
 */
async function applyRuleExclusions(
  userId: string,
  stored: EmailMessageTriageRow,
  personalRule: PersonalTriageRuleMatch,
  candidate: EmailTriageCandidate | undefined,
  db: SupabaseLike,
) {
  const { views, labelIds } = personalRule.exclusions;
  let nextCandidate = candidate;
  if (labelIds.length) {
    const blocked = new Set(labelIds);
    if (candidate) {
      const keep = (ids?: string[]) => ids?.filter((id) => !blocked.has(id));
      nextCandidate = {
        ...candidate,
        patch: {
          ...candidate.patch,
          ...(candidate.patch.addLabelIds ? { addLabelIds: keep(candidate.patch.addLabelIds) } : {}),
          ...(candidate.patch.suggestLabelIds ? { suggestLabelIds: keep(candidate.patch.suggestLabelIds) } : {}),
        },
      };
    }
    if (!normalizeLockedFields(stored.triage_user_locked_fields).includes("labels")) {
      const { error } = await db.from("email_message_labels").delete()
        .eq("user_id", userId).eq("message_id", stored.id)
        .in("label_id", labelIds).neq("source", "user");
      if (error) throw new Error(error.message);
    }
  }

  const hadNote = Boolean(asRecord(stored.triage_decision_evidence).ruleExclusion);
  if (!views.length) return { candidate: nextCandidate, ...(hadNote ? { statusNote: null } : {}) };
  const locked = normalizeLockedFields(stored.triage_user_locked_fields);
  const userPlaced = locked.includes("queue") || locked.includes("disposition");
  const moved = userPlaced ? undefined : mailStatusExclusionPlacement({
    stored: { queue: stored.triage_queue, disposition: stored.triage_disposition },
    proposed: { queue: candidate?.patch.queue, disposition: candidate?.patch.disposition },
    excluded: views,
  });
  if (!moved) return { candidate: nextCandidate, ...(hadNote ? { statusNote: null } : {}) };
  return {
    candidate: nextCandidate,
    placement: {
      ...personalRule.placement,
      queue: moved.queue,
      disposition: moved.disposition,
    },
    statusNote: { from: moved.from, to: moved.to },
  };
}
/** The stored row as it will stand once the matched rules apply, for the classifier to read. */
function projectRuleEffects(
  row: EmailMessageTriageRow,
  personal: PersonalTriageRuleMatch | undefined,
  organization: OrganizationTriageRuleMatch | undefined,
): EmailMessageTriageRow {
  const locked = normalizeLockedFields(row.triage_user_locked_fields);
  const evidence = asRecord(row.triage_decision_evidence);
  if (personal) {
    const { placement } = personal;
    return {
      ...row,
      ...(placement.queue && !locked.includes("queue") ? { triage_queue: placement.queue } : {}),
      ...(placement.priority && !locked.includes("priority") ? { triage_priority: placement.priority } : {}),
      ...(placement.disposition && !locked.includes("disposition") ? { triage_disposition: placement.disposition } : {}),
      matched_rule_id: placement.matchedRuleId,
      classifier_source: placement.classifierSource,
      triage_decision_evidence: { ...evidence, userRules: placement.evidence },
    } as EmailMessageTriageRow;
  }
  if (organization) {
    return {
      ...row,
      ...(organization.priority ? { triage_priority: organization.priority as EmailTriagePriority } : {}),
      ...(organization.queue ? { triage_queue: organization.queue as EmailTriageQueue, triage_disposition: "inbox" as EmailTriageDisposition } : {}),
      triage_decision_evidence: {
        ...evidence,
        organizationRule: {
          ids: organization.ruleIds, source: organization.source, version: organization.version,
          ...(organization.priorityOnly ? { priorityOnly: true } : {}),
        },
      },
    } as EmailMessageTriageRow;
  }
  return row;
}
export async function normalizeEmailTriagePatch(
  userId: string,
  input: EmailTriagePatch,
  db: SupabaseLike,
) {
  const patch: Record<string, unknown> = {};
  if (input.triageLabel) {
    const mapped = legacyToTriageV2(input.triageLabel, input.triagePriority, "user");
    patch.queue = mapped.queue;
    patch.disposition = mapped.disposition;
    patch.flags = mapped.flags;
    patch.reason = mapped.reason;
  }
  if (input.triagePriority) patch.priority = input.triagePriority;
  if (input.queue) patch.queue = normalizeTriageQueue(input.queue);
  if (input.priority) patch.priority = input.priority;
  if (input.disposition) patch.disposition = normalizeStoredDisposition(input.disposition);
  if (input.flags) patch.flags = normalizeTriageFlags(input.flags);
  if (input.dueAt !== undefined) patch.dueAt = input.dueAt;
  if (input.confidence !== undefined) patch.confidence = input.confidence;
  if (input.reason !== undefined) patch.reason = input.reason;
  if (input.resetLockedFields) patch.resetLockedFields = normalizeLockedFields(input.resetLockedFields);
  if (input.expectedUpdatedAt !== undefined) patch.expectedUpdatedAt = input.expectedUpdatedAt;
  if (Array.isArray(input.addLabelIds)) patch.addLabelIds = uniqueStringArray(input.addLabelIds);
  if (Array.isArray(input.removeLabelIds)) patch.removeLabelIds = uniqueStringArray(input.removeLabelIds);
  if (Array.isArray(input.clearLabelIds)) patch.clearLabelIds = uniqueStringArray(input.clearLabelIds);
  if (Array.isArray(input.suggestLabelIds)) patch.suggestLabelIds = uniqueStringArray(input.suggestLabelIds);
  if (Array.isArray(input.acceptSuggestedLabelIds))
    patch.acceptSuggestedLabelIds = uniqueStringArray(input.acceptSuggestedLabelIds);
  if (Array.isArray(input.dismissSuggestedLabelIds))
    patch.dismissSuggestedLabelIds = uniqueStringArray(input.dismissSuggestedLabelIds);
  if (Array.isArray(input.clearDismissedLabelIds))
    patch.clearDismissedLabelIds = uniqueStringArray(input.clearDismissedLabelIds);

  const legacySlugs = input.triageLabel ? legacyToTriageV2(input.triageLabel).labelSlugs : [];
  if (legacySlugs.length > 0) {
    await ensureDefaultEmailLabels(userId, db);
    const labelIds = await getEmailLabelIdsForSlugs(userId, legacySlugs, db);
    if (labelIds.length > 0) {
      patch.addLabelIds = Array.from(new Set([...((patch.addLabelIds as string[] | undefined) ?? []), ...labelIds]));
    }
  }
  return patch;
}
