import type { WorkspaceProposalBatch } from "@/lib/proposal-types";
import type { GeneratedRow } from "@/lib/supabase/row";
type GeneratedProposalRow = GeneratedRow<"workspace_proposal_batches">;
type RequiredProposalColumns = "id" | "title" | "summary" | "reason" | "dedupe_key" | "created_at" | "updated_at";
/** Older workspace snapshots can omit columns introduced after the original proposal format. */
export type WorkspaceProposalBatchRow =
  Pick<GeneratedProposalRow, RequiredProposalColumns> &
  Partial<Omit<GeneratedProposalRow, RequiredProposalColumns | "status" | "source_type" | "user_edited_fields" | "proposal_revision" | "conversation_revision">> & {
    source_type: WorkspaceProposalBatch["sourceType"];
    status: WorkspaceProposalBatch["status"];
    user_edited_fields?: GeneratedProposalRow["user_edited_fields"] | null;
    proposal_revision?: GeneratedProposalRow["proposal_revision"] | null;
    conversation_revision?: GeneratedProposalRow["conversation_revision"] | null;
  };
export function proposalAdmissionComplete(row: Pick<WorkspaceProposalBatchRow, "suggestion_admission_required">) {
  return row.suggestion_admission_required !== true;
}
export function proposalBatchFromRow(
  row: WorkspaceProposalBatchRow,
): WorkspaceProposalBatch {
  return {
    id: row.id,
    sourceType: row.source_type,
    sourceId: row.source_id ?? undefined,
    sourceMessageId: row.source_message_id ?? undefined,
    conversationKey: row.conversation_key ?? undefined,
    canonicalIdentityKey: row.canonical_identity_key ?? undefined,
    primaryItemKind: row.primary_item_kind ?? undefined,
    topicKey: row.topic_key ?? undefined,
    proposalRevision: row.proposal_revision ?? 1,
    canonicalizedAt: row.canonicalized_at ?? undefined,
    userEditedFields: row.user_edited_fields ?? [],
    title: row.title,
    summary: row.summary,
    reason: row.reason,
    confidence: row.confidence ?? undefined,
    dedupeKey: row.dedupe_key,
    status: row.status,
    suppressRuleKey: row.suppress_rule_key ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    resolvedAt: row.resolved_at ?? undefined,
  };
}
