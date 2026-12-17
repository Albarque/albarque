import { linkableMutation } from "../proposal-link";
import type { KnowledgeReviewRevision } from "@/lib/memory-reconciliation";
import type { BookedTravelOccurrence } from "@/lib/booked-travel-occurrence";
import { existingCalendarProposalIds, matchesExistingCalendarItem } from "./calendar-proposal-admission";
import { parseEmailEvidenceExcerpt } from "@/lib/proposal-evidence";
import { proposalEvidenceConflicts } from "@/lib/proposal-integration";
import { canonicalSuggestionId, suggestionReviewGroups } from "./suggestion-identity";
import type { SuggestionDuplicateGroup } from "@/lib/suggestion-identity";
import { mutationDestination } from "@/lib/contextual-review";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CanonicalMemoryEntry, CanonicalMemorySection, EmailProvider, EmailTriagePriority, ProposalConversationSummary, ProposalDependency, ProposalFieldEvidence, ProposalMatchCandidate, ProposalSource, ProposalSummary, ProposedWorkspaceMutation, WorkspaceAppliedMutationRef, WorkspaceProposalBatch } from "@/lib/types";
import { applyWorkspaceMutationBatchTransaction, approvePendingMutation } from "./workspace-mutation-store";
import { rejectMemorySuggestion } from "./canonical-memory";
import { getCalendarConnectorStatus } from "./calendar-connector";
import { syncAlbarqueCalendarItemToGoogle } from "./google-calendar";
import { syncWorkspaceTaskIntegrations } from "./task-integrations";
import { createSupabaseAdmin } from "./supabase-admin";
import { getCalendarItemsForUser, type PendingWorkspaceMutationRow } from "./workspace-store";
import type { CalendarReviewEvent } from "@/lib/types";
import { calendarGapSettings } from "./calendar-gaps";
import { proposalAdmissionComplete, proposalBatchFromRow, type WorkspaceProposalBatchRow } from "./proposal-batch-row";
import { reviewPacketLapsed } from "@/lib/review-lapse";
import { assertNoteSnapshotsCurrent, currentNotesFor, NoteChangedError } from "./note-edit-snapshot";
import { checkCalendarRanges } from "./workspace-mutation-store";
import { canUseRpc } from "./database-rpc";
type SupabaseLike = Pick<SupabaseClient, "from">;
const REVIEW_PACKET_QUERY_CHUNK_SIZE = 40;
type SupabaseArrayQuery<T> = PromiseLike<{
  data: T[] | null;
  error: { message: string } | null;
}>;
async function loadRowsInChunks<T>(
  values: readonly string[],
  loadChunk: (chunk: string[]) => SupabaseArrayQuery<T>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let start = 0; start < values.length; start += REVIEW_PACKET_QUERY_CHUNK_SIZE) {
    rows.push(
      ...(await checkedArray(
        loadChunk(values.slice(start, start + REVIEW_PACKET_QUERY_CHUNK_SIZE)),
      )),
    );
  }
  return rows;
}
type ReviewPacketAction =
  | "approve_selected"
  | "reject"
  | "reject_selected"
  | "supersede"
  | "update_selection"
  | "update_item"
  | "suppress_similar"
  | "merge"
  | "keep_separate";
type ReviewPacketStatus = WorkspaceProposalBatch["status"];
type ReviewEmailMessageRow = {
  id: string;
  provider?: EmailProvider | null;
  sender: string;
  subject: string;
  triage_summary?: string | null;
  triage_priority?: EmailTriagePriority | null;
  card_preview?: string | null;
  received_at: string;
};
type ReviewPacketEmailSource = {
  id: string;
  provider?: EmailProvider;
  sender: string;
  subject: string;
  summary: string;
  overview: string;
  priority?: EmailTriagePriority;
  preview: string;
  receivedAt: string;
};
type ReviewPacketSource = {
  type: WorkspaceProposalBatch["sourceType"];
  id?: string;
  messageId?: string;
  email?: ReviewPacketEmailSource;
};
type ReviewPacketSourceRow = {
  id?: string;
  proposal_batch_id: string;
  email_message_id?: string | null;
  source_type?: ProposalSource["type"] | null;
  source_key?: string | null;
  source_id?: string | null;
  source_label?: string | null;
  conversation_key?: string | null;
  sender_identity?: string | null;
  relation?: ProposalSource["relation"] | null;
};
type ReviewMemoryEntryRow = {
  id: string;
  proposal_batch_id: string | null;
  section: CanonicalMemorySection;
  topic_title?: string | null;
  topic_key?: string | null;
  revision?: number | null;
  body_md: string;
  normalized_key: string;
  status: CanonicalMemoryEntry["status"];
  confidence: CanonicalMemoryEntry["confidence"];
  sensitivity: CanonicalMemoryEntry["sensitivity"];
  source_type: CanonicalMemoryEntry["sourceType"];
  source_label: string | null;
  reason: string | null;
  created_by: CanonicalMemoryEntry["createdBy"];
  first_observed_at: string;
  last_observed_at: string;
  last_reviewed_at?: string | null;
  created_at: string;
  updated_at: string;
};
type ReviewProposalFieldEvidenceRow = {
  id: string;
  proposal_batch_id: string;
  mutation_id?: string | null;
  source_link_id: string;
  field_path: string;
  evidence_excerpt: string;
  evidence_value?: unknown;
  confidence?: number | null;
};
type ReviewProposalDependencyRow = {
  id: string;
  proposal_batch_id: string;
  depends_on_proposal_batch_id: string;
  relation: ProposalDependency["relation"];
};
type ReviewProposalMatchRow = {
  id: string;
  proposal_batch_id: string;
  candidate_proposal_batch_id: string;
  status: ProposalMatchCandidate["status"];
  reason: string;
  confidence?: number | null;
};
type ReviewPacketDependency = {
  mutationId: string;
  dependsOnMutationIds: string[];
  missingSelectedDependencyIds: string[];
  selected: boolean;
  selectable: boolean;
};
export type ProposalCalendarSyncOutcome = {
  calendarItemId: string;
  status: "synced" | "missing" | "not_connected" | "disabled" | "failed";
  error?: string;
};
export type ReviewPacketUpdateResult = {
  packet: ReviewPacket;
  calendarSync: ProposalCalendarSyncOutcome[];
  taskSync?: Array<{
    taskId: string;
    status?: string;
    googleTask?: unknown;
    calendar?: unknown;
    error?: string;
  }>;
};
export type ReviewPacket = ProposalSummary & {
  /** The priority of the email it came from. Today shows an unrequested Proposal only when this is high. */
  priority?: EmailTriagePriority;
  currentCalendarItems?: CalendarReviewEvent[];
  currentNotes?: import("@/lib/types").ReviewNoteSnapshot[];
  calendarTimeZone?: string;
  duplicateGroup?: SuggestionDuplicateGroup;
  identityConflicts?: import("@/lib/suggestion-identity").SuggestionValueConflict[];
  source: ReviewPacketSource;
  /** Email evidence retained for preview compatibility. */
  sources: ReviewPacketEmailSource[];
  /** Every generalized evidence source for this canonical Proposal. */
  proposalSources: ProposalSource[];
  sourceCount: number;
  fieldEvidence: ProposalFieldEvidence[];
  proposalDependencies: ProposalDependency[];
  possibleDuplicates: ProposalMatchCandidate[];
  conflicts: Array<{ field: string; existingValue: unknown; incomingValue: unknown }>;
  mutations: ProposedWorkspaceMutation[];
  knowledgeSuggestions: CanonicalMemoryEntry[];
  selectedMutationIds: string[];
  dependencies: ReviewPacketDependency[];
  canApproveSelected: boolean;
};
type KnowledgeApprovalSnapshot = {
  expectedUpdatedAt?: string;
  expectedKnowledgeRevisions?: KnowledgeReviewRevision[];
};
type ReviewPacketPatch = KnowledgeApprovalSnapshot & {
  action: ReviewPacketAction;
  selectedMutationIds?: string[];
  mutationId?: string;
  schedule?: { startsAt: string; endsAt: string };
  title?: string;
  suppressRuleKey?: string;
  matchId?: string;
  candidateProposalId?: string;
  acceptedDependencyProposalIds?: string[];
};
class ReviewPacketNotFoundError extends Error {
  constructor(packetId: string) {
    super(`Review packet ${packetId} was not found.`);
    this.name = "ReviewPacketNotFoundError";
  }
}
class ReviewPacketConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReviewPacketConflictError";
  }
}
export class ReviewPacketValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReviewPacketValidationError";
  }
}
export class ReviewPacketDependencyError extends ReviewPacketValidationError {
  readonly blockedMutationIds: string[];

