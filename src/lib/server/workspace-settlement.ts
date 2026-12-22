import { randomUUID } from "crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { orderWorkspaceMutations } from "@/lib/relationship-mutation-order";
import type { ProposedWorkspaceMutation, TrustState, WorkspaceAppliedMutationRef } from "@/lib/types";
import { mutationFromDirectAction, withWorkspaceMutationId, type WorkspaceMutationAction, type WorkspaceMutationResult } from "@/lib/workspace-mutations";
import { assertRpcCapable } from "./database-rpc";
import { validateContactTagApprovals } from "./relationship-tag-approval";
import { stableUuid } from "./stable-uuid";
import { createSupabaseAdmin } from "./supabase-admin";
import { googleWorkspaceMirror, type WorkspaceExternalMirror } from "./workspace-external-mirror";
import {
  addUserFolder,
  applyApprovedWorkspaceMutation,
  approvePendingMutation,
  assertMutationBatchOpen,
  buildWorkspaceMutationTransaction,
  checkCalendarRanges,
  deleteUserNoteFolder,
  openDailyNote,
  recordWorkspaceMutationAuditEvent,
  rejectPendingMutation,
  rejectPendingPeople,
  resolvePreviouslyApprovedReferences,
  updateNoteTrustState,
  type SourceLinkContext,
} from "./workspace-mutation-store";
import type { PendingWorkspaceMutationRow } from "./workspace-store";
/*
 * Workspace settlement: the one path that turns a workspace change into stored
 * rows and copies it to the services the person connected.
 *
 * A caller says what changed and where the change came from. Settlement checks
 * the batch, picks the write (an audited database transaction, or the older
 * row-by-row writer for the cases the transaction does not cover yet), then
 * mirrors what it wrote through the external mirror seam and reports each
 * item's outcome. How a mirror failure is handled depends on where the change
 * came from; see `MirrorPolicy`.
 */
type SupabaseLike = Pick<SupabaseClient, "from">;
/**
 * Where a change came from.
 * - `manual`: the person changed something in Albarque. A manual approval of a
 *   suggestion settles as a review.
 * - `invite_reply`: the Albarque calendar follows a calendar invitation reply
 *   that was already sent.
 */
export type SettlementProvenance = "manual" | "invite_reply";
export type CalendarMirrorOutcome = {
  calendarItemId: string;
  status: "synced" | "missing" | "not_connected" | "disabled" | "failed";
  error?: string;
};
export type TaskMirrorOutcome = {
  taskId: string;
  googleTask?: unknown;
  calendar?: unknown;
  status?: "failed";
  error?: string;
};
export type WorkspaceSettlement = {
  result: WorkspaceMutationResult;
  calendarSync: CalendarMirrorOutcome[];
  taskSync: TaskMirrorOutcome[];
};
/**
 * Writes a workspace action, then mirrors the calendar events and tasks it wrote.
 * Throws before mirroring when the write fails.
 */
