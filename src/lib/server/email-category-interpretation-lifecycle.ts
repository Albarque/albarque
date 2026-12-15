import type { CompiledEmailLabelPolicy as CompiledEmailLabelIntentPolicy, EmailLabelPolicyVersionSummary, EmailLabelSummary } from "@/lib/types";
import { emailLabelDefinitionHash, parseCompiledEmailLabelIntent } from "./email-label-intent";
import { requireAiAccess } from "./ai-capabilities";
import { parseCompiledMailPolicyV2 } from "./email-policy-engine";
import { categoryPreviewSnippet } from "./email-category-preview-snippet";
import { createSupabaseAdmin } from "./supabase-admin";
import { getEmailLabel, updateEmailLabel } from "./email-triage-label-store";
import { EmailLabelConflictError } from "./email-triage-types";
type SupabaseLike = ReturnType<typeof createSupabaseAdmin>;
type EmailLabelPolicyVersionRow = {
  id: string;
  label_id: string;
  definition: string;
  counterexamples: string;
  definition_hash: string;
  compiler_version: number;
  compiled_policy: unknown;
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
type PreviewMessageRow = {
  matched: boolean;
  match_confidence?: number | null;
  match_reason?: string | null;
  email_messages?: {
    id: string;
    sender: string;
    subject: string;
    received_at: string;
    text_body?: string | null;
    html_body?: string | null;
  } | null;
};
export type CategoryInterpretationPreview = {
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
export type CategoryInterpretationState =
  | "compiling"
  | "clarification"
  | "preview"
  | "ready"
  | "failure"
  | "activation";
const MAX_LABEL_FIELD_LENGTH = 2000;
function parseCompiledPolicy(value: unknown): CompiledEmailLabelIntentPolicy | undefined {
  return parseCompiledEmailLabelIntent(value)
    ?? parseCompiledMailPolicyV2(value) as CompiledEmailLabelIntentPolicy | undefined;
}
function mapPolicyVersion(row: EmailLabelPolicyVersionRow): EmailLabelPolicyVersionSummary {
  return {
    id: row.id,
    labelId: row.label_id,
    definition: row.definition,
    counterexamples: row.counterexamples,
    definitionHash: row.definition_hash,
    compilerVersion: row.compiler_version === 2 ? 2 : 1,
    policy: parseCompiledPolicy(row.compiled_policy),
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
    failureCode: row.failure_code === "clarification_required"
      || row.failure_code === "runtime_contract_failure"
      || row.failure_code === "runtime_failure"
      || row.failure_code === "invalid_policy"
      || row.failure_code === "entitlement_required"
      ? row.failure_code
      : undefined,
    createdAt: row.created_at,
    confirmedAt: row.confirmed_at ?? undefined
  };
}
function lifecycleRpcError(error: { message?: string } | null | undefined, fallback: string): never {
  const message = error?.message ?? fallback;
  if (
    /stale|cannot be|archived|not found|before deleting/i.test(message) ||
    message === "Matching instructions are too long" ||
    message === "Counterexamples are too long"
  ) {
    throw new EmailLabelConflictError(message);
  }
  throw new Error(message);
}
export function normalizeCategoryInterpretationState(version: EmailLabelPolicyVersionSummary): CategoryInterpretationState {
  if (version.status === "active") return "activation";
  if (version.failureCode === "clarification_required") return "clarification";
  if (version.status === "failed" || version.previewStatus === "failed") return "failure";
  if (version.status === "ready" && version.previewStatus === "succeeded") return "ready";
  if (version.status === "previewing" || version.previewStatus === "running") return "preview";
  return "compiling";
}
export async function startOrReplaceCategoryInterpretation(
  userId: string,
  labelId: string,
  input: { definition: string; counterexamples?: string; expectedPendingVersionId?: string | null },
  db: SupabaseLike = createSupabaseAdmin()
) {
  await requireAiAccess(userId, db);
  const label = await getEmailLabel(userId, labelId, db);
  if (label.kind !== "custom") throw new Error("Only customized categories can be interpreted.");

  const definition = input.definition.trim();
  const counterexamples = input.counterexamples?.trim() ?? "";
  if (!definition) throw new Error("Category matching instructions are required.");
  if (definition.length > MAX_LABEL_FIELD_LENGTH) throw new EmailLabelConflictError(`Matching instructions must be ${MAX_LABEL_FIELD_LENGTH} characters or fewer.`);
  if (counterexamples.length > MAX_LABEL_FIELD_LENGTH) throw new EmailLabelConflictError(`Counterexamples must be ${MAX_LABEL_FIELD_LENGTH} characters or fewer.`);
  if (typeof db.rpc !== "function") throw new Error("Atomic category-policy interpretation is unavailable.");

  const { data, error } = await db.rpc("om_begin_or_replace_email_label_policy_version", {
    p_user_id: userId,
    p_label_id: labelId,
    p_definition: definition,
    p_counterexamples: counterexamples,
    p_definition_hash: emailLabelDefinitionHash(definition, counterexamples),
    // The caller observed version is the optimistic-concurrency contract.
    p_expected_pending_version_id: input.expectedPendingVersionId ?? null
  });
  if (error || !data) lifecycleRpcError(error, "Could not start category interpretation.");
  return mapPolicyVersion(data as EmailLabelPolicyVersionRow);
}
export async function readCategoryInterpretation(
  userId: string,
  labelId: string,
  versionId: string,
  db: SupabaseLike = createSupabaseAdmin()
): Promise<CategoryInterpretationPreview & { lifecycleState: CategoryInterpretationState }> {
  const { data, error } = await db.from("email_label_policy_versions").select("*")
    .eq("user_id", userId).eq("label_id", labelId).eq("id", versionId).single();
  if (error || !data) throw new Error(error?.message ?? "Category interpretation not found.");

  const { data: jobData, error: jobsError } = await db.from("email_label_policy_jobs")
    .select("message_id,matched,match_confidence,match_reason,email_messages(id,sender,subject,received_at,text_body,html_body)")
    .eq("user_id", userId).eq("label_id", labelId).eq("policy_version_id", versionId)
    .eq("job_kind", "preview").eq("status", "succeeded").eq("matched", true);
  if (jobsError) throw new Error(jobsError.message);

  const version = mapPolicyVersion(data as EmailLabelPolicyVersionRow);
  const messages = ((jobData ?? []) as unknown as PreviewMessageRow[]).flatMap((job) => job.email_messages ? [{
    id: job.email_messages.id,
    sender: job.email_messages.sender,
    subject: job.email_messages.subject,
    receivedAt: job.email_messages.received_at,
    snippet: categoryPreviewSnippet(job.email_messages),
    ...(job.match_confidence == null ? {} : { confidence: job.match_confidence }),
    reason: job.match_reason ?? "Matched the confirmed category interpretation."
  }] : []);
  return {
    version,
    lifecycleState: normalizeCategoryInterpretationState(version),
    boundedTo: { days: 30, messages: 100 },
    messages
  };
}
export async function activateCategoryInterpretation(
  userId: string,
  labelId: string,
  versionId: string,
  db: SupabaseLike = createSupabaseAdmin()
) {
  if (typeof db.rpc !== "function") throw new Error("Atomic category-policy activation is unavailable.");
  const { data, error } = await db.rpc("om_activate_email_label_policy_version", {
    p_user_id: userId,
    p_label_id: labelId,
    p_policy_version_id: versionId
  });
  if (error || !data) lifecycleRpcError(error, "Could not activate category interpretation.");
  const [{ version }, label] = await Promise.all([
    readCategoryInterpretation(userId, labelId, versionId, db),
    getEmailLabel(userId, labelId, db)
  ]);
  return { version, label };
}
export async function discardCategoryDraft(
  userId: string,
  labelId: string,
  db: SupabaseLike = createSupabaseAdmin()
) {
  const label = await getEmailLabel(userId, labelId, db);
  if (label.kind !== "custom") throw new Error("Only customized categories can be deleted.");
  if (label.status !== "archived" && label.status !== "proposed") {
    throw new EmailLabelConflictError("Archive this category before deleting it permanently.");
  }
  if (typeof db.rpc !== "function") throw new Error("Atomic category draft deletion is unavailable.");
  const { error } = await db.rpc("om_discard_email_label_draft", { p_user_id: userId, p_label_id: labelId });
  if (error) lifecycleRpcError(error, "Could not delete category draft.");
  return label;
}
export async function archiveCategoryInterpretation(
  userId: string,
  labelId: string,
  db: SupabaseLike = createSupabaseAdmin()
): Promise<EmailLabelSummary> {
  const label = await getEmailLabel(userId, labelId, db);
  if (label.kind !== "custom") throw new Error("Only customized categories can be archived.");
  if (typeof db.rpc !== "function") throw new Error("Atomic category archive is unavailable.");
  const { data, error } = await db.rpc("om_archive_email_label_with_rules", {
    p_user_id: userId,
    p_label_id: labelId
  });
  if (error || !data) lifecycleRpcError(error, "Could not archive email category.");
  return getEmailLabel(userId, labelId, db);
}
export async function restoreCategoryInterpretation(
  userId: string,
  labelId: string,
  db: SupabaseLike = createSupabaseAdmin()
) {
  const label = await getEmailLabel(userId, labelId, db);
  if (label.kind !== "custom" || label.status !== "archived") {
    throw new EmailLabelConflictError("Only archived customized categories can be restored.");
  }
  return updateEmailLabel(userId, labelId, { status: "active" }, db);
}
