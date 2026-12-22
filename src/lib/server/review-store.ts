import { parseEmailEvidenceExcerpt } from "@/lib/proposal-evidence";
import { proposalEvidenceConflicts } from "@/lib/proposal-integration";
import { canonicalSuggestionId, suggestionReviewGroups } from "./suggestion-identity";
import type { SuggestionDuplicateGroup } from "@/lib/suggestion-identity";
import { mutationDestination } from "@/lib/contextual-review";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CanonicalMemoryEntry, CanonicalMemorySection, EmailProvider, EmailTriagePriority, ProposalDependency, ProposalFieldEvidence, ProposalMatchCandidate, ProposalSource, ProposalSummary, ProposedWorkspaceMutation, WorkspaceProposalBatch } from "@/lib/types";
import { createSupabaseAdmin } from "./supabase-admin";
import { getCalendarItemsForUser, type PendingWorkspaceMutationRow } from "./workspace-store";
import type { CalendarReviewEvent } from "@/lib/types";
import { calendarGapSettings } from "./calendar-gaps";
import { proposalAdmissionComplete, proposalBatchFromRow, type WorkspaceProposalBatchRow } from "./proposal-batch-row";
import { currentNotesFor } from "./note-edit-snapshot";
import { ReviewPacketValidationError } from "./review-errors";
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
export function reviewApiErrorResponse(error: unknown) {
  if (error instanceof Error && /already saved|already exists|identity changed|admission is incomplete|Same or Keep separate|conflicting values/i.test(error.message)) return {status:409,body:{error:error.message}};
  if (error instanceof ReviewPacketNotFoundError) {
    return { status: 404, body: { error: error.message } };
  }
  if (error instanceof ReviewPacketConflictError) {
    return { status: 409, body: { error: error.message } };
  }
  if (error instanceof ReviewPacketValidationError) {
    return { status: 400, body: { error: error.message } };
  }
  return {
    status: 500,
    body: { error: error instanceof Error ? error.message : String(error) },
  };
}
function reviewPacketFromRows(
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