export async function settleWorkspaceAction(
  userId: string,
  action: WorkspaceMutationAction,
  options: {
    provenance: SettlementProvenance;
    /** Links a new calendar event to the invitation it answers. */
    calendarInviteId?: string;
    db?: SupabaseLike;
    mirror?: WorkspaceExternalMirror;
  },
): Promise<WorkspaceSettlement> {
  const db = options.db ?? createSupabaseAdmin();
  const mirror = options.mirror ?? googleWorkspaceMirror;
  const result = await writeWorkspaceAction(userId, action, db, mirror, options.calendarInviteId);
  const policy: MirrorPolicy = options.provenance === "invite_reply" ? "best_effort" : action.action === "approve" ? "review" : "report";
  return { result, ...(await mirrorSettledChanges(userId, result.appliedRefs, policy, mirror)) };
}
async function writeWorkspaceAction(
  userId: string,
  action: WorkspaceMutationAction,
  db: SupabaseLike,
  mirror: WorkspaceExternalMirror,
  calendarInviteId: string | undefined,
): Promise<WorkspaceMutationResult> {
  if (action.action === "delete_calendar_item") {
    await deleteCalendarItem(userId, action.calendarItemId, db, mirror);
    return { appliedRefs: [] };
  }
  if (action.action === "approve") {
    await assertMutationBatchOpen(userId, action.mutationId, db);
    const batched = await approvePendingMutationInBatch(userId, action.mutationId, db);
    if (batched) return batched;
    const applied = await approvePendingMutation(userId, action.mutationId, db);
    return { appliedRefs: applied ? [applied] : [] };
  }
  if (action.action === "reject") {
    await rejectPendingMutation(userId, action.mutationId, db);
    return { appliedRefs: [] };
  }
  if (action.action === "open_daily_note") return openDailyNote(userId, action.date, db);
  if (action.action === "delete_note_folder") {
    await deleteUserNoteFolder(userId, action.path, db);
    return { appliedRefs: [] };
  }
  if (action.action === "create_folder") {
    await addUserFolder(userId, action.path.trim(), db);
    return { appliedRefs: [] };
  }
  if (action.action === "update_note_trust") {
    await updateNoteTrustState(userId, action.noteId, action.trustState, db);
    return { appliedRefs: [] };
  }
  // A single manual change uses the row-by-row writer, which also handles tag
  // memberships and the canonical AGENTS.md note.
  const mutation = action.action === "apply"
    ? withWorkspaceMutationId(action.mutation, `direct-${randomUUID()}`)
    : mutationFromDirectAction(action, `direct-${randomUUID()}`);
  const applied = await applyApprovedWorkspaceMutation(userId, mutation, db,
    action.action === "apply" ? { createdBy: "user", calendarInviteId } : {});
  return { appliedRefs: applied ? [applied] : [] };
}
// The mirrored event is deleted first: once the Albarque event is gone, nothing links to it.
async function deleteCalendarItem(userId: string, calendarItemId: string, db: SupabaseLike, mirror: WorkspaceExternalMirror) {
  const { data: item, error } = await db.from("workspace_calendar_items").select("id,external_event_id").eq("user_id", userId).eq("id", calendarItemId).single();
  if (error || !item) throw new Error("Calendar event not found.");
  if (item.external_event_id) {
    const sync = await mirror.deleteCalendarItem(userId, calendarItemId);
    if (sync.status === "not_connected") throw new Error("Reconnect Google Calendar before deleting this synced event.");
  }
  await checked(db.from("workspace_calendar_items").delete().eq("user_id", userId).eq("id", calendarItemId));
}
type TransactionAudit = { sourceType: "chat" | "manual" | "review" | "system"; sourceId?: string; commandText?: string };
/**
 * Applies a batch without a review: with an audit event, in one transaction that
 * Undo can revert; without one, through the row-by-row writer after checking the
 * whole batch. Nothing is mirrored.
 */
export async function applyWorkspaceMutationsDirectly(
  userId: string,
  mutations: ProposedWorkspaceMutation[],
  db: SupabaseLike = createSupabaseAdmin(),
  options: { audit?: { sourceType: "chat" | "manual" | "system"; sourceId?: string; commandText?: string } } = {},
) {
  // An audited change can be undone, so it commits with its audit event in one transaction.
  if (options.audit) {
    return commitWorkspaceTransaction(userId, mutations, db, { trustState: "approved", sources: [], pendingDeleteIds: [], audit: options.audit },
      (operations, audit) => ["om_apply_workspace_transaction_v2", {
        p_user_id: userId,
        p_operations: operations,
        p_pending_delete_ids: [],
        p_packet_id: null,
        p_packet_status: null,
        p_packet_resolved: false,
        p_suppress_rule_key: null,
        p_audit: audit,
      }]);
  }

  // The writer below is not atomic, so check the whole batch before the first write.
  await checkCalendarRanges(userId, mutations, db);
  const appliedRefs: WorkspaceAppliedMutationRef[] = [];
  const objectIdByMutationId = new Map<string, WorkspaceAppliedMutationRef>();
  for (const mutation of mutations) {
    const applied = await applyApprovedWorkspaceMutation(userId, mutation, db, {
      trustState: "approved",
      upsertCanonicalNote: true,
      objectIdByMutationId,
    });
    if (applied) {
      appliedRefs.push(applied);
      objectIdByMutationId.set(mutation.id, applied);
    }
  }
  // Without an audit event there is nothing to undo.
  const undoToken: string | undefined = undefined;
  return { appliedRefs, undoToken };
}
/** A reviewed batch: approved suggestions, the queue rows they settle, and the review they close. */
export type ReviewedBatch = {
  sources: SourceLinkContext[];
  pendingDeleteIds: string[];
  audit: TransactionAudit;
  /** Commit only while the review packet is still at this version. */
  reviewVersion?: { packetId: string; updatedAt: string };
  /** Settles these whole proposals together. */
  proposalIds?: string[];
  /** Moves one review packet to this status. */
  packet?: { id: string; status: "approved" | "partially_approved"; resolved?: boolean };
};
/**
 * Commits a reviewed batch in one audited transaction. The review's shape picks
 * the database function: a versioned review, whole proposals, or a packet status.
 */
