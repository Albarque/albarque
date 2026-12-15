import { compileEmailLabelPolicy, evaluateCompiledLabelPolicyMatch } from "./email-category-matching";
import type { CompiledEmailLabelIntentV1, CompiledEmailLabelPolicy as CompiledEmailLabelIntentPolicy, EmailLabelApplicationMode, EmailLabelCreator, EmailLabelIntentMatch, EmailLabelStatus, EmailLabelSummary, EmailTriagePriority } from "@/lib/types";
import { evaluateEmailLabelIntentHardGate } from "./email-label-intent";
import { categoryPreviewSnippet } from "./email-category-preview-snippet";
import { createSupabaseAdmin } from "./supabase-admin";
import { getEmailMatchingEntitlement } from "./email-matching-entitlements";
import { evaluateSmartEmailMatching } from "./smart-email-matching-orchestration";
import type { SupabaseLike, EmailLabelRow, EmailLabelPolicyMessage, EmailMessageTriageRow, EmailLabelPolicyInterpretationPreview, EmailLabelPolicyVersionRow, EmailLabelRecentPreview } from "./email-triage-types";
import { EmailLabelConflictError } from "./email-triage-types";
import { MAX_LABEL_NAME_LENGTH, validateEmailLabelField, MAX_LABEL_FIELD_LENGTH, ensureDefaultEmailLabels, enforceCustomLabelLimit, slugifyEmailLabel, getEmailLabelBySlug, mapEmailLabelRow, mapEmailLabelPolicyVersionRow, getEmailLabel } from "./email-triage-label-store";
import { emailLabelIntentMessageFromRow } from "./email-triage-message";
export async function createEmailLabel(
  userId: string,
  input: {
    name: string;
    description?: string;
    routingInstructions?: string;
    counterexamples?: string;
    applicationMode?: EmailLabelApplicationMode;
    defaultPriority?: EmailTriagePriority | null;
    isPinned?: boolean;
    isHidden?: boolean;
    status?: EmailLabelStatus;
    createdBy?: EmailLabelCreator;
    applyToRecent?: boolean;
  },
  db: SupabaseLike = createSupabaseAdmin(),
): Promise<EmailLabelSummary> {
  const name = input.name.trim();
  if (!name) throw new Error("Label name is required.");
  if (name.length > MAX_LABEL_NAME_LENGTH)
    throw new Error(
      `Label name must be ${MAX_LABEL_NAME_LENGTH} characters or fewer.`,
    );
  validateEmailLabelField(
    "Description",
    input.description?.trim(),
    MAX_LABEL_FIELD_LENGTH,
  );
  validateEmailLabelField(
    "Routing instructions",
    input.routingInstructions?.trim(),
    MAX_LABEL_FIELD_LENGTH,
  );
  validateEmailLabelField(
    "Counterexamples",
    input.counterexamples?.trim(),
    MAX_LABEL_FIELD_LENGTH,
  );

  await ensureDefaultEmailLabels(userId, db);
  const status = input.status ?? "active";
  if (status === "active") await enforceCustomLabelLimit(userId, db);

  const slug = slugifyEmailLabel(name);
  const existing = await getEmailLabelBySlug(userId, slug, db);
  if (existing) {
    throw new EmailLabelConflictError(
      `A label named "${existing.name}" (${existing.status}) already uses this identifier.`,
    );
  }
  const { data, error } = await db
    .from("email_labels")
    .insert({
      user_id: userId,
      slug,
      name,
      kind: "custom",
      description: input.description?.trim() ?? "",
      routing_instructions: input.routingInstructions?.trim() ?? "",
      counterexamples: input.counterexamples?.trim() ?? "",
      application_mode: input.applicationMode ?? "auto",
      default_priority: null,
      status,
      created_by: input.createdBy ?? "user",
      is_pinned: false,
      is_hidden: false,
      updated_at: new Date().toISOString(),
    })
    .select("*")
    .single();

  if (error || !data)
    throw new Error(error?.message ?? "Could not create email label.");
  const created = mapEmailLabelRow(data as EmailLabelRow);
  if (
    input.applyToRecent &&
    created.status === "active" &&
    created.applicationMode !== "manual"
  ) {
    try {
      await enqueueEmailLabelPolicyJobs(
        userId,
        created.id,
        { windowDays: 30, limit: 100 },
        db,
      );
    } catch (applyError) {
      console.error(
        "[email-triage] failed to enqueue apply-to-recent for new label",
        applyError,
      );
    }
  }
  return created;
}
export function deterministicAutoCategoryLabelIds(
  labels: EmailLabelSummary[],
  currentAssignments: EmailLabelSummary[],
  message: EmailLabelPolicyMessage,
) {
  const currentById = new Map(
    currentAssignments.map((assignment) => [assignment.id, assignment]),
  );
  return labels.flatMap((label) => {
    if (
      label.kind !== "custom" ||
      label.status !== "active" ||
      label.isHidden ||
      label.applicationMode !== "auto" ||
      label.activePolicy ||
      (label.pendingPolicyVersionId && !label.activePolicyVersionId)
    )
      return [];
    const current = currentById.get(label.id);
    if (
      current?.assignmentState === "dismissed" ||
      current?.assignmentState === "applied"
    )
      return [];
    const policy = compileEmailLabelPolicy(label);
    if (policy.positiveDomains.length === 0) return [];
    return evaluateCompiledLabelPolicyMatch(label, policy, message).matched
      ? [label.id]
      : [];
  });
}
async function evaluateEmailLabelSemanticRemainder(
  userId: string,
  policy: CompiledEmailLabelIntentV1,
  message: EmailMessageTriageRow,
  db: SupabaseLike,
  contextIds: { messageId: string; jobId?: string },
): Promise<EmailLabelIntentMatch> { return {matched:false, reason:"Manual labels only"}; }
async function getEmailLabelPolicyInterpretationForApplication(
  userId: string,
  labelId: string,
  versionId: string,
  db: SupabaseLike = createSupabaseAdmin(),
): Promise<EmailLabelPolicyInterpretationPreview> {
  const { data, error } = await db
    .from("email_label_policy_versions")
    .select("*")
    .eq("user_id", userId)
    .eq("label_id", labelId)
    .eq("id", versionId)
    .single();
  if (error || !data)
    throw new Error(error?.message ?? "Category interpretation not found.");
  const { data: jobData, error: jobsError } = await db
    .from("email_label_policy_jobs")
    .select(
      "message_id,matched,match_confidence,match_reason,email_messages(id,sender,subject,received_at,text_body,html_body)",
    )
    .eq("user_id", userId)
    .eq("label_id", labelId)
    .eq("policy_version_id", versionId)
    .eq("job_kind", "preview")
    .eq("status", "succeeded")
    .eq("matched", true);
  if (jobsError) throw new Error(jobsError.message);
  const messages = (
    (jobData ?? []) as unknown as Array<{
      matched: boolean;
      match_confidence?: number | null;
      match_reason?: string | null;
      email_messages?: Pick<
        EmailMessageTriageRow,
        "id" | "sender" | "subject" | "received_at" | "text_body" | "html_body"
      > | null;
    }>
  ).flatMap((job) =>
    job.email_messages
      ? [
          {
            id: job.email_messages.id,
            sender: job.email_messages.sender,
            subject: job.email_messages.subject,
            receivedAt: job.email_messages.received_at,
            snippet: categoryPreviewSnippet(job.email_messages),
            ...(job.match_confidence == null
              ? {}
              : { confidence: job.match_confidence }),
            reason:
              job.match_reason ??
              "Matched the confirmed category interpretation.",
          },
        ]
      : [],
  );
  return {
    version: mapEmailLabelPolicyVersionRow(data as EmailLabelPolicyVersionRow),
    boundedTo: { days: 30, messages: 100 },
    messages,
  };
}
function emailLabelPreviewDefinition(label: EmailLabelSummary) {
  return JSON.stringify({
    routingInstructions: label.routingInstructions,
    counterexamples: label.counterexamples,
    applicationMode: label.applicationMode,
    status: label.status,
  });
}
export async function previewEmailLabelRecentMatches(
  userId: string,
  labelId: string,
  db: SupabaseLike = createSupabaseAdmin(),
): Promise<EmailLabelRecentPreview> {
  const label = await getEmailLabel(userId, labelId, db);
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const rows: EmailMessageTriageRow[] = [];
  const pageSize = 1000;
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
    const page = (data ?? []) as EmailMessageTriageRow[];
    rows.push(...page);
    if (page.length < pageSize) break;
  }
  const policy = compileEmailLabelPolicy(label);
  const matchedRows = rows.filter(
    (message) =>
      evaluateCompiledLabelPolicyMatch(label, policy, message).matched,
  );
  const appliedMessageIds = new Set<string>();
  for (let from = 0; from < matchedRows.length; from += 100) {
    const messageIds = matchedRows
      .slice(from, from + 100)
      .map((message) => message.id);
    const { data, error } = await db
      .from("email_message_labels")
      .select("message_id")
      .eq("user_id", userId)
      .eq("label_id", labelId)
      .eq("assignment_state", "applied")
      .in("message_id", messageIds);
    if (error) throw new Error(error.message);
    for (const row of (data ?? []) as Array<{ message_id: string }>)
      appliedMessageIds.add(row.message_id);
  }
  const messages = matchedRows
    .filter((message) => !appliedMessageIds.has(message.id))
    .map((message) => ({
      id: message.id,
      sender: message.sender,
      subject: message.subject,
      receivedAt: message.received_at,
      snippet: categoryPreviewSnippet(message),
    }));

  return {
    scanned: rows.length,
    matched: messages.length,
    definition: emailLabelPreviewDefinition(label),
    matchingBasis: policy.matchingBasis,
    boundedTo: { days: 30 },
    messages,
  };
}
export async function applyEmailLabelRecentPreview(
  userId: string,
  labelId: string,
  messageIds: string[],
  definition: string,
  db: SupabaseLike = createSupabaseAdmin(),
  policyVersionId?: string,
) {
  const label = await getEmailLabel(userId, labelId, db);
  if (policyVersionId) {
    if (label.activePolicyVersionId !== policyVersionId) {
      throw new Error(
        "This category interpretation is stale. Review the active interpretation again.",
      );
    }
    const preview = await getEmailLabelPolicyInterpretationForApplication(
      userId,
      labelId,
      policyVersionId,
      db,
    );
    if (preview.version.status !== "active")
      throw new Error("This category interpretation is not active.");
    const allowedIds = new Set(preview.messages.map((message) => message.id));
    const selectedIds = Array.from(new Set(messageIds)).filter((messageId) =>
      allowedIds.has(messageId),
    );
    if (selectedIds.length === 0)
      return { applied: 0, skipped: messageIds.length };
    return applySelectedEmailLabelPreview(
      userId,
      label,
      selectedIds,
      messageIds.length,
      db,
    );
  }
  if (emailLabelPreviewDefinition(label) !== definition) {
    throw new Error(
      "This category changed after the preview. Review matches again before applying it.",
    );
  }
  if (label.status !== "active") {
    throw new Error("This category is no longer active.");
  }

  const preview = await previewEmailLabelRecentMatches(userId, labelId, db);
  const allowedIds = new Set(preview.messages.map((message) => message.id));
  const selectedIds = Array.from(new Set(messageIds)).filter((messageId) =>
    allowedIds.has(messageId),
  );
  if (selectedIds.length === 0)
    return { applied: 0, skipped: messageIds.length };

  return applySelectedEmailLabelPreview(
    userId,
    label,
    selectedIds,
    messageIds.length,
    db,
  );
}
async function applySelectedEmailLabelPreview(
  userId: string,
  label: EmailLabelSummary,
  selectedIds: string[],
  requestedCount: number,
  db: SupabaseLike,
) {
  const now = new Date().toISOString();
  const { error } = await db.from("email_message_labels").upsert(
    selectedIds.map((messageId) => ({
      user_id: userId,
      message_id: messageId,
      label_id: label.id,
      source: "user",
      confidence: 1,
      reason: `Confirmed from ${label.name} recent-match preview.`,
      assignment_state: "applied",
      decided_at: now,
      updated_at: now,
    })),
    { onConflict: "message_id,label_id" },
  );
  if (error) throw new Error(error.message);
  return {
    applied: selectedIds.length,
    appliedMessageIds: selectedIds,
    skipped: requestedCount - selectedIds.length,
  };
}
export async function enqueueEmailLabelPolicyJobs(
  userId: string,
  labelId: string,
  options: { windowDays?: number; limit?: number } = {},
  db: SupabaseLike = createSupabaseAdmin(),
): Promise<{ enqueued: number }> {
  const label = await getEmailLabel(userId, labelId, db);
  if (label.status !== "active" || label.applicationMode === "manual") {
    return { enqueued: 0 };
  }

  const windowDays = Math.max(1, Math.min(options.windowDays ?? 30, 90));
  const limit = Math.max(1, Math.min(options.limit ?? 100, 100));
  const windowStart = new Date(
    Date.now() - windowDays * 24 * 60 * 60 * 1000,
  ).toISOString();

  const { data, error } = await db
    .from("email_messages")
    .select("id")
    .eq("user_id", userId)
    .gte("received_at", windowStart)
    .not("triage_disposition", "in", "(system_hidden,trash)")
    .order("received_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);

  const messageIds = ((data ?? []) as Array<{ id: string }>).map(
    (row) => row.id,
  );
  if (messageIds.length === 0) return { enqueued: 0 };

  const now = new Date().toISOString();
  const rows = messageIds.map((messageId) => ({
    user_id: userId,
    label_id: labelId,
    message_id: messageId,
    job_kind: "apply" as const,
    policy_version_id: label.activePolicyVersionId ?? null,
    status: "pending" as const,
    reason: `label_policy_changed:${labelId}`,
    run_after: now,
    updated_at: now,
  }));

  const { error: insertError } = await db
    .from("email_label_policy_jobs")
    .insert(rows);
  if (insertError && !/duplicate key/i.test(insertError.message)) {
    throw new Error(insertError.message);
  }

  const { count, error: countError } = await db
    .from("email_label_policy_jobs")
    .select("*", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("label_id", labelId)
    .eq("status", "pending");
  if (countError) throw new Error(countError.message);

  return { enqueued: count ?? rows.length };
}
async function evaluateConfirmedCategoryPolicies(
  userId: string,
  targets: Array<{ id: string; policy: CompiledEmailLabelIntentPolicy }>,
  message: EmailMessageTriageRow,
  db: SupabaseLike,
  contextIds: { messageId: string; jobId?: string },
) {
  const results = new Map<string, EmailLabelIntentMatch>();
  const compiled = targets.flatMap(({ id, policy }) => policy.version === 2 ? [{ id, version: 1, policy }] : []);
  if (compiled.length) {
    const entitlement = await getEmailMatchingEntitlement(userId, db);
    const result = await evaluateSmartEmailMatching({
      userId,
      message: {
        id: message.id,
        sender: message.sender,
        subject: message.subject,
        text: message.text_body,
        recipients: message.recipients,
        cc: message.cc,
        bcc: message.bcc,
        normalizedFromEmail: message.normalized_from_email,
        returnPath: message.return_path,
        dkimDomain: message.dkim_domain,
        spfResult: message.spf_result,
        dmarcResult: message.dmarc_result,
        listId: message.list_id,
      },
      policies: compiled,
      entitlement,
    }, db);
    const matches = new Map(result.matches.map(match => [match.policyId, match]));
    for (const { id } of compiled) {
      const match = matches.get(id);
      results.set(id, match ? { matched: true, confidence: match.confidence, reason: match.reason } : {
        matched: false,
        confidence: 0,
        reason: result.status === "paused" ? "Smart matching is paused." : "The email did not match the confirmed policy.",
      });
    }
  }
  for (const { id, policy } of targets) {
    if (policy.version !== 1) continue;
    const gate = evaluateEmailLabelIntentHardGate(policy, emailLabelIntentMessageFromRow(message));
    results.set(id, gate.eligible ? await evaluateEmailLabelSemanticRemainder(userId, policy, message, db, contextIds)
      : { matched: false, confidence: 0, reason: gate.reason });
  }
  return results;
}
export async function resolveConfirmedEmailLabelMatches(
  userId: string,
  labels: EmailLabelSummary[],
  currentAssignments: EmailLabelSummary[],
  message: EmailMessageTriageRow,
  db: SupabaseLike,
) {
  const dismissedIds = new Set(
    currentAssignments
      .filter((assignment) => assignment.assignmentState === "dismissed")
      .map((assignment) => assignment.id),
  );
  const activeLabels = labels.filter(
    (label) =>
      label.kind === "custom" &&
      label.status === "active" &&
      !label.isHidden &&
      label.applicationMode !== "manual" &&
      Boolean(label.activePolicy) &&
      !dismissedIds.has(label.id),
  );
  const results = await evaluateConfirmedCategoryPolicies(
    userId,
    activeLabels.flatMap(label => label.activePolicy ? [{ id: label.id, policy: label.activePolicy }] : []),
    message, db, { messageId: message.id },
  );
  const slugs = new Map(activeLabels.map(label => [label.id, label.slug]));
  return [...new Set([...results].flatMap(([id, result]) => result.matched && slugs.has(id) ? [slugs.get(id)!] : []))];
}
