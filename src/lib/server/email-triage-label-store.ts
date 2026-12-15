import type { CompiledEmailLabelPolicy as CompiledEmailLabelIntentPolicy, EmailLabelApplicationMode, EmailLabelPolicyVersionSummary, EmailLabelStatus, EmailLabelSummary, EmailTriagePriority } from "@/lib/types";
import { parseCompiledEmailLabelIntent } from "./email-label-intent";
import { createSupabaseAdmin } from "./supabase-admin";
import { parseCompiledMailPolicyV2 } from "./email-policy-engine";
import type { SupabaseLike, EmailLabelRow, EmailMessageLabelRow, EmailLabelPolicyVersionRow } from "./email-triage-types";
import { EmailLabelConflictError } from "./email-triage-types";
export function parseCompiledEmailLabelPolicy(
  value: unknown,
): CompiledEmailLabelIntentPolicy | undefined {
  return (
    parseCompiledEmailLabelIntent(value) ??
    (parseCompiledMailPolicyV2(value) as
      CompiledEmailLabelIntentPolicy | undefined)
  );
}
export const MAX_LABEL_NAME_LENGTH = 80;
export const MAX_LABEL_FIELD_LENGTH = 2000;
export function validateEmailLabelField(
  name: string,
  value: string | undefined,
  max: number,
) {
  if (value !== undefined && value.length > max) {
    throw new Error(`${name} must be ${max} characters or fewer.`);
  }
}
export async function getEmailLabelBySlug(
  userId: string,
  slug: string,
  db: SupabaseLike,
): Promise<EmailLabelSummary | null> {
  const { data, error } = await db
    .from("email_labels")
    .select("*")
    .eq("user_id", userId)
    .eq("slug", slug)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data ? mapEmailLabelRow(data as EmailLabelRow) : null;
}
const defaultEmailTopicLabels = [
  {
    slug: "opportunity",
    name: "Opportunity",
    description:
      "Potential work, partnership, sale, booking, collaboration, grant, invitation, or other positive opening.",
    routingInstructions:
      "Apply only when the email presents a real personal-work opening or possible commercial/work outcome. Do not apply to generic newsletters or articles that merely use opportunity-like language.",
  },
  {
    slug: "scheduling",
    name: "Scheduling",
    description:
      "Meetings, calls, availability, event timing, and calendar coordination.",
    routingInstructions:
      "Apply when time, availability, calls, meetings, calendar coordination, or event timing matter for personal work.",
  },
  {
    slug: "money_contracts",
    name: "Money & contracts",
    description:
      "Quotes, invoices, payments, rates, budgets, contracts, rights, tax, and legal/commercial terms.",
    routingInstructions:
      "Apply when financial, legal, payroll, rights, rate, invoice, or contract terms matter for personal work. Do not apply to unrelated generic receipts or finance newsletters.",
  },
  {
    slug: "operations",
    name: "Operations",
    description:
      "Accounts, access, logistics, tools, files, fulfillment, production, and routine administration.",
    routingInstructions:
      "Apply for routine operational or administrative coordination tied to personal work, including important account/security issues.",
  },
  {
    slug: "issue_support",
    name: "Issue / support",
    description:
      "Complaints, errors, cancellations, refunds, service problems, or requests for help.",
    routingInstructions:
      "Apply when a work counterpart, customer, client, student, institution, or platform reports a problem or needs support.",
  },
  {
    slug: "update_automated",
    name: "Update / automated",
    description:
      "Receipts, reports, alerts, newsletters, notifications, and machine-generated updates.",
    routingInstructions:
      "Apply only to automated updates that are still relevant to personal work. Generic newsletters, digests, promotions, and unrelated automated mail should stay in FYI without labels.",
  },
] as const;
export async function ensureDefaultEmailLabels(
  userId: string,
  db: SupabaseLike = createSupabaseAdmin(),
) {
  const slugs = defaultEmailTopicLabels.map((label) => label.slug);
  const { data: existingRows, error: selectError } = await db
    .from("email_labels")
    .select("*")
    .eq("user_id", userId)
    .in("slug", slugs);
  if (selectError) throw new Error(selectError.message);

  const existingBySlug = new Map(
    ((existingRows ?? []) as EmailLabelRow[]).map((row) => [row.slug, row]),
  );

  const rows = defaultEmailTopicLabels.map((label) => {
    const existing = existingBySlug.get(label.slug);
    return {
      user_id: userId,
      slug: label.slug,
      name: label.name,
      kind: "system_topic" as const,
      description: label.description,
      routing_instructions: label.routingInstructions,
      counterexamples: "",
      application_mode: "auto" as const,
      default_priority: null,
      status: "active" as const,
      created_by: "system" as const,
      is_pinned: existing?.is_pinned ?? false,
      is_hidden: existing?.is_hidden ?? false,
      updated_at: new Date().toISOString(),
    };
  });

  const labelTable = db.from("email_labels") as unknown as {
    upsert?: (
      values: typeof rows,
      options: { onConflict: string },
    ) => Promise<{ error?: { message: string } | null }>;
  };
  if (typeof labelTable.upsert !== "function") {
    return;
  }

  const result = await labelTable.upsert(rows, { onConflict: "user_id,slug" });
  if (result.error) {
    throw new Error(result.error.message);
  }
}
/** Startup only needs category visibility, not default seeding or policy versions. */
export async function listInboxCategorySettings(
  userId: string,
  db: SupabaseLike = createSupabaseAdmin(),
): Promise<EmailLabelSummary[]> {
  const { data, error } = await db
    .from("email_labels")
    .select("*")
    .eq("user_id", userId)
    .eq("status", "active")
    .order("name");
  if (error) throw new Error(error.message);
  return ((data ?? []) as EmailLabelRow[]).map(mapEmailLabelRow);
}
export async function listEmailLabels(
  userId: string,
  options: { status?: EmailLabelStatus } = {},
  db: SupabaseLike = createSupabaseAdmin(),
): Promise<EmailLabelSummary[]> {
  await ensureDefaultEmailLabels(userId, db);
  let query = db
    .from("email_labels")
    .select("*")
    .eq("user_id", userId)
    .order("kind")
    .order("is_pinned", { ascending: false })
    .order("name");
  if (options.status) {
    query = query.eq("status", options.status);
  }
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return hydrateEmailLabelPolicyVersions(
    userId,
    ((data ?? []) as EmailLabelRow[]).map(mapEmailLabelRow),
    db,
  );
}
export async function updateEmailLabel(
  userId: string,
  labelId: string,
  input: Partial<{
    name: string;
    description: string;
    routingInstructions: string;
    counterexamples: string;
    applicationMode: EmailLabelApplicationMode;
    defaultPriority: EmailTriagePriority | null;
    isPinned: boolean;
    isHidden: boolean;
    showInUnfilteredInbox: boolean;
    status: EmailLabelStatus;
  }>,
  db: SupabaseLike = createSupabaseAdmin(),
): Promise<EmailLabelSummary> {
  const label = await getEmailLabel(userId, labelId, db);
  if (label.kind === "system_topic") {
    const allowedFields = new Set(["isPinned", "isHidden"]);
    const attempted = Object.keys(input).filter(
      (key) => input[key as keyof typeof input] !== undefined,
    );
    const disallowed = attempted.filter((key) => !allowedFields.has(key));
    if (disallowed.length > 0) {
      throw new Error(
        `System topic labels can only be pinned or hidden. Disallowed fields: ${disallowed.join(", ")}.`,
      );
    }
  }
  if (input.status === "active" && label.status !== "active") {
    await enforceCustomLabelLimit(userId, db);
  }
  const update: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };
  if (input.name !== undefined) {
    const trimmed = input.name.trim();
    if (!trimmed) throw new Error("Label name is required.");
    if (trimmed.length > MAX_LABEL_NAME_LENGTH)
      throw new Error(
        `Label name must be ${MAX_LABEL_NAME_LENGTH} characters or fewer.`,
      );
    update.name = trimmed;
    const newSlug = slugifyEmailLabel(trimmed);
    if (newSlug !== label.slug) {
      const existing = await getEmailLabelBySlug(userId, newSlug, db);
      if (existing) {
        throw new EmailLabelConflictError(
          `A label named "${existing.name}" (${existing.status}) already uses this identifier.`,
        );
      }
      update.slug = newSlug;
    }
  }
  if (input.description !== undefined) {
    const trimmed = input.description.trim();
    validateEmailLabelField("Description", trimmed, MAX_LABEL_FIELD_LENGTH);
    update.description = trimmed;
  }
  if (input.routingInstructions !== undefined) {
    const trimmed = input.routingInstructions.trim();
    validateEmailLabelField(
      "Routing instructions",
      trimmed,
      MAX_LABEL_FIELD_LENGTH,
    );
    update.routing_instructions = trimmed;
  }
  if (input.counterexamples !== undefined) {
    const trimmed = input.counterexamples.trim();
    validateEmailLabelField("Counterexamples", trimmed, MAX_LABEL_FIELD_LENGTH);
    update.counterexamples = trimmed;
  }
  if (label.kind === "custom") {
    update.application_mode = label.applicationMode === "manual" ? "manual" : "auto";
    update.default_priority = null;
    update.is_hidden = false;
    if (input.isPinned !== undefined) update.is_pinned = input.isPinned;
    if (input.showInUnfilteredInbox !== undefined)
      update.show_in_unfiltered_inbox = input.showInUnfilteredInbox;
  } else {
    if (input.applicationMode !== undefined)
      update.application_mode = input.applicationMode;
    if (input.defaultPriority !== undefined)
      update.default_priority = input.defaultPriority;
    if (input.isPinned !== undefined) update.is_pinned = input.isPinned;
    if (input.isHidden !== undefined) update.is_hidden = input.isHidden;
  }
  if (input.status !== undefined) {
    update.status = input.status;
    update.archived_at =
      input.status === "archived" ? new Date().toISOString() : null;
  }

  const { data, error } = await db
    .from("email_labels")
    .update(update)
    .eq("user_id", userId)
    .eq("id", labelId)
    .select("*")
    .single();

  if (error || !data)
    throw new Error(error?.message ?? "Could not update email label.");
  return mapEmailLabelRow(data as EmailLabelRow);
}
export async function hydrateEmailLabelsForMessages(
  userId: string,
  messageIds: string[],
  db: SupabaseLike = createSupabaseAdmin(),
): Promise<Map<string, EmailLabelSummary[]>> {
  const labelsByMessage = new Map<string, EmailLabelSummary[]>();
  if (messageIds.length === 0) return labelsByMessage;

  const { data, error } = await db
    .from("email_message_labels")
    .select(
      "message_id,source,confidence,reason,assignment_state,decided_at,email_labels(*)",
    )
    .eq("user_id", userId)
    .in("message_id", messageIds);

  if (error) throw new Error(error.message);

  for (const row of (data ?? []) as unknown as EmailMessageLabelRow[]) {
    if (!row.email_labels) continue;
    const label = {
      ...mapEmailLabelRow(row.email_labels),
      source: row.source,
      confidence: row.confidence ?? undefined,
      reason: row.reason || undefined,
      assignmentState: row.assignment_state,
      decidedAt: row.decided_at ?? undefined,
    };
    if (label.kind === "custom" && label.status !== "active") continue;
    labelsByMessage.set(row.message_id, [
      ...(labelsByMessage.get(row.message_id) ?? []),
      label,
    ]);
  }

  return labelsByMessage;
}
export async function getEmailLabelIdsForSlugs(
  userId: string,
  slugs: string[],
  db: SupabaseLike = createSupabaseAdmin(),
) {
  if (slugs.length === 0) return [];
  const { data, error } = await db
    .from("email_labels")
    .select("id")
    .eq("user_id", userId)
    .eq("status", "active")
    .in("slug", slugs);
  if (error) throw new Error(error.message);
  return ((data ?? []) as Array<{ id: string }>).map((row) => row.id);
}
export async function getEmailLabel(
  userId: string,
  labelId: string,
  db: SupabaseLike = createSupabaseAdmin(),
) {
  const { data, error } = await db
    .from("email_labels")
    .select("*")
    .eq("user_id", userId)
    .eq("id", labelId)
    .single();
  if (error || !data)
    throw new Error(error?.message ?? "Email label not found.");
  return (
    await hydrateEmailLabelPolicyVersions(
      userId,
      [mapEmailLabelRow(data as EmailLabelRow)],
      db,
    )
  )[0]!;
}
export async function enforceCustomLabelLimit(
  userId: string,
  db: SupabaseLike,
) {
  const { data, error } = await db
    .from("email_labels")
    .select("id")
    .eq("user_id", userId)
    .eq("kind", "custom")
    .eq("status", "active")
    .limit(31);
  if (error) throw new Error(error.message);
  if ((data ?? []).length >= 30) {
    throw new Error("You can have up to 30 active custom email labels.");
  }
}
export function mapEmailLabelRow(row: EmailLabelRow): EmailLabelSummary {
  const activePolicyVersionId = row.active_policy_version_id ?? undefined;
  const pendingPolicyVersionId = row.pending_policy_version_id ?? undefined;
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    kind: row.kind,
    description: row.description,
    routingInstructions: row.routing_instructions,
    counterexamples: row.counterexamples,
    applicationMode: row.application_mode,
    defaultPriority: row.default_priority ?? undefined,
    status: row.status,
    createdBy: row.created_by,
    isPinned: row.is_pinned,
    isHidden: row.is_hidden ?? false,
    showInUnfilteredInbox: row.show_in_unfiltered_inbox ?? true,
    archivedAt: row.archived_at ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    activePolicyVersionId,
    pendingPolicyVersionId,
    matchingStatus: pendingPolicyVersionId
      ? activePolicyVersionId
        ? "active_with_pending"
        : "pending_confirmation"
      : activePolicyVersionId
        ? "active"
        : "legacy",
  };
}
async function hydrateEmailLabelPolicyVersions(
  userId: string,
  labels: EmailLabelSummary[],
  db: SupabaseLike,
): Promise<EmailLabelSummary[]> {
  const versionIds = Array.from(
    new Set(
      labels
        .flatMap((label) => [
          label.activePolicyVersionId,
          label.pendingPolicyVersionId,
        ])
        .filter((id): id is string => Boolean(id)),
    ),
  );
  if (versionIds.length === 0) return labels;
  const { data, error } = await db
    .from("email_label_policy_versions")
    .select("*")
    .eq("user_id", userId)
    .in("id", versionIds);
  if (error) throw new Error(error.message);
  const versions = new Map(
    ((data ?? []) as EmailLabelPolicyVersionRow[]).map((row) => [row.id, row]),
  );
  return labels.map((label): EmailLabelSummary => {
    const pendingId = label.pendingPolicyVersionId;
    const active = label.activePolicyVersionId
      ? versions.get(label.activePolicyVersionId)
      : undefined;
    const pending = pendingId ? versions.get(pendingId) : undefined;
    return {
      ...label,
      ...(active
        ? {
            activePolicy: parseCompiledEmailLabelPolicy(active.compiled_policy),
          }
        : {}),
      ...(pending
        ? { pendingPolicy: mapEmailLabelPolicyVersionRow(pending) }
        : {}),
      matchingStatus: pending
        ? pending.status === "failed"
          ? active
            ? "active_with_compile_failed"
            : "compile_failed"
          : active
            ? "active_with_pending"
            : "pending_confirmation"
        : active
          ? "active"
          : "legacy",
    };
  });
}
export function mapEmailLabelPolicyVersionRow(
  row: EmailLabelPolicyVersionRow,
): EmailLabelPolicyVersionSummary {
  return {
    id: row.id,
    labelId: row.label_id,
    definition: row.definition,
    counterexamples: row.counterexamples,
    definitionHash: row.definition_hash,
    compilerVersion: row.compiler_version === 2 ? 2 : 1,
    policy: parseCompiledEmailLabelPolicy(row.compiled_policy),
    status: row.status,
    previewStatus: row.preview_status,
    previewTotal: row.preview_total,
    previewCompleted: row.preview_completed,
    previewMatched: row.preview_matched,
    clarificationOptions: Array.isArray(row.clarification_options)
      ? row.clarification_options
          .filter((item): item is string => typeof item === "string")
          .map((item) => item.trim().slice(0, 160))
          .filter(Boolean)
          .slice(0, 4)
      : undefined,
    clarification: row.clarification ?? undefined,
    failureCode:
      row.failure_code === "clarification_required" ||
      row.failure_code === "runtime_contract_failure" ||
      row.failure_code === "runtime_failure" ||
      row.failure_code === "invalid_policy" ||
      row.failure_code === "entitlement_required"
        ? row.failure_code
        : undefined,
    createdAt: row.created_at,
    confirmedAt: row.confirmed_at ?? undefined,
  };
}
export function slugifyEmailLabel(name: string) {
  return (
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || `label-${Date.now()}`
  );
}