export function settleReviewedBatch(userId: string, mutations: ProposedWorkspaceMutation[], db: SupabaseLike, review: ReviewedBatch) {
  const proposalIds = Array.from(new Set(review.proposalIds ?? []));
  const { packet, pendingDeleteIds } = review;
  return commitWorkspaceTransaction(userId, mutations, db, { sources: review.sources, pendingDeleteIds, audit: review.audit },
    (operations, audit) => review.reviewVersion
      ? ["om_apply_contextual_review_transaction_v2", {
          p_user_id: userId,
          p_expected_packet_id: review.reviewVersion.packetId,
          p_expected_updated_at: review.reviewVersion.updatedAt,
          // The function compares these with the stored suggestions before it writes.
          p_expected_mutations: mutations.map(m => Object.fromEntries(Object.entries(m).filter(([key]) => EXPECTED_MUTATION_KEYS.has(key)))),
          p_operations: operations,
          p_pending_delete_ids: pendingDeleteIds,
          p_proposal_ids: proposalIds,
          p_packet_status: packet?.status ?? null,
          p_packet_resolved: packet?.resolved ?? false,
          p_audit: audit,
        }]
      : proposalIds.length > 0
      ? ["om_apply_canonical_proposal_transaction_v2", {
          p_user_id: userId,
          p_operations: operations,
          p_pending_delete_ids: pendingDeleteIds,
          p_proposal_ids: proposalIds,
          p_audit: audit,
        }]
      : ["om_apply_workspace_transaction_v2", {
          p_user_id: userId,
          p_operations: operations,
          p_pending_delete_ids: pendingDeleteIds,
          p_packet_id: packet?.id ?? null,
          p_packet_status: packet?.status ?? null,
          p_packet_resolved: packet?.resolved ?? false,
          p_suppress_rule_key: null,
          p_audit: audit,
        }]);
}
const EXPECTED_MUTATION_KEYS = new Set(["id", "kind", "contact", "contactId", "contactTag", "patch", "task", "taskId", "plan", "planId", "calendarItem", "calendarItemId", "affiliation", "affiliationId", "opportunity", "opportunityId", "title", "folderPath", "noteType", "bodyMd", "path", "sessionId"]);
type TransactionWrite = { trustState?: TrustState; sources: SourceLinkContext[]; pendingDeleteIds: string[]; audit?: TransactionAudit };
type Built = ReturnType<typeof buildWorkspaceMutationTransaction>;
async function commitWorkspaceTransaction(
  userId: string,
  mutations: ProposedWorkspaceMutation[],
  db: SupabaseLike,
  write: TransactionWrite,
  databaseFunction: (operations: Built["operations"], audit: Built["audit"]) => [string, Record<string, unknown>],
) {
  if (mutations.some(item => item.kind === "create_task" && item.task.sourceEmailMessageId)) throw new Error("ASSISTANT_UNAVAILABLE");
  await validateContactTagApprovals(userId, mutations, db);
  const pendingIds = new Set(write.pendingDeleteIds);
  rejectPendingPeople(mutations.filter(mutation => pendingIds.has(mutation.id)));
  const resolved = await resolvePreviouslyApprovedReferences(userId, orderWorkspaceMutations(mutations), db);
  await checkCalendarRanges(userId, resolved, db);
  assertRpcCapable(db);
  const built = buildWorkspaceMutationTransaction(userId, resolved, write);
  const { data, error } = await db.rpc(...databaseFunction(built.operations, built.audit));
  if (error) throw new Error(error.message);

  const auditEventId = Array.isArray(data) ? (data[0] as { audit_event_id?: string } | undefined)?.audit_event_id : undefined;
  return { appliedRefs: built.appliedRefs, undoToken: auditEventId };
}
// Approving one suggestion from a review batch writes it and moves the batch
// status in one locked transaction. The transaction refuses a batch that was
// already settled, and the status change settles a paired Memory suggestion.
const RELATIONSHIP_KINDS = new Set<string>(["create_contact", "update_contact", "create_affiliation", "update_affiliation"]);
async function approvePendingMutationInBatch(userId: string, mutationId: string, db: SupabaseLike): Promise<WorkspaceMutationResult | undefined> {
  const pending = await checkedSingle<PendingWorkspaceMutationRow>(
    db.from("pending_workspace_mutations").select("*").eq("user_id", userId).eq("id", mutationId).single()
  );
  const batchId = pending.proposal_batch_id;
  // Only Relationship changes take the locked path (paired suggestions are Relationships).
  // Other kinds keep the row-by-row writer, which has handling the transaction lacks,
  // such as tag memberships and the canonical AGENTS.md note.
  if (!batchId || !RELATIONSHIP_KINDS.has(pending.payload.kind)) return undefined;
  if (pending.payload.contactReconciliation && pending.payload.contactReconciliation.classification !== "new_person") throw new Error("Answer the relationship question before approving this suggestion.");
  const [others, knowledge] = await Promise.all([
    checked(db.from("pending_workspace_mutations").select("id").eq("user_id", userId).eq("proposal_batch_id", batchId).neq("id", mutationId)),
    checked(db.from("canonical_memory_entries").select("id").eq("user_id", userId).eq("proposal_batch_id", batchId).eq("status", "suggested")),
  ]);
  const done = !(others as unknown[] | null)?.length && !(knowledge as unknown[] | null)?.length;
  const mutation = { ...pending.payload, proposalBatchId: batchId, userEditedFields: pending.user_edited_fields ?? pending.payload.userEditedFields };
  const result = await settleReviewedBatch(userId, [mutation], db, {
    pendingDeleteIds: [mutationId],
    sources: [{ proposalBatchId: batchId }],
    packet: { id: batchId, status: done ? "approved" : "partially_approved", resolved: done },
    audit: { sourceType: "review", sourceId: batchId, commandText: "Approve suggestion" },
  });
  // Another approval from the same batch may have finished meanwhile; whichever runs last closes it.
  // The approval has committed, so a failed tidy-up must not hide its result.
  if (!done) await closeEmptyBatch(userId, batchId, db).catch(error => console.warn("Could not close an emptied review batch", error));
  // Like the direct path, return no Undo token: Undo cannot revert an update.
  return { appliedRefs: result.appliedRefs };
}
async function closeEmptyBatch(userId: string, batchId: string, db: SupabaseLike) {
  const [left, knowledge] = await Promise.all([
    checked(db.from("pending_workspace_mutations").select("id").eq("user_id", userId).eq("proposal_batch_id", batchId).limit(1)),
    checked(db.from("canonical_memory_entries").select("id").eq("user_id", userId).eq("proposal_batch_id", batchId).eq("status", "suggested").limit(1)),
  ]);
  if ((left as unknown[] | null)?.length || (knowledge as unknown[] | null)?.length) return;
  const now = new Date().toISOString();
  await checked(db.from("workspace_proposal_batches").update({ status: "approved", resolved_at: now, updated_at: now })
    .eq("user_id", userId).eq("id", batchId).eq("status", "partially_approved"));
}
/**
 * How a mirror failure is handled. Each provenance keeps the policy its caller had:
 * - `report`: mirror every event and task, and report a failure as that item's outcome.
 * - `review`: like `report`, but events reach the calendar only while the
 *   connector allows approved suggestions to add them.
 * - `best_effort`: mirror events one at a time and log a failure; the change
 *   stands either way. Tasks are not mirrored.
 */