  constructor(blockedMutationIds: string[]) {
    super(
      "Selected review mutations are missing required selected dependencies.",
    );
    this.name = "ReviewPacketDependencyError";
    this.blockedMutationIds = blockedMutationIds;
  }
}
export async function listReviewPackets(
  userId: string,
  options: { statuses?: ReviewPacketStatus[] } = {},
  db: SupabaseLike = createSupabaseAdmin(),
  visibility: { includePendingEmpty?: boolean } = {},
): Promise<ReviewPacket[]> {
  const statuses = options.statuses ?? ["pending", "partially_approved"];
  const batches = await checkedArray<WorkspaceProposalBatchRow>(
    db
      .from("workspace_proposal_batches")
      .select("*")
      .eq("user_id", userId)
      .in("status", statuses)
      .order("created_at", { ascending: false }),
  );

  const packets = (await hydrateReviewPackets(userId, batches.filter(proposalAdmissionComplete), db)).filter(p => !p.duplicateGroup || p.duplicateGroup.leaderId === p.id);
  return visibility.includePendingEmpty
    ? packets
    : packets.filter((packet) => !isPendingEmptyReviewPacket(packet));
}
/** Task feed candidates omit unrelated review evidence and knowledge hydration. */
export async function listTaskSuggestionCandidates(userId: string, db: SupabaseLike) {
  const batches = await checkedArray<{id: string; title: string; suggestion_admission_required?: boolean}>(db.from("workspace_proposal_batches").select("id,title,suggestion_admission_required").eq("user_id", userId).in("status", ["pending", "partially_approved"]));
  const mutations = await loadRowsInChunks<PendingWorkspaceMutationRow>(batches.map(b => b.id), chunk => db.from("pending_workspace_mutations").select("id,kind,payload,proposal_batch_id,selected,user_edited_fields").eq("user_id", userId).eq("kind", "create_task").in("proposal_batch_id", chunk));
  const byBatch = new Map<string, ProposedWorkspaceMutation[]>();
  for (const row of mutations) {
    if (!row.proposal_batch_id) continue;
    const mutation = pendingMutationFromRow(row);
    byBatch.set(row.proposal_batch_id, [...(byBatch.get(row.proposal_batch_id) ?? []), mutation]);
  }
  return batches.filter(proposalAdmissionComplete).map(b => ({...b, mutations: byBatch.get(b.id) ?? []})).filter(b => b.mutations.some(m => m.selected !== false));
}
export async function getReviewPacketsByIds(userId: string, ids: string[], db: SupabaseLike) {
  if (!ids.length) return [];
  const batches = await checkedArray<WorkspaceProposalBatchRow>(db.from("workspace_proposal_batches").select("*").eq("user_id", userId).in("id", ids).in("status", ["pending", "partially_approved"]));
  return hydrateReviewPackets(userId, batches.filter(proposalAdmissionComplete), db);
}
export async function getReviewPacket(
  userId: string,
  packetId: string,
  db: SupabaseLike = createSupabaseAdmin(),
): Promise<ReviewPacket> {
  packetId = await canonicalSuggestionId(userId, packetId, db);
  const batch = await checkedMaybe<WorkspaceProposalBatchRow>(
    db
      .from("workspace_proposal_batches")
      .select("*")
      .eq("user_id", userId)
      .eq("id", packetId)
      .maybeSingle(),
  );

  if (!batch) {
    throw new ReviewPacketNotFoundError(packetId);
  }
  if (!proposalAdmissionComplete(batch)) throw new ReviewPacketConflictError("This suggestion is still being checked. Refresh shortly.");

  const [packet] = await hydrateReviewPackets(userId, [batch], db);
  if (packet.status !== "pending" && packet.status !== "partially_approved") return packet;
  const calendarIds = packet.mutations.flatMap(mutation => mutation.kind === "update_calendar_item" ? [mutation.calendarItemId] : []);
  const hasNoteEdits = packet.mutations.some(mutation => mutation.kind === "update_note");
  const hasCalendar = calendarIds.length > 0 || packet.mutations.some(mutation => mutation.kind === "create_calendar_item");
  if (!hasCalendar && !hasNoteEdits) return packet;
  const [events, calendarSettings, notes] = await Promise.all([
    calendarIds.length ? getCalendarItemsForUser(userId, [...new Set(calendarIds)], db).catch(() => []) : [],
    hasCalendar ? calendarGapSettings(userId, db).catch(() => null) : null,
    // The notes being edited, so the review can show the change.
    hasNoteEdits ? currentNotesFor(userId, packet.mutations, db as never).catch(() => []) : [],
  ]);
  return {
    ...packet,
    ...(hasCalendar ? {
      calendarTimeZone: calendarSettings?.time_zone || undefined,
      currentCalendarItems: events.map(({ id, title, startsAt, endsAt, allDay, location }) => ({ id, title, startsAt, endsAt, allDay, location })),
    } : {}),
    ...(hasNoteEdits ? { currentNotes: notes } : {}),
  };
}
export async function updateReviewPacket(
  userId: string,
  packetId: string,
  input: unknown,
  db: SupabaseLike = createSupabaseAdmin(),
  options: { taskOnly?: boolean; mutationOnly?: boolean; contextual?: boolean } = {},
): Promise<ReviewPacketUpdateResult> {
  if (isRecord(input) && input.action === "link_existing") {
    const packet = await getReviewPacket(userId, packetId, db);
    const mutation = linkableMutation(packet);
    if (!mutation || mutation.id !== input.linkMutationId || packet.updatedAt !== input.expectedUpdatedAt ||
        typeof input.linkId !== "string" || typeof input.linkVersion !== "string" || !canUseRpc(db) ||
        (input.destination && mutationDestination(mutation.kind) !== input.destination))
      throw new ReviewPacketConflictError("Record or proposal changed. Reopen and review it.");
    const {data,error} = await db.rpc("om_link_existing_proposal",{
      p_user:userId, p_proposal:packet.id, p_expected:packet.updatedAt, p_mutation:mutation.id,
      p_target:input.linkId, p_revision:input.linkVersion,
    });
    if (error || data !== true) throw new ReviewPacketConflictError("Record or proposal changed. Reopen and review it.");
    return {packet:await getReviewPacket(userId,packetId,db),calendarSync:[]};
  }
  const patch = normalizeReviewPacketPatch(input);
  const packet = await getReviewPacket(userId, packetId, db);

  if (patch.expectedUpdatedAt && patch.expectedUpdatedAt !== packet.updatedAt) {
    throw new ReviewPacketConflictError(
      "Review packet changed. Refresh and retry.",
    );
  }
  assertPacketActionable(packet);

  if (patch.action === "update_selection") {
    if (!patch.selectedMutationIds) {
      throw new ReviewPacketValidationError(
        "selectedMutationIds is required when updating selection.",
      );
    }
    await setReviewPacketSelection(
      userId,
      packet,
      patch.selectedMutationIds,
      db,
    );
    return {
      packet: await getReviewPacket(userId, packetId, db),
      calendarSync: [],
    };
  }

  if (patch.action === "update_item") {
    if (!patch.mutationId || !patch.title) {
      throw new ReviewPacketValidationError(
        "mutationId and title are required when updating a proposal item.",
      );
    }
    await updateReviewPacketItem(
      userId,
      packet,
      patch.mutationId,
      patch.title,
      db,
      patch.schedule,
    );
    return {
      packet: await getReviewPacket(userId, packetId, db),
      calendarSync: [],
    };
  }

  if (patch.action === "reject_selected") {
    if (!patch.expectedUpdatedAt || !patch.selectedMutationIds?.length || !canUseRpc(db)) throw new ReviewPacketValidationError("Select current suggestions to dismiss.");
    const { error } = await db.rpc("om_dismiss_review_selection", {p_user_id: userId, p_id: packet.id, p_expected: patch.expectedUpdatedAt, p_ids: patch.selectedMutationIds});
    if (error) throw new ReviewPacketValidationError(error.message);
    return {packet: await getReviewPacket(userId, packetId, db), calendarSync: []};
  }

  if (patch.action === "reject") {
    await closeReviewPacket(userId, packet, "rejected", db);
    return {
      packet: await getReviewPacket(userId, packetId, db),
      calendarSync: [],
    };
  }

  if (patch.action === "suppress_similar") {
    await closeReviewPacket(userId, packet, "rejected", db, {
      suppressRuleKey: patch.suppressRuleKey,
    });
    return {
      packet: await getReviewPacket(userId, packetId, db),
      calendarSync: [],
    };
  }

  if (patch.action === "supersede") {
    await closeReviewPacket(userId, packet, "superseded", db);
    return {
      packet: await getReviewPacket(userId, packetId, db),
      calendarSync: [],
    };
  }

  if (["merge","keep_separate"].includes(patch.action) && packet.duplicateGroup) throw new ReviewPacketValidationError("Use the version-checked Same or Keep separate controls for this group.");

  if (patch.action === "keep_separate") {
    if (!patch.matchId) {
      throw new ReviewPacketValidationError("matchId is required to keep Proposals separate.");
    }
    await checked(
      db
        .from("workspace_proposal_match_candidates")
        .update({
          status: "kept_separate",
          decided_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("user_id", userId)
        .eq("proposal_batch_id", packet.id)
        .eq("id", patch.matchId),
    );
    await touchReviewPacket(userId, packet.id, db);
    return {
      packet: await getReviewPacket(userId, packetId, db),
      calendarSync: [],
    };
  }

  if (patch.action === "merge") {
    if (!patch.matchId || !patch.candidateProposalId) {
      throw new ReviewPacketValidationError(
        "matchId and candidateProposalId are required to merge Proposals.",
      );
    }
    if (!canUseRpc(db)) {
      throw new ReviewPacketValidationError(
        "Proposal merge requires the canonical merge transaction.",
      );
    }
    const { error } = await db.rpc("om_merge_workspace_proposals", {
      p_user_id: userId,
      p_target_proposal_id: packet.id,
      p_candidate_proposal_id: patch.candidateProposalId,
      p_match_id: patch.matchId,
    });
    if (error) throw new Error(error.message);
    return {
      packet: await getReviewPacket(userId, packetId, db),
      calendarSync: [],
    };
  }

  if (packet.duplicateGroup) throw new ReviewPacketConflictError("Choose Same or Keep separate before approving this review group.");
  if (packet.identityConflicts?.length) throw new ReviewPacketConflictError("Resolve conflicting values before approving this suggestion.");
  const requestedIds = patch.selectedMutationIds ?? packet.selectedMutationIds;
  if (packet.mutations.some(m => requestedIds.includes(m.id) && m.contactReconciliation && ["clarification", "existing_update"].includes(m.contactReconciliation.classification) && !m.contactReconciliation.resolved)) throw new ReviewPacketValidationError("Answer the relationship question before approving this suggestion.");

  return approveSelectedReviewPacket(
    userId,
    packet,
    patch.selectedMutationIds,
    patch.acceptedDependencyProposalIds,
    db,
    options.taskOnly || options.mutationOnly || false,
    options.contextual ?? false,
    patch,
  );
}
export function reviewApiErrorResponse(error: unknown) {
  if (error instanceof Error && /already saved|already exists|identity changed|admission is incomplete|Same or Keep separate|conflicting values/i.test(error.message)) return {status:409,body:{error:error.message}};
  if (error instanceof ReviewPacketNotFoundError) {
    return { status: 404, body: { error: error.message } };
  }
  if (error instanceof ReviewPacketConflictError) {
    return { status: 409, body: { error: error.message } };
  }
  if (error instanceof ReviewPacketDependencyError) {
    return {
      status: 400,
      body: {
        error: error.message,
        blockedMutationIds: error.blockedMutationIds,
      },
    };
  }
  if (error instanceof ReviewPacketValidationError) {
    return { status: 400, body: { error: error.message } };
  }
  return {
    status: 500,
    body: { error: error instanceof Error ? error.message : String(error) },
  };
}
export function reviewPacketFromRows(
  batchRow: WorkspaceProposalBatchRow,
  mutationRows: PendingWorkspaceMutationRow[],
  messageRow?: ReviewEmailMessageRow,
  sourceMessageRows: ReviewEmailMessageRow[] = [],
  knowledgeRows: ReviewMemoryEntryRow[] = [],
): ReviewPacket {
  const batch = proposalBatchFromRow(batchRow);
  const sourceRows =
    sourceMessageRows.length > 0
      ? sourceMessageRows
      : messageRow
        ? [messageRow]
        : [];
  const sources = uniqueReviewPacketSources(sourceRows).sort((left, right) =>
    right.receivedAt.localeCompare(left.receivedAt),
  );
  const primarySource =
    sources.find((source) => source.id === batch.sourceMessageId) ?? sources[0];
  const mutations = mutationRows
    .map(pendingMutationFromRow)
    .sort(
      (left, right) =>
        (left.sequenceNo ?? 0) - (right.sequenceNo ?? 0) ||
        left.id.localeCompare(right.id),
    );
  const selectedMutationIds = mutations
    .filter((mutation) => mutation.selected !== false)
    .map((mutation) => mutation.id);
  const dependencies = getReviewPacketDependencies(
    mutations,
    selectedMutationIds,
  );
  const knowledgeSuggestions = knowledgeRows.map(reviewMemoryEntryFromRow);

  return {
    ...batch,
    priority: (batchRow.source_priority as EmailTriagePriority | null) ?? primarySource?.priority,
    source: {
      type: batch.sourceType,
      id: batch.sourceId,
      messageId: batch.sourceMessageId,
      email: primarySource,
    },
    sources,
    proposalSources: sources.map((source) => ({
      id: source.id,
      type: "email",
      sourceKey: source.id,
      sourceId: source.id,
      label: source.sender,
      relation: source.id === batch.sourceMessageId ? "source" : "evidence",
      emailMessageId: source.id,
      conversationKey: batch.conversationKey,
      senderIdentity: source.sender,
      provider: source.provider,
      subject: source.subject,
      overview: source.overview,
      preview: source.preview,
      receivedAt: source.receivedAt,
    })),
    sourceCount: sources.length || (batch.sourceMessageId ? 1 : 0),
    fieldEvidence: [],
    proposalDependencies: [],
    possibleDuplicates: [],
    conflicts: [],
    mutations,
    knowledgeSuggestions,
    selectedMutationIds,
    dependencies,
    canApproveSelected:
      knowledgeSuggestions.some((entry) => entry.status === "suggested") ||
      (selectedMutationIds.length > 0 &&
        dependencies
          .filter((dependency) => dependency.selected)
          .every(
            (dependency) =>
              dependency.missingSelectedDependencyIds.length === 0,
          )),
  };
}
export function isPendingEmptyReviewPacket(
  packet: Pick<ReviewPacket, "status" | "mutations" | "knowledgeSuggestions">,
) {
  return (
    (packet.status === "pending" || packet.status === "partially_approved") &&
    packet.mutations.length === 0 &&
    !packet.knowledgeSuggestions.some((entry) => entry.status === "suggested")
  );
}
function getReviewPacketDependencies(
  mutations: ProposedWorkspaceMutation[],
  selectedMutationIds: string[],
): ReviewPacketDependency[] {
  const selected = new Set(selectedMutationIds);
  const mutationIds = new Set(mutations.map((mutation) => mutation.id));

  return mutations.map((mutation) => {
    const dependsOnMutationIds = mutation.dependsOnMutationIds ?? [];
    const missingSelectedDependencyIds = dependsOnMutationIds.filter(
      (dependencyId) => !selected.has(dependencyId),
    );
    return {
      mutationId: mutation.id,
      dependsOnMutationIds,
      missingSelectedDependencyIds,
      selected: selected.has(mutation.id),
      selectable: dependsOnMutationIds.every((dependencyId) =>
        mutationIds.has(dependencyId),
      ),
    };
  });
}
export function validateSelectedReviewMutations(
  mutations: ProposedWorkspaceMutation[],
  selectedMutationIds: string[],
) {
  const mutationIds = new Set(mutations.map((mutation) => mutation.id));
  const unknownIds = selectedMutationIds.filter(
    (mutationId) => !mutationIds.has(mutationId),
  );

  if (unknownIds.length > 0) {
    throw new ReviewPacketValidationError(
      `Unknown review mutation ids: ${unknownIds.join(", ")}.`,
    );
  }

  const selected = new Set(selectedMutationIds);
  const blockedMutationIds = mutations
    .filter((mutation) => selected.has(mutation.id))
    .filter((mutation) =>
      (mutation.dependsOnMutationIds ?? []).some(
        (dependencyId) => !selected.has(dependencyId),
      ),
    )
    .map((mutation) => mutation.id);

  if (blockedMutationIds.length > 0) {
    throw new ReviewPacketDependencyError(blockedMutationIds);
  }
}
async function hydrateReviewPackets(
  userId: string,
  batches: WorkspaceProposalBatchRow[],
  db: SupabaseLike,
) {
  if (batches.length === 0) {
    return [];
  }

  const batchIds = batches.map((batch) => batch.id);
  const identityGroups = await suggestionReviewGroups(userId, batchIds, db);
  const hasCanonicalProposals = batches.some((batch) => Boolean(batch.canonicalized_at));
  const mutationRows = await loadRowsInChunks<PendingWorkspaceMutationRow>(
    batchIds,
    (chunk) =>
      db
        .from("pending_workspace_mutations")
        .select("*")
        .eq("user_id", userId)
        .in("proposal_batch_id", chunk)
        .order("sequence_no", { ascending: true })
        .order("created_at", { ascending: true }),
  );
  const proposalSourceRows = await loadRowsInChunks<ReviewPacketSourceRow>(
    batchIds,
    (chunk) =>
      db
        .from("workspace_proposal_sources")
        .select("*")
        .eq("user_id", userId)
        .in("proposal_batch_id", chunk),
  );
  const knowledgeRows = batches.some(
    (batch) => batch.source_type === "chat" || batch.source_type === "system",
  )
    ? await loadRowsInChunks<ReviewMemoryEntryRow>(
        batchIds,
        (chunk) =>
          db
            .from("canonical_memory_entries")
            .select("*")
            .eq("user_id", userId)
            .in("proposal_batch_id", chunk),
      )
    : [];
  const fieldEvidenceRows = hasCanonicalProposals
    ? await loadRowsInChunks<ReviewProposalFieldEvidenceRow>(
        batchIds,
        (chunk) =>
          db
            .from("workspace_proposal_field_evidence")
            .select("*")
            .eq("user_id", userId)
            .in("proposal_batch_id", chunk),
      )
    : [];
  const proposalDependencyRows = hasCanonicalProposals
    ? await loadRowsInChunks<ReviewProposalDependencyRow>(
        batchIds,
        (chunk) =>
          db
            .from("workspace_proposal_dependencies")
            .select("*")
            .eq("user_id", userId)
            .in("proposal_batch_id", chunk),
      )
    : [];
  for (const dependency of proposalDependencyRows) dependency.depends_on_proposal_batch_id = await canonicalSuggestionId(userId, dependency.depends_on_proposal_batch_id, db);
  const proposalMatchRows = hasCanonicalProposals
    ? await loadRowsInChunks<ReviewProposalMatchRow>(
        batchIds,
        (chunk) =>
          db
            .from("workspace_proposal_match_candidates")
            .select("*")
            .eq("user_id", userId)
            .in("proposal_batch_id", chunk),
      )
    : [];
  const sourceMessageIds = Array.from(
    new Set(
      [
        ...batches.map((batch) => batch.source_message_id),
        ...proposalSourceRows.map((source) => source.email_message_id),
        ...fieldEvidenceRows.map((row) => parseEmailEvidenceExcerpt(row.evidence_excerpt)?.messageId),
      ].filter((messageId): messageId is string => Boolean(messageId)),
    ),
  );
  const messageRows =
    sourceMessageIds.length > 0
      ? await loadRowsInChunks<ReviewEmailMessageRow>(
          sourceMessageIds,
          (chunk) =>
            db
              .from("email_messages")
              .select(
                "id,provider,sender,subject,triage_summary,triage_priority,card_preview,received_at",
              )
              .eq("user_id", userId)
              .in("id", chunk),
        )
      : [];

  const mutationsByBatchId = new Map<string, PendingWorkspaceMutationRow[]>();
  for (const mutation of mutationRows) {
    if (mutation.payload.contactReconciliation?.resolved && batches.some(b=>b.id===mutation.proposal_batch_id && ["pending","partially_approved"].includes(b.status))) continue;
    const batchId = mutation.proposal_batch_id;
    if (!batchId) continue;
    mutationsByBatchId.set(batchId, [
      ...(mutationsByBatchId.get(batchId) ?? []),
      mutation,
    ]);
  }

  const knowledgeByBatchId = new Map<string, ReviewMemoryEntryRow[]>();
  for (const entry of knowledgeRows) {
    if (!entry.proposal_batch_id) continue;
    knowledgeByBatchId.set(entry.proposal_batch_id, [
      ...(knowledgeByBatchId.get(entry.proposal_batch_id) ?? []),
      entry,
    ]);
  }

  const messagesById = new Map(
    messageRows.map((message) => [message.id, message]),
  );
  const sourceIdsByBatchId = new Map<string, string[]>();
  for (const source of proposalSourceRows) {
    if (!source.email_message_id) continue;
    sourceIdsByBatchId.set(source.proposal_batch_id, [
      ...(sourceIdsByBatchId.get(source.proposal_batch_id) ?? []),
      source.email_message_id,
    ]);
  }

  // Detail/filter loads do not necessarily contain the required proposals.
  // Resolve only referenced metadata, in bounded chunks and under the same owner.
  const loadedBatchIds = new Set(batchIds);
  const referencedIds = Array.from(new Set([
    ...proposalDependencyRows.map(row => row.depends_on_proposal_batch_id),
    ...proposalMatchRows.map(row => row.candidate_proposal_batch_id),
  ])).filter(id => !loadedBatchIds.has(id));
  const referencedBatches = await loadRowsInChunks<Pick<WorkspaceProposalBatchRow, "id" | "title" | "status" | "primary_item_kind">>(
    referencedIds,
    chunk => db.from("workspace_proposal_batches").select("id,title,status,primary_item_kind")
      .eq("user_id", userId).in("id", chunk),
  );
  const batchesById = new Map([...batches, ...referencedBatches].map(batch => [batch.id, batch]));
  return batches.map((batch) => {
    const sourceIds = Array.from(
      new Set(
        [
          batch.source_message_id,
          ...(sourceIdsByBatchId.get(batch.id) ?? []),
        ].filter((messageId): messageId is string => Boolean(messageId)),
      ),
    );
    const packet = reviewPacketFromRows(
      batch,
      mutationsByBatchId.get(batch.id) ?? [],
      batch.source_message_id
        ? messagesById.get(batch.source_message_id)
        : undefined,
      sourceIds.flatMap((messageId) => {
        const message = messagesById.get(messageId);
        return message ? [message] : [];
      }),
      knowledgeByBatchId.get(batch.id) ?? [],
    );
    const genericSources = proposalSourceRows
      .filter((source) => source.proposal_batch_id === batch.id)
      .map((source) => proposalSourceFromRow(source, messagesById));
    const fieldEvidence = fieldEvidenceRows
      .filter((row) => row.proposal_batch_id === batch.id)
      .map((row) => proposalFieldEvidenceFromRow(row, messagesById));
    const proposalSources = genericSources.length > 0
      ? genericSources
      : packet.proposalSources;
    return {
      ...packet,
      duplicateGroup: identityGroups.get(batch.id),
      identityConflicts: packet.mutations.flatMap(m=>m.identityConflicts??[]),
      canApproveSelected: packet.canApproveSelected && !identityGroups.has(batch.id) && !packet.mutations.some(m=>m.identityConflicts?.length),
      proposalSources,
      sourceCount: proposalSources.length,
      fieldEvidence,
      proposalDependencies: proposalDependencyRows
        .filter((row) => row.proposal_batch_id === batch.id)
        .map((row) => proposalDependencyFromRow(row, batchesById)),
      possibleDuplicates: proposalMatchRows
        .filter((row) => row.proposal_batch_id === batch.id)
        .map((row) => proposalMatchFromRow(row, batchesById)),
      conflicts: proposalConflictsFromEvidence(fieldEvidence),
    };
  });
}
function reviewMemoryEntryFromRow(
  row: ReviewMemoryEntryRow,
): CanonicalMemoryEntry {
  return {
    id: row.id,
    section: row.section,
    topicTitle: row.topic_title ?? undefined,
    topicKey: row.topic_key ?? undefined,
    revision: row.revision ?? undefined,
    bodyMd: row.body_md,
    normalizedKey: row.normalized_key,
    status: row.status,
    confidence: row.confidence,
    sensitivity: row.sensitivity,
    sourceType: row.source_type,
    sourceLabel: row.source_label ?? "",
    reason: row.reason ?? "",
    createdBy: row.created_by,
    firstObservedAt: row.first_observed_at,
    lastObservedAt: row.last_observed_at,
    lastReviewedAt: row.last_reviewed_at ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
function uniqueReviewPacketSources(
  rows: ReviewEmailMessageRow[],
): ReviewPacketEmailSource[] {
  const sources = new Map<string, ReviewPacketEmailSource>();
  for (const row of rows) {
    sources.set(row.id, {
      id: row.id,
      provider: row.provider ?? undefined,
      sender: row.sender,
      subject: row.subject,
      summary: row.triage_summary ?? "",
      overview:
        row.triage_summary?.trim() || row.card_preview?.trim() || row.subject,
      priority: row.triage_priority ?? undefined,
      preview: row.card_preview ?? "",
      receivedAt: row.received_at,
    });
  }
  return Array.from(sources.values());
}
function proposalSourceFromRow(
  row: ReviewPacketSourceRow,
  messagesById: Map<string, ReviewEmailMessageRow>,
): ProposalSource {
  const message = row.email_message_id
    ? messagesById.get(row.email_message_id)
    : undefined;
  const sourceType = row.source_type ?? (message ? "email" : "system");
  const sourceKey =
    row.source_key ??
    row.email_message_id ??
    row.source_id ??
    row.id ??
    `${sourceType}:${row.proposal_batch_id}`;
  return {
    id: row.id ?? sourceKey,
    type: sourceType,
    sourceKey,
    sourceId: row.source_id ?? row.email_message_id ?? undefined,
    label:
      row.source_label ??
      message?.sender ??
      (sourceType === "chat" ? "Conversation with Alba" : sourceType),
    relation: row.relation ?? "source",
    emailMessageId: row.email_message_id ?? undefined,
    conversationKey: row.conversation_key ?? undefined,
    senderIdentity: row.sender_identity ?? message?.sender ?? undefined,
    provider: message?.provider ?? undefined,
    subject: message?.subject,
    overview:
      message?.triage_summary?.trim() ||
      message?.card_preview?.trim() ||
      message?.subject,
    preview: message?.card_preview ?? undefined,
    receivedAt: message?.received_at,
  };
}
function proposalFieldEvidenceFromRow(
  row: ReviewProposalFieldEvidenceRow,
  messagesById: Map<string, ReviewEmailMessageRow>,
): ProposalFieldEvidence {
  const reference = parseEmailEvidenceExcerpt(row.evidence_excerpt);
  const message = reference && messagesById.get(reference.messageId);
  return {
    ...(message ? { quotedEmail: { id: message.id, sender: message.sender, receivedAt: message.received_at } } : {}),
    id: row.id,
    proposalId: row.proposal_batch_id,
    mutationId: row.mutation_id ?? undefined,
    sourceId: row.source_link_id,
    field: row.field_path,
    excerpt: row.evidence_excerpt,
    value: row.evidence_value,
    confidence: row.confidence ?? undefined,
  };
}
function proposalDependencyFromRow(
  row: ReviewProposalDependencyRow,
  batchesById: Map<string, Pick<WorkspaceProposalBatchRow, "id" | "title" | "status" | "primary_item_kind">>,
): ProposalDependency {
  const dependency = batchesById.get(row.depends_on_proposal_batch_id);
  return {
    id: row.id,
    proposalId: row.proposal_batch_id,
    dependsOnProposalId: row.depends_on_proposal_batch_id,
    relation: row.relation,
    status: dependency?.status,
    title: dependency?.title,
    destination: dependency?.primary_item_kind ? mutationDestination(dependency.primary_item_kind) : undefined,
  };
}
function proposalMatchFromRow(
  row: ReviewProposalMatchRow,
  batchesById: Map<string, Pick<WorkspaceProposalBatchRow, "id" | "title" | "status" | "primary_item_kind">>,
): ProposalMatchCandidate {
  return {
    id: row.id,
    proposalId: row.proposal_batch_id,
    candidateProposalId: row.candidate_proposal_batch_id,
    status: row.status,
    reason: row.reason,
    confidence: row.confidence ?? undefined,
    candidateTitle: batchesById.get(row.candidate_proposal_batch_id)?.title,
  };
}
/**
 * Only factual fields (email, organization, role, dates...) can conflict.
 * Whole extracted objects and prose differ on every re-extraction and used to
 * surface as unreadable JSON "conflicts" that also blocked approval.
 */
function proposalConflictsFromEvidence(fieldEvidence: ProposalFieldEvidence[]) {
  return proposalEvidenceConflicts(fieldEvidence).flatMap(({ field, values }) =>
    values.slice(1).map((incomingValue) => ({ field, existingValue: values[0], incomingValue })),
  );
}
function proposalSourceContexts(packets: ReviewPacket[]) {
  const sources = new Map<
    string,
    { emailMessageId?: string; proposalBatchId: string }
  >();
  for (const packet of packets) {
    if (!packet.sources.length && !packet.proposalSources.some(source => source.type === "email" && source.emailMessageId)) sources.set(`proposal:${packet.id}`, {proposalBatchId:packet.id});
    const emailIds = packet.proposalSources
      .filter((source) => source.type === "email" && source.emailMessageId)
      .map((source) => source.emailMessageId as string);
    for (const emailMessageId of emailIds.length > 0
      ? emailIds
      : packet.sources.map((source) => source.id)) {
      sources.set(emailMessageId, {
        emailMessageId,
        proposalBatchId: packet.id,
      });
    }
  }
  return [...sources.values()];
}
async function setReviewPacketSelection(
  userId: string,
  packet: ReviewPacket,
  selectedMutationIds: string[],
  db: SupabaseLike,
) {
  const selectedIds = uniqueStrings(selectedMutationIds);
  validateSelectedReviewMutations(packet.mutations, selectedIds);
  const timestamp = new Date().toISOString();

  await checked(
    db
      .from("pending_workspace_mutations")
      .update({ selected: false, updated_at: timestamp })
      .eq("user_id", userId)
      .eq("proposal_batch_id", packet.id),
  );

  if (selectedIds.length > 0) {
    await checked(
      db
        .from("pending_workspace_mutations")
        .update({ selected: true, updated_at: timestamp })
        .eq("user_id", userId)
        .eq("proposal_batch_id", packet.id)
        .in("id", selectedIds),
    );
  }

  await touchReviewPacket(userId, packet.id, db, timestamp);
}
async function updateReviewPacketItem(
  userId: string,
  packet: ReviewPacket,
  mutationId: string,
  title: string,
  db: SupabaseLike,
  schedule?: ReviewPacketPatch["schedule"],
) {
  const mutation = packet.mutations.find((item) => item.id === mutationId);
  if (!mutation)
    throw new ReviewPacketValidationError(
      `Unknown proposal item: ${mutationId}.`,
    );
  const trimmedTitle = title.trim().slice(0, 240);
  if (!trimmedTitle)
    throw new ReviewPacketValidationError(
      "Proposal item title cannot be empty.",
    );

  const payload = mutationWithUpdatedTitle(mutation, trimmedTitle);
  const edited = ["title"];
  if (schedule) {
    if (payload.kind !== "create_calendar_item" || payload.calendarItem.allDay) {
      throw new ReviewPacketValidationError("Only new timed events can be rescheduled here.");
    }
    const event = payload.calendarItem;
    const end = schedule.endsAt;
    if (Date.parse(end) <= Date.parse(schedule.startsAt)) {
      throw new ReviewPacketValidationError("The event must end after it starts.");
    }
    if (Date.parse(event.startsAt) !== Date.parse(schedule.startsAt)) edited.push("startsAt");
    if (!event.endsAt || Date.parse(event.endsAt) !== Date.parse(end)) edited.push("endsAt");
    payload.calendarItem = { ...event, startsAt: schedule.startsAt, endsAt: end };
  }
  await checked(
    db
      .from("pending_workspace_mutations")
      .update({
        payload,
        user_edited_fields: uniqueStrings([...(mutation.userEditedFields ?? []), ...edited]),
        updated_at: new Date().toISOString(),
      })
      .eq("user_id", userId)
      .eq("proposal_batch_id", packet.id)
      .eq("id", mutationId),
  );
  await touchReviewPacket(userId, packet.id, db, undefined, {
    proposal_revision: (packet.proposalRevision ?? 1) + 1,
    user_edited_fields: uniqueStrings([...(packet.userEditedFields ?? []), ...edited]),
  });
}
async function approveSelectedReviewPacket(
  userId: string,
  packet: ReviewPacket,
  selectedMutationIds: string[] | undefined,
  acceptedDependencyProposalIds: string[] | undefined,
  db: SupabaseLike,
  taskOnly = false,
  contextual = false,
  { expectedUpdatedAt, expectedKnowledgeRevisions }: KnowledgeApprovalSnapshot = {},
) {
  const selectedIds = uniqueStrings(
    selectedMutationIds ?? packet.selectedMutationIds,
  );
  const pendingKnowledge = packet.knowledgeSuggestions.filter(entry => entry.status === "suggested");
  const knowledgeToApprove = taskOnly ? [] : pendingKnowledge;
  const remainingKnowledgeCount = taskOnly ? pendingKnowledge.length : 0;
  const checkKnowledge = !taskOnly && (pendingKnowledge.length > 0 || Boolean(expectedKnowledgeRevisions?.length));
  if (checkKnowledge) {
    const revisions = new Map(expectedKnowledgeRevisions?.map(entry => [entry.id, entry.revision]));
    if (!expectedUpdatedAt || revisions.size !== pendingKnowledge.length ||
      pendingKnowledge.some(entry => entry.revision === undefined || revisions.get(entry.id) !== entry.revision)) {
      throw new ReviewPacketConflictError("Knowledge suggestions changed. Reopen the review before approving.");
    }
  }
  const acceptedDependencies = new Set(
    uniqueStrings(acceptedDependencyProposalIds ?? []),
  );
  const requiredDependencyIds = packet.proposalDependencies
    .filter(
      (dependency) =>
        dependency.relation === "requires" &&
        dependency.status !== "approved" &&
        dependency.status !== "rejected" &&
        dependency.status !== "superseded",
    )
    .map((dependency) => dependency.dependsOnProposalId);
  const missingDependencyIds = requiredDependencyIds.filter(
    (proposalId) => !acceptedDependencies.has(proposalId),
  );
  if (missingDependencyIds.length > 0) {
    throw new ReviewPacketDependencyError(missingDependencyIds);
  }

  const dependencyPackets:ReviewPacket[]=[];
  const dependencyQueue=[...requiredDependencyIds];const seen=new Set([packet.id]);
  while(dependencyQueue.length){const id=dependencyQueue.shift()!;if(seen.has(id))continue;seen.add(id);
    if(seen.size>21)throw new ReviewPacketValidationError("Review at most twenty dependent proposals together.");
    if(!acceptedDependencies.has(id))throw new ReviewPacketDependencyError([id]);
    const dependency=await getReviewPacket(userId,id,db);assertPacketActionable(dependency);dependencyPackets.push(dependency);
    for(const nested of dependency.proposalDependencies.filter(d=>d.relation==="requires"&&d.status!=="approved")){
      if(nested.status==="rejected"||nested.status==="superseded")throw new ReviewPacketValidationError("A required proposal is no longer available.");
      dependencyQueue.push(nested.dependsOnProposalId);
    }
  }
  if (selectedIds.length === 0 && knowledgeToApprove.length === 0) {
    throw new ReviewPacketValidationError(
      "Select at least one proposal item to approve.",
    );
  }

  validateSelectedReviewMutations(packet.mutations, selectedIds);
  for (const dependency of dependencyPackets) {
    validateSelectedReviewMutations(
      dependency.mutations,
      dependency.selectedMutationIds,
    );
  }

  const selected = new Set(selectedIds);
  const mutationsToApprove = [
    ...dependencyPackets.flatMap((dependency) =>
      dependency.mutations.filter((mutation) =>
        dependency.selectedMutationIds.includes(mutation.id),
      ),
    ),
    ...packet.mutations.filter((mutation) => selected.has(mutation.id)),
  ].sort(
    (left, right) =>
      (left.sequenceNo ?? 0) - (right.sequenceNo ?? 0) ||
      left.id.localeCompare(right.id),
  );
  const approvalPackets = [...dependencyPackets, packet];
  const emailPackets = approvalPackets.filter(item => item.source.type === "email");
  const emailCalendarMutations = mutationsToApprove.filter(mutation =>
    mutation.kind === "create_calendar_item" && emailPackets.some(item => item.mutations.some(entry => entry.id === mutation.id)));
  if ((await existingCalendarProposalIds(userId, emailCalendarMutations, db)).size) {
    throw new ReviewPacketValidationError("This event is already on the calendar. Refresh Today to review any remaining changes.");
  }
  if (mutationsToApprove.some(item => item.kind === "create_task" && item.task.sourceEmailMessageId)) throw new Error("ASSISTANT_UNAVAILABLE");
  // A note edit replaces whole fields, so it applies only to the note as the Manager read it.
  try {
    await assertNoteSnapshotsCurrent(userId, mutationsToApprove, db as never);
  } catch (error) {
    if (error instanceof NoteChangedError) throw new ReviewPacketConflictError("This note was changed after the edit was suggested. Ask Alba to suggest the edit again.");
    throw error;
  }

  if (knowledgeToApprove.length === 0) {
    const remainingCount = packet.mutations.filter(
      (mutation) => !selected.has(mutation.id),
    ).length + remainingKnowledgeCount;
    const wholePacket = Boolean(packet.canonicalizedAt) && remainingCount === 0;
    const result = await applyWorkspaceMutationBatchTransaction(
      userId,
      mutationsToApprove,
      db,
      {
        ...(contextual ? {reviewVersion:{packetId:packet.id,updatedAt:packet.updatedAt}} : {}),
        sources: proposalSourceContexts(approvalPackets),
        pendingDeleteIds: mutationsToApprove.map((mutation) => mutation.id),
        proposalIds: wholePacket
          ? approvalPackets.map((proposal) => proposal.id)
          : undefined,
        packet: wholePacket
          ? undefined
          : {
              id: packet.id,
              status: remainingCount === 0 ? "approved" : "partially_approved",
              resolved: remainingCount === 0,
            },
        audit: {
          sourceType: "review",
          sourceId: packet.id,
          commandText: "Approve Proposal",
        },
      },
    );
    const calendarSync = await syncApprovedProposalCalendarItems(userId, result.appliedRefs);
    const taskSync = await syncApprovedProposalTaskIntegrations(userId, result.appliedRefs);
    return {
      packet: await getReviewPacket(userId, packet.id, db),
      calendarSync,
      ...(taskSync.length ? { taskSync } : {}),
    };
  }

  let approvedCount = 0;
  const objectIdByMutationId = new Map<string, WorkspaceAppliedMutationRef>();

  if (knowledgeToApprove.length > 0) {
    if (!canUseRpc(db) || !expectedUpdatedAt || !expectedKnowledgeRevisions) {
      throw new ReviewPacketValidationError("Atomic knowledge approval is unavailable.");
    }
    // Knowledge commits on its own, and the suggestions below are approved one at a time,
    // so check every selected suggestion before the first write.
    await checkCalendarRanges(userId, mutationsToApprove, db);
    const { error } = await db.rpc("om_approve_knowledge_review", {
      p_user_id: userId,
      p_id: packet.id,
      p_expected: expectedUpdatedAt,
      p_entries: expectedKnowledgeRevisions,
    });
    if (error?.message.includes("MEMORY_STALE_REVIEW") || error?.code === "40P01") {
      throw new ReviewPacketConflictError("Knowledge suggestions changed. Reopen the review before approving.");
    }
    if (error?.message.includes("MEMORY_TARGET_REVIEW_REQUIRED")) {
      throw new ReviewPacketConflictError("Review the memories this suggestion replaces before approving it in Memory.");
    }
    if (error?.message.includes("MEMORY_CONFLICT_REQUIRES_ANSWER")) {
      throw new ReviewPacketConflictError("Answer and preview the memory conflict before approving.");
    }
    if (error) throw new Error(error.message);
  }

  try {
    for (const mutation of mutationsToApprove) {
      const applied = await approvePendingMutation(userId, mutation.id, db, {
        objectIdByMutationId,
        source: {
          emailMessageId: packet.source.messageId,
          proposalBatchId: packet.id,
        },
      });
      if (applied) {
        objectIdByMutationId.set(mutation.id, applied);
      }
      approvedCount += 1;
    }
  } catch (error) {
    if (approvedCount > 0) {
      await setReviewPacketStatus(userId, packet.id, "partially_approved", db);
    }
    throw error;
  }

  const remaining = await checkedArray<Pick<PendingWorkspaceMutationRow, "id">>(
    db
      .from("pending_workspace_mutations")
      .select("id")
      .eq("user_id", userId)
      .eq("proposal_batch_id", packet.id),
  );

  await setReviewPacketStatus(
    userId,
    packet.id,
    remaining.length === 0 && remainingKnowledgeCount === 0 ? "approved" : "partially_approved",
    db,
    {
      resolved: remaining.length === 0 && remainingKnowledgeCount === 0,
    },
  );

  const appliedRefs = [...objectIdByMutationId.values()];
  const calendarSync = await syncApprovedProposalCalendarItems(userId, appliedRefs);
  const taskSync = await syncApprovedProposalTaskIntegrations(userId, appliedRefs);
  return {
    packet: await getReviewPacket(userId, packet.id, db),
    calendarSync,
    ...(taskSync.length ? { taskSync } : {}),
  };
}
async function syncApprovedProposalTaskIntegrations(
  userId: string,
  appliedRefs: WorkspaceAppliedMutationRef[],
) {
  const taskIds = appliedRefs
    .filter((ref) => ref.objectType === "task")
    .map((ref) => ref.objectId);
  return Promise.all(taskIds.map(async (taskId) => {
    try {
      return { taskId, ...(await syncWorkspaceTaskIntegrations(userId, taskId)) };
    } catch (error) {
      return {
        taskId,
        status: "failed" as const,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }));
}
export async function syncApprovedProposalCalendarItems(
  userId: string,
  appliedRefs: WorkspaceAppliedMutationRef[],
): Promise<ProposalCalendarSyncOutcome[]> {
  const calendarItemIds = appliedRefs
    .filter((ref) => ref.objectType === "calendar_item")
    .map((ref) => ref.objectId);

  if (calendarItemIds.length === 0) return [];

  try {
    const connector = await getCalendarConnectorStatus(userId);
    if (!connector.connected) {
      return calendarItemIds.map((calendarItemId) => ({
        calendarItemId,
        status: "not_connected" as const,
      }));
    }
    if (!connector.proposalEventSyncEnabled) {
      return calendarItemIds.map((calendarItemId) => ({
        calendarItemId,
        status: "disabled" as const,
      }));
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return calendarItemIds.map((calendarItemId) => ({
      calendarItemId,
      status: "failed" as const,
      error: message,
    }));
  }

  return Promise.all(
    calendarItemIds.map(async (calendarItemId) => {
      try {
        return {
          calendarItemId,
          ...(await syncAlbarqueCalendarItemToGoogle(
            userId,
            calendarItemId,
          )),
        };
      } catch (error) {
        return {
          calendarItemId,
          status: "failed" as const,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    }),
  );
}
export async function supersedeMatchedCalendarReviewPackets(
  userId: string, events: BookedTravelOccurrence[], timeZone: string, db: SupabaseLike,
) {
  if (!events.length) return;
  const batches = await checkedArray<{ id: string }>(db.from("workspace_proposal_batches")
    .select("id").eq("user_id", userId).eq("status", "pending").eq("primary_item_kind", "create_calendar_item")
    .order("created_at", { ascending: false }).limit(100));
  if (!batches.length) return;
  const packets = await getReviewPacketsByIds(userId, batches.map(batch => batch.id), db);
  for (const packet of packets) {
    if (packet.status !== "pending" || packet.source.type !== "email" || packet.mutations.length !== 1 ||
        packet.knowledgeSuggestions.some(item => item.status === "suggested") ||
        packet.userEditedFields?.length || packet.mutations[0].userEditedFields?.length ||
        packet.conflicts?.length || packet.identityConflicts?.length ||
        !matchesExistingCalendarItem(packet.mutations[0], events, timeZone)) continue;
    try {
      await closeReviewPacket(userId, packet, "superseded", db);
    } catch (error) {
      if (!(error instanceof ReviewPacketConflictError)) throw error;
    }
  }
}
async function closeReviewPacket(
  userId: string,
  packet: ReviewPacket,
  status: Extract<ReviewPacketStatus, "approved" | "rejected" | "superseded">,
  db: SupabaseLike,
  options: { suppressRuleKey?: string } = {},
) {
  if (canUseRpc(db) && status !== "approved") {
    const meta = await checkedMaybe<{ updated_at: string }>(
      db
        .from("approval_queue_state")
        .select("updated_at")
        .eq("user_id", userId)
        .eq("kind", "proposal")
        .eq("item_id", packet.id)
        .maybeSingle(),
    );
    const { data, error } = await db.rpc("om_approval_action", {
      p_user_id: userId,
      p_kind: "proposal",
      p_id: packet.id,
      p_expected: packet.updatedAt,
      p_queue_expected: meta?.updated_at ?? null,
      p_action: status === "superseded" ? "supersede" : "dismiss",
    });
    if (error) throw new Error(error.message);
    if ((data as { outcome: string })?.outcome !== "dismissed")
      throw new ReviewPacketConflictError(
        "Request changed. Refresh and retry.",
      );
    if (options.suppressRuleKey !== undefined)
      await checked(
        db
          .from("workspace_proposal_batches")
          .update({ suppress_rule_key: options.suppressRuleKey })
          .eq("user_id", userId)
          .eq("id", packet.id),
      );
    return;
  }
  for (const entry of packet.knowledgeSuggestions.filter(
    (item) => item.status === "suggested",
  )) {
    await rejectMemorySuggestion(userId, entry.id, db);
  }
  await checked(
    db
      .from("pending_workspace_mutations")
      .delete()
      .eq("user_id", userId)
      .eq("proposal_batch_id", packet.id),
  );
  await setReviewPacketStatus(userId, packet.id, status, db, {
    resolved: true,
    suppressRuleKey: options.suppressRuleKey,
  });
}
async function setReviewPacketStatus(
  userId: string,
  packetId: string,
  status: ReviewPacketStatus,
  db: SupabaseLike,
  options: { resolved?: boolean; suppressRuleKey?: string } = {},
) {
  const timestamp = new Date().toISOString();
  const patch: Partial<WorkspaceProposalBatchRow> = {
    status,
    updated_at: timestamp,
    resolved_at: options.resolved ? timestamp : null,
  };

  if (options.suppressRuleKey !== undefined) {
    patch.suppress_rule_key = options.suppressRuleKey;
  }

  await checked(
    db
      .from("workspace_proposal_batches")
      .update(patch)
      .eq("user_id", userId)
      .eq("id", packetId),
  );
}
async function touchReviewPacket(
  userId: string,
  packetId: string,
  db: SupabaseLike,
  timestamp = new Date().toISOString(),
  extra: Partial<WorkspaceProposalBatchRow> = {},
) {
  await checked(
    db
      .from("workspace_proposal_batches")
      .update({ ...extra, updated_at: timestamp })
      .eq("user_id", userId)
      .eq("id", packetId),
  );
}
function normalizeReviewPacketPatch(input: unknown): ReviewPacketPatch {
  if (!isRecord(input) || typeof input.action !== "string") {
    throw new ReviewPacketValidationError("Review packet action is required.");
  }

  if (!isReviewPacketAction(input.action)) {
    throw new ReviewPacketValidationError("Unsupported review packet action.");
  }

  let schedule: ReviewPacketPatch["schedule"];
  if (input.schedule !== undefined) {
    const validInstant = (value: unknown): value is string => typeof value === "string" &&
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) &&
      Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
    const value = input.schedule;
    if (input.action !== "update_item" || !input.expectedUpdatedAt || typeof input.expectedUpdatedAt !== "string" ||
      !isRecord(value) || !validInstant(value.startsAt) || !validInstant(value.endsAt)) {
      throw new ReviewPacketValidationError("A current proposal and valid event times are required.");
    }
    schedule = { startsAt: value.startsAt, endsAt: value.endsAt };
  }
  let expectedKnowledgeRevisions: ReviewPacketPatch["expectedKnowledgeRevisions"];
  if (input.expectedKnowledgeRevisions !== undefined) {
    if (!Array.isArray(input.expectedKnowledgeRevisions)) {
      throw new ReviewPacketValidationError("Invalid knowledge review revisions.");
    }
    const seen = new Set<string>();
    expectedKnowledgeRevisions = input.expectedKnowledgeRevisions.map(entry => {
      if (!isRecord(entry) || typeof entry.id !== "string" || !entry.id ||
          typeof entry.revision !== "number" || !Number.isInteger(entry.revision) ||
          entry.revision < 1 || entry.revision > 2147483647 || seen.has(entry.id)) {
        throw new ReviewPacketValidationError("Invalid knowledge review revisions.");
      }
      seen.add(entry.id);
      return { id: entry.id, revision: entry.revision };
    });
  }
  return {
    schedule,
    expectedKnowledgeRevisions,
    action: input.action,
    selectedMutationIds: Array.isArray(input.selectedMutationIds)
      ? input.selectedMutationIds.filter(
          (id): id is string => typeof id === "string",
        )
      : undefined,
    mutationId:
      typeof input.mutationId === "string" ? input.mutationId : undefined,
    title: typeof input.title === "string" ? input.title : undefined,
    expectedUpdatedAt:
      typeof input.expectedUpdatedAt === "string"
        ? input.expectedUpdatedAt
        : undefined,
    suppressRuleKey:
      typeof input.suppressRuleKey === "string"
        ? input.suppressRuleKey
        : undefined,
    matchId: typeof input.matchId === "string" ? input.matchId : undefined,
    candidateProposalId:
      typeof input.candidateProposalId === "string"
        ? input.candidateProposalId
        : undefined,
    acceptedDependencyProposalIds: Array.isArray(input.acceptedDependencyProposalIds)
      ? input.acceptedDependencyProposalIds.filter(
          (id): id is string => typeof id === "string",
        )
      : undefined,
  };
}
function assertPacketActionable(packet: ReviewPacket) {
  if (packet.status !== "pending" && packet.status !== "partially_approved") {
    throw new ReviewPacketConflictError("Review packet is already resolved.");
  }
}
function pendingMutationFromRow(
  row: PendingWorkspaceMutationRow,
): ProposedWorkspaceMutation {
  return {
    ...row.payload,
    proposalBatchId: row.proposal_batch_id ?? row.payload.proposalBatchId,
    sequenceNo: row.sequence_no ?? row.payload.sequenceNo,
    dedupeKey: row.dedupe_key ?? row.payload.dedupeKey,
    reason: row.reason ?? row.payload.reason,
    evidence: evidenceFromJson(row.evidence_json) ?? row.payload.evidence,
    confidence: row.confidence ?? row.payload.confidence,
    dependsOnMutationIds:
      row.depends_on_mutation_ids ?? row.payload.dependsOnMutationIds,
    selected: row.selected ?? row.payload.selected,
    userEditedFields: row.user_edited_fields ?? row.payload.userEditedFields ?? [],
  };
}
function evidenceFromJson(value: unknown) {
  if (!Array.isArray(value)) {
    return undefined;
  }
  return value.filter((item): item is string => typeof item === "string");
}
function isReviewPacketAction(value: string): value is ReviewPacketAction {
  return (
    value === "approve_selected" ||
    value === "reject" ||
    value === "reject_selected" ||
    value === "supersede" ||
    value === "update_selection" ||
    value === "update_item" ||
    value === "suppress_similar" ||
    value === "merge" ||
    value === "keep_separate"
  );
}
function mutationWithUpdatedTitle(
  mutation: ProposedWorkspaceMutation,
  title: string,
): ProposedWorkspaceMutation {
  switch (mutation.kind) {
    case "add_contact_tag": return { ...mutation, contactTag: { ...mutation.contactTag, tagLabel: title } };
    case "create_contact":
      return { ...mutation, contact: { ...mutation.contact, label: title } };
    case "update_contact":
      return { ...mutation, patch: { ...mutation.patch, label: title } };
    case "create_affiliation":
      return { ...mutation, affiliation: { ...mutation.affiliation, title } };
    case "update_affiliation":
      return { ...mutation, patch: { ...mutation.patch, title } };
    case "create_opportunity":
      return { ...mutation, opportunity: { ...mutation.opportunity, title } };
    case "update_opportunity":
      return { ...mutation, patch: { ...mutation.patch, title } };
    case "create_task":
      return { ...mutation, task: { ...mutation.task, title } };
    case "update_task":
      return { ...mutation, patch: { ...mutation.patch, title } };
    case "create_calendar_item":
      return { ...mutation, calendarItem: { ...mutation.calendarItem, title } };
    case "update_calendar_item":
      return { ...mutation, patch: { ...mutation.patch, title } };
    case "create_plan":
      return { ...mutation, plan: { ...mutation.plan, title } };
    case "update_plan":
      return { ...mutation, patch: { ...mutation.patch, title } };
    case "create_note":
      return { ...mutation, title };
    case "update_note":
      return { ...mutation, patch: { ...mutation.patch, title } };
    case "create_folder":
      return { ...mutation, path: title };
    case "update_session":
      return { ...mutation, title };
  }
}
/** Build the email-only view without changing Proposal ownership. */
export function buildProposalConversationSummaries(
  proposals: ReviewPacket[],
): ProposalConversationSummary[] {
  const conversations = new Map<
    string,
    {
      conversationKey: string;
      sender: string;
      subject: string;
      proposalIds: Set<string>;
      sourceIds: Set<string>;
      latestReceivedAt?: string;
    }
  >();
  for (const proposal of proposals) {
    for (const source of proposal.proposalSources) {
      if (source.type !== "email" || !source.conversationKey) continue;
      const current = conversations.get(source.conversationKey) ?? {
        conversationKey: source.conversationKey,
        sender: source.senderIdentity ?? source.label,
        subject: source.subject ?? "Untitled conversation",
        proposalIds: new Set<string>(),
        sourceIds: new Set<string>(),
        latestReceivedAt: source.receivedAt,
      };
      current.proposalIds.add(proposal.id);
      current.sourceIds.add(source.id);
      if ((source.receivedAt ?? "") >= (current.latestReceivedAt ?? "")) {
        current.latestReceivedAt = source.receivedAt;
        current.sender = source.senderIdentity ?? source.label;
        current.subject = source.subject ?? current.subject;
      }
      conversations.set(source.conversationKey, current);
    }
  }
  return [...conversations.values()]
    .map((conversation) => ({
      conversationKey: conversation.conversationKey,
      sender: conversation.sender,
      subject: conversation.subject,
      messageCount: conversation.sourceIds.size,
      proposalCount: conversation.proposalIds.size,
      proposalIds: [...conversation.proposalIds],
      sourceIds: [...conversation.sourceIds],
      latestReceivedAt: conversation.latestReceivedAt,
    }))
    .sort((left, right) =>
      (right.latestReceivedAt ?? "").localeCompare(left.latestReceivedAt ?? ""),
    );
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
function uniqueStrings(values: string[]) {
  return Array.from(new Set(values));
}
async function checked<T>(
  query: PromiseLike<{ data: T | null; error: { message: string } | null }>,
) {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data;
}
async function checkedMaybe<T>(
  query: PromiseLike<{ data: T | null; error: { message: string } | null }>,
) {
  return checked(query);
}
async function checkedArray<T>(
  query: PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
) {
  return (await checked(query)) ?? [];
}
/**
 * Closes a user's pending suggestions whose every proposed item is tied to a date
 * that passed more than a day ago (see reviewPacketLapsed), through the same
 * supersede action as the Superseded button. A packet that changed meanwhile is
 * skipped and retried on a later pass.
 */
export async function supersedeLapsedReviewPackets(userId: string, now = new Date(), db: SupabaseLike = createSupabaseAdmin()) {
  const packets = await listReviewPackets(userId, {}, db, { includePendingEmpty: true });
  let closed = 0, skipped = 0;
  for (const packet of packets.filter(packet => reviewPacketLapsed(packet, now))) {
    try {
      await closeReviewPacket(userId, packet, "superseded", db);
      closed++;
    } catch (error) {
      if (!(error instanceof ReviewPacketConflictError)) throw error;
      skipped++;
    }
  }
  return { closed, skipped };
}