type MirrorPolicy = "report" | "review" | "best_effort";
async function mirrorSettledChanges(userId: string, refs: WorkspaceAppliedMutationRef[], policy: MirrorPolicy, mirror: WorkspaceExternalMirror) {
  if (policy === "best_effort") return { calendarSync: await mirrorCalendarItemsBestEffort(userId, refs, mirror), taskSync: [] };
  const calendarSync = policy === "review"
    ? await mirrorReviewedCalendarItems(userId, refs, mirror)
    : await mirrorCalendarItems(userId, objectIds(refs, "calendar_item"), mirror);
  const taskSync = await mirrorTasks(userId, refs, mirror);
  return { calendarSync, taskSync };
}
function objectIds(refs: WorkspaceAppliedMutationRef[], objectType: WorkspaceAppliedMutationRef["objectType"]) {
  return refs.filter(ref => ref.objectType === objectType).map(ref => ref.objectId);
}
function failure(error: unknown) {
  return { status: "failed" as const, error: error instanceof Error ? error.message : String(error) };
}
function mirrorCalendarItems(userId: string, calendarItemIds: string[], mirror: WorkspaceExternalMirror): Promise<CalendarMirrorOutcome[]> {
  return Promise.all(calendarItemIds.map(async calendarItemId => {
    try {
      return { calendarItemId, ...(await mirror.syncCalendarItem(userId, calendarItemId)) };
    } catch (error) {
      return { calendarItemId, ...failure(error) };
    }
  }));
}
/** Mirrors approved suggestions' events while the calendar connector allows it. */
export async function mirrorReviewedCalendarItems(
  userId: string,
  refs: WorkspaceAppliedMutationRef[],
  mirror: WorkspaceExternalMirror = googleWorkspaceMirror,
): Promise<CalendarMirrorOutcome[]> {
  const calendarItemIds = objectIds(refs, "calendar_item");
  if (calendarItemIds.length === 0) return [];
  try {
    const connector = await mirror.calendarConnector(userId);
    if (!connector.connected) return calendarItemIds.map(calendarItemId => ({ calendarItemId, status: "not_connected" as const }));
    if (!connector.proposalEventSyncEnabled) return calendarItemIds.map(calendarItemId => ({ calendarItemId, status: "disabled" as const }));
  } catch (error) {
    const outcome = failure(error);
    return calendarItemIds.map(calendarItemId => ({ calendarItemId, ...outcome }));
  }
  return mirrorCalendarItems(userId, calendarItemIds, mirror);
}
/** Mirrors each task to Google Tasks and its calendar projections, reporting failures per task. */
export function mirrorTasks(
  userId: string,
  refs: WorkspaceAppliedMutationRef[],
  mirror: WorkspaceExternalMirror = googleWorkspaceMirror,
): Promise<TaskMirrorOutcome[]> {
  return Promise.all(objectIds(refs, "task").map(async taskId => {
    try {
      return { taskId, ...(await mirror.syncTask(userId, taskId)) };
    } catch (error) {
      return { taskId, ...failure(error) };
    }
  }));
}
async function mirrorCalendarItemsBestEffort(userId: string, refs: WorkspaceAppliedMutationRef[], mirror: WorkspaceExternalMirror) {
  const outcomes: CalendarMirrorOutcome[] = [];
  for (const calendarItemId of objectIds(refs, "calendar_item")) {
    outcomes.push(await mirror.syncCalendarItem(userId, calendarItemId).then(
      result => ({ calendarItemId, ...result }),
      error => {
        console.error("[calendar-reply] Google sync failed:", error instanceof Error ? error.message.slice(0, 200) : "unknown");
        return { calendarItemId, ...failure(error) };
      },
    ));
  }
  return outcomes;
}
/**
 * The follow-up task a person sets on an email. It has one id per owner and
 * message, so retries and date changes converge on one row.
 */
export function emailFollowUpTaskId(ownerId: string, messageId: string) {
  return stableUuid(["manual-email-follow-up", ownerId, messageId.toLowerCase()]);
}
/**
 * Saves the follow-up for an email as an open task, reopening one that was done
 * or dismissed. Like a manual change it records an audit event and mirrors the
 * task. Only a new follow-up returns an Undo token: Undo cannot revert an update.
 */
export async function saveEmailFollowUpTask(
  userId: string,
  sourceMessageId: string,
  followUp: { title: string; deadlineDate: string },
  db: SupabaseLike = createSupabaseAdmin(),
  mirror: WorkspaceExternalMirror = googleWorkspaceMirror,
) {
  const taskId = emailFollowUpTaskId(userId, sourceMessageId);
  const { data: existing, error: readError } = await db.from("workspace_tasks").select("id").eq("user_id", userId).eq("id", taskId).maybeSingle();
  if (readError) throw new Error("Could not save the follow-up.");
  const now = new Date().toISOString();
  const { data, error } = await db.from("workspace_tasks").upsert({
    id: taskId, user_id: userId, title: followUp.title, owner: "user", status: "open",
    source_email_message_id: sourceMessageId, deadline_date: followUp.deadlineDate, completed_at: null, dismissed_at: null, updated_at: now,
  }, { onConflict: "id" }).select("id,title,deadline_date,source_email_message_id,updated_at").single();
  if (error || !data) throw new Error("Could not save the follow-up.");
  const ref = followUpRef(taskId, existing ? "update" : "insert");
  const auditEventId = await auditFollowUp(userId, sourceMessageId, ref, "Set email follow-up", db);
  return {
    task: data as { id: string; title: string; deadline_date: string; source_email_message_id: string; updated_at: string },
    undoToken: ref.operation === "insert" ? auditEventId : undefined,
    taskSync: await mirrorTasks(userId, [ref], mirror),
  };
}
/** Dismisses an email's open follow-up task, if there is one, recording and mirroring the change. */
export async function clearEmailFollowUpTask(
  userId: string,
  messageId: string,
  db: SupabaseLike = createSupabaseAdmin(),
  mirror: WorkspaceExternalMirror = googleWorkspaceMirror,
) {
  const taskId = emailFollowUpTaskId(userId, messageId);
  const now = new Date().toISOString();
  const { data, error } = await db.from("workspace_tasks")
    .update({ status: "dismissed", dismissed_at: now, updated_at: now, deadline_date: null })
    .eq("user_id", userId).eq("id", taskId).in("status", ["open", "in_progress", "waiting"]).select("id");
  if (error) throw new Error("Could not clear follow-up.");
  if (!(data as unknown[] | null)?.length) return { taskId, taskSync: [] as TaskMirrorOutcome[] };
  const ref = followUpRef(taskId, "update");
  await auditFollowUp(userId, messageId, ref, "Clear email follow-up", db);
  return { taskId, taskSync: await mirrorTasks(userId, [ref], mirror) };
}
function followUpRef(taskId: string, operation: "insert" | "update"): WorkspaceAppliedMutationRef {
  return {
    mutationId: `direct-${randomUUID()}`,
    kind: operation === "insert" ? "create_task" : "update_task",
    operation,
    objectType: "task",
    objectId: taskId,
    table: "workspace_tasks",
    ...(operation === "insert" ? { sourceRelation: "origin" as const } : {}),
  };
}
// The follow-up has been saved, so a failed audit costs only its Undo and must not report the save as failed.
async function auditFollowUp(userId: string, messageId: string, ref: WorkspaceAppliedMutationRef, commandText: string, db: SupabaseLike) {
  try {
    return await recordWorkspaceMutationAuditEvent(userId, {
      sourceType: "manual", sourceId: messageId, commandText, mutationIds: [ref.mutationId], appliedRefs: [ref],
    }, db);
  } catch (error) {
    console.warn("Could not record the email follow-up audit event", error instanceof Error ? error.message.slice(0, 200) : "unknown");
    return undefined;
  }
}
async function checked<T>(query: PromiseLike<{ data: T | null; error: { message: string } | null }>) {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data;
}
async function checkedSingle<T>(query: PromiseLike<{ data: T | null; error: { message: string } | null }>) {
  const data = await checked(query);
  if (!data) throw new Error("Expected one row.");
  return data;
}
