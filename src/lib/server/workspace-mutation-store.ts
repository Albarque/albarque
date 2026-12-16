import { InvalidCalendarRange, validCalendarRange } from "@/lib/calendar-range";
import { isExplicitCalendarCommand } from "@/lib/calendar-command";
import { orderWorkspaceMutations, collectMutationReferences } from "@/lib/relationship-mutation-order";
import { deleteAlbarqueCalendarItemFromGoogle } from "./google-calendar";
import { validateContactTagApprovals } from "./relationship-tag-approval";
import { createHash, randomUUID } from "crypto";
import { DAILY_NOTES_FOLDER, isDailyNoteDate } from "@/lib/notes";
import type { SupabaseClient } from "@supabase/supabase-js";
import { mutationFromDirectAction, withWorkspaceMutationId, type LegacyDirectWorkspaceMutationAction, type WorkspaceMutationAction, type WorkspaceMutationResult } from "@/lib/workspace-mutations";
import type { NoteType, ProposedWorkspaceMutation, TrustState, WorkspaceAppliedMutationRef } from "@/lib/types";
import { createSupabaseAdmin } from "./supabase-admin";
import { updateWorkspaceSettings, type NoteRow, type PendingWorkspaceMutationRow } from "./workspace-store";
type JsonRecord = Record<string, unknown>;
type SupabaseLike = Pick<SupabaseClient, "from">;
type SourceLinkContext = {
  emailMessageId?: string;
  proposalBatchId?: string;
  relation?: "origin" | "evidence" | "update" | "activity";
};
type ApplyMutationOptions = {
  calendarInviteId?: string;
  trustState?: TrustState;
  upsertCanonicalNote?: boolean;
  createdBy?: "user" | "agent";
  objectIdByMutationId?: Map<string, WorkspaceAppliedMutationRef>;
  source?: SourceLinkContext;
};
type WorkspaceMutationAuditRow = {
  id: string;
  user_id: string;
  source_type: "chat" | "manual" | "review" | "system";
  source_id?: string | null;
  command_text: string;
  mutation_ids: string[];
  applied_refs: WorkspaceAppliedMutationRef[];
  undo_payload: WorkspaceUndoPayload;
  created_at: string;
  undone_at?: string | null;
};
type WorkspaceUndoPayload = {
  operations?: Array<{
    type: "delete";
    table: string;
    objectType: WorkspaceAppliedMutationRef["objectType"];
    objectId: string;
  }>;
};
type WorkspaceTransactionOperation = {
  operation: "insert" | "upsert" | "update" | "delete";
  table: string;
  row?: JsonRecord;
  targetId?: string;
};
type WorkspaceTransactionOptions = {
  reviewedNote?: { id: string; beforeInsert: () => Promise<void> };
  reviewedEdit?: { noteId: string; revision: number; turnId?: string; batch?: string };
  reviewedAction?: { noteId: string; revision: number; turnId: string };
  reviewedPackets?: Array<{id:string;updatedAt:string;selectedMutationIds:string[];requiredProposalIds:string[]}>;
  reviewedMutations?: ProposedWorkspaceMutation[];
  reviewVersion?: {packetId:string;updatedAt:string};
  trustState?: TrustState;
  upsertCanonicalNote?: boolean;
  createdBy?: "user" | "agent";
  source?: SourceLinkContext;
  sources?: SourceLinkContext[];
  proposalIds?: string[];
  pendingDeleteIds?: string[];
  packet?: {
    id: string;
    status: "pending" | "partially_approved" | "approved" | "rejected" | "superseded";
    resolved?: boolean;
    suppressRuleKey?: string;
  };
  audit?: {
    sourceType: "chat" | "manual" | "review" | "system";
    sourceId?: string;
    commandText?: string;
  };
};
type BootstrapNoteRow = {
  user_id: string;
  folder_path: string;
  title: string;
  note_type: NoteType;
  body_md: string;
  frontmatter_json: JsonRecord;
  trust_state: TrustState;
  tags: string[];
  created_by: "agent";
  updated_at: string;
};
export async function applyWorkspaceMutationAction(
  userId: string,
  action: WorkspaceMutationAction,
  db: SupabaseLike = createSupabaseAdmin(),
  options: { calendarInviteId?: string } = {},
): Promise<WorkspaceMutationResult> {
  if (action.action === "delete_calendar_item") {
    const { data: item, error } = await db.from("workspace_calendar_items").select("id,external_event_id").eq("user_id",userId).eq("id",action.calendarItemId).single();
    if (error || !item) throw new Error("Calendar event not found.");
    if (item.external_event_id) {
      const sync = await deleteAlbarqueCalendarItemFromGoogle(userId, action.calendarItemId);
      if (sync.status === "not_connected") throw new Error("Reconnect Google Calendar before deleting this synced event.");
    }
    await checked(db.from("workspace_calendar_items").delete().eq("user_id",userId).eq("id",action.calendarItemId));
    return { appliedRefs: [] };
  }
  if (action.action === "approve") {
    await assertMutationBatchOpen(userId, action.mutationId, db);
    if (canUseRpc(db)) {
      const batched = await approvePendingMutationInBatch(userId, action.mutationId, db);
      if (batched) return batched;
    }
    const applied = await approvePendingMutation(userId, action.mutationId, db);
    return { appliedRefs: applied ? [applied] : [] };
  }

  if (action.action === "reject") {
    await rejectPendingMutation(userId, action.mutationId, db);
    return { appliedRefs: [] };
  }

  if (action.action === "open_daily_note") return openDailyNote(userId, action.date, db);

  if (action.action === "delete_note_folder") {
    const path = action.path;
    if (typeof path !== "string" || !path.trim()) throw new Error("Invalid folder.");
    // Check descendants literally. Folder names may contain PostgREST pattern characters.
    const [notes, folders] = await Promise.all([
      checked(db.from("notes").select("folder_path").eq("user_id", userId).neq("trust_state", "archived")),
      checked(db.from("note_folders").select("path").eq("user_id", userId)),
    ]);
    if (notes?.some(note => note.folder_path === path || note.folder_path.startsWith(path + "/"))
      || folders?.some(folder => folder.path.startsWith(path + "/"))) {
      throw new Error("Move or delete the folder’s contents first.");
    }
    await checked(db.from("note_folders").delete().eq("user_id", userId).eq("path", path).eq("created_by", "user"));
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

  if (action.action === "apply") {
    const applied = await applyApprovedWorkspaceMutation(userId, withWorkspaceMutationId(action.mutation, `direct-${randomUUID()}`), db, { createdBy: "user", calendarInviteId: options.calendarInviteId });
    return { appliedRefs: applied ? [applied] : [] };
  }

  const applied = await applyDirectWorkspaceMutation(userId, action, db);
  return { appliedRefs: applied ? [applied] : [] };
}
export function applyWorkspaceMutationToRows(
  userId: string,
  mutation: ProposedWorkspaceMutation,
  timestamp = new Date().toISOString(),
  options: { trustState?: TrustState; createdBy?: "user" | "agent" } = {}
) {
  if (mutation.kind === "create_folder") {
    return {
      operation: "upsert" as const,
      table: "note_folders" as const,
      row: {
        user_id: userId,
        path: mutation.path,
        created_by: options.createdBy ?? "agent" as const,
        metadata: {
          approved_at: timestamp,
          role: mutation.role,
          routing_guidance: mutation.routingGuidance
        }
      }
    };
  }

  if (mutation.kind === "create_note") {
    const trustState = options.trustState ?? "working";

    return {
      operation: "insert" as const,
      table: "notes" as const,
      row: {
        user_id: userId,
        folder_path: mutation.folderPath,
        title: mutation.title,
        note_type: mutation.noteType,
        body_md: mutation.bodyMd,
        ...(mutation.assisted ? { assisted_lines: [0] } : {}),
        frontmatter_json: {
          owner: options.createdBy ?? "agent",
          trustState
        },
        trust_state: trustState,
        tags: trustState === "approved" ? [mutation.noteType] : [],
        created_by: options.createdBy ?? "agent" as const,
        updated_at: timestamp
      }
    };
  }

  if (mutation.kind === "update_note") {
    return {
      operation: "update" as const,
      table: "notes" as const,
      targetId: mutation.noteId,
      row: compactRow({
        title: mutation.patch.title,
        folder_path: mutation.patch.folderPath,
        note_type: mutation.patch.noteType,
        body_md: mutation.patch.bodyMd,
        // A client may mark assisted text, but cannot claim an approved agent edit as its own.
        ...(mutation.patch.bodyMd !== undefined && (options.createdBy !== "user" || mutation.assisted)
          ? { assisted_lines: [0] } : {}),
        updated_at: timestamp
      })
    };
  }

  if (mutation.kind === "add_contact_tag") {
    return {
      operation: "insert" as const,
      table: "workspace_contact_tag_memberships" as const,
      row: {
        id: randomUUID(),
        user_id: userId,
        contact_id: mutation.contactTag.contactId,
        tag_id: mutation.contactTag.tagId,
        created_at: timestamp,
      }
    };
  }

  if (mutation.kind === "create_contact") {
    return {
      operation: "insert" as const,
      table: "workspace_contacts" as const,
      row: {
        user_id: userId,
        label: mutation.contact.label,
        localized_labels: mutation.contact.localizedLabels ?? {},
        kind: mutation.contact.kind,
        email: mutation.contact.email ?? null,
        organization: mutation.contact.organization ?? null,
        relationship_to_user: mutation.contact.relationshipToUser ?? null,
        phone: mutation.contact.phone ?? null,
        location: mutation.contact.location ?? null,
        organization_contact_id: mutation.contact.organizationContactId ?? null,
        parent_organization_id: mutation.contact.parentOrganizationId ?? null,
        status: mutation.contact.status,
        notes: mutation.contact.notes,
        entity_type: mutation.contact.entityType ?? "person",
        primary_email_normalized: mutation.contact.primaryEmailNormalized ?? normalizeEmail(mutation.contact.email) ?? null,
        importance: mutation.contact.importance ?? "normal",
        relationship_summary: mutation.contact.relationshipSummary ?? "",
        last_interaction_at: mutation.contact.lastInteractionAt ?? null,
        next_follow_up_at: mutation.contact.nextFollowUpAt ?? null,
        updated_at: timestamp
      }
    };
  }

  if (mutation.kind === "update_contact") {
    return {
      operation: "update" as const,
      table: "workspace_contacts" as const,
      targetId: mutation.contactId,
      row: compactRow({
        label: mutation.patch.label,
        localized_labels: mutation.patch.localizedLabels,
        kind: mutation.patch.kind,
        email: mutation.patch.email,
        organization: mutation.patch.organization,
        relationship_to_user: mutation.patch.relationshipToUser,
        phone: mutation.patch.phone,
        location: mutation.patch.location,
        organization_contact_id: mutation.patch.organizationContactId,
        parent_organization_id: mutation.patch.parentOrganizationId,
        status: mutation.patch.status,
        notes: mutation.patch.notes,
        entity_type: mutation.patch.entityType,
        primary_email_normalized: mutation.patch.primaryEmailNormalized ?? normalizeEmail(mutation.patch.email),
        importance: mutation.patch.importance,
        relationship_summary: mutation.patch.relationshipSummary,
        last_interaction_at: mutation.patch.lastInteractionAt,
        next_follow_up_at: mutation.patch.nextFollowUpAt,
        color: mutation.patch.color,
        updated_at: timestamp
      })
    };
  }

  if (mutation.kind === "create_affiliation") {
    return {
      operation: "insert" as const,
      table: "workspace_relationship_affiliations" as const,
      row: {
        user_id: userId,
        person_id: mutation.affiliation.personId,
        organization_id: mutation.affiliation.organizationId,
        title: mutation.affiliation.title ?? null,
        department: mutation.affiliation.department ?? null,
        starts_at: mutation.affiliation.startsAt ?? null,
        ends_at: mutation.affiliation.endsAt ?? null,
        status: mutation.affiliation.status ?? "current",
        is_primary: mutation.affiliation.isPrimary ?? false,
        updated_at: timestamp
      }
    };
  }

  if (mutation.kind === "update_affiliation") {
    return {
      operation: "update" as const,
      table: "workspace_relationship_affiliations" as const,
      targetId: mutation.affiliationId,
      row: compactRow({
        person_id: mutation.patch.personId,
        organization_id: mutation.patch.organizationId,
        title: mutation.patch.title,
        department: mutation.patch.department,
        starts_at: mutation.patch.startsAt,
        ends_at: mutation.patch.endsAt,
        status: mutation.patch.status,
        is_primary: mutation.patch.isPrimary,
        updated_at: timestamp
      })
    };
  }

  if (mutation.kind === "create_opportunity") {
    return {
      operation: "insert" as const,
      table: "workspace_opportunities" as const,
      row: {
        user_id: userId,
        title: mutation.opportunity.title,
        kind: mutation.opportunity.kind,
        contact_id: mutation.opportunity.contactId ?? null,
        status: mutation.opportunity.status,
        stage: mutation.opportunity.stage ?? stageFromLegacyOpportunityStatus(mutation.opportunity.status),
        value_label: mutation.opportunity.valueLabel ?? null,
        value_amount: mutation.opportunity.valueAmount ?? null,
        value_currency: mutation.opportunity.valueCurrency ?? null,
        deadline_at: mutation.opportunity.deadlineAt ?? null,
        next_action: mutation.opportunity.nextAction ?? "",
        next_action_due_at: mutation.opportunity.nextActionDueAt ?? null,
        decision_at: mutation.opportunity.decisionAt ?? null,
        converted_project_id: mutation.opportunity.convertedProjectId ?? null,
        risk_summary: mutation.opportunity.riskSummary ?? "",
        last_activity_at: mutation.opportunity.lastActivityAt ?? null,
        is_paused: mutation.opportunity.isPaused ?? mutation.opportunity.status === "paused",
        notes: mutation.opportunity.notes,
        updated_at: timestamp
      }
    };
  }

  if (mutation.kind === "update_opportunity") {
    return {
      operation: "update" as const,
      table: "workspace_opportunities" as const,
      targetId: mutation.opportunityId,
      row: compactRow({
        title: mutation.patch.title,
        kind: mutation.patch.kind,
        contact_id: mutation.patch.contactId,
        status: mutation.patch.status,
        stage: mutation.patch.stage,
        value_label: mutation.patch.valueLabel,
        value_amount: mutation.patch.valueAmount,
        value_currency: mutation.patch.valueCurrency,
        deadline_at: mutation.patch.deadlineAt,
        next_action: mutation.patch.nextAction,
        next_action_due_at: mutation.patch.nextActionDueAt,
        decision_at: mutation.patch.decisionAt,
        converted_project_id: mutation.patch.convertedProjectId,
        risk_summary: mutation.patch.riskSummary,
        last_activity_at: mutation.patch.lastActivityAt,
        is_paused: mutation.patch.isPaused,
        notes: mutation.patch.notes,
        updated_at: timestamp
      })
    };
  }

  if (mutation.kind === "create_task") {
    return {
      operation: "insert" as const,
      table: "workspace_tasks" as const,
      row: {
        user_id: userId,
        title: mutation.task.title,
        status: mutation.task.status,
        priority: mutation.task.priority ?? "medium",
        owner: mutation.task.owner ?? "user",
        source_type: mutation.task.sourceType ?? null,
        source_id: mutation.task.sourceId ?? null,
        project_id: mutation.task.projectId ?? null,
        opportunity_id: mutation.task.opportunityId ?? null,
        contact_id: mutation.task.contactId ?? null,
        source_email_message_id: mutation.task.sourceEmailMessageId ?? null,
        source_proposal_batch_id: mutation.task.sourceProposalBatchId ?? null,
        due_at: mutation.task.dueAt ?? null,
        deadline_at: mutation.task.deadlineAt ?? null,
        deadline_date: mutation.task.deadlineDate ?? null,
        scheduled_start_at: mutation.task.scheduledStartAt ?? null,
        scheduled_end_at: mutation.task.scheduledEndAt ?? null,
        category_key: mutation.task.categoryKey ?? "work",
        calendar_item_id: null,
        google_task_id: null,
        blocked_reason: mutation.task.blockedReason ?? "",
        completed_at: mutation.task.completedAt ?? null,
        dismissed_at: mutation.task.dismissedAt ?? null,
        updated_at: timestamp
      }
    };
  }

  if (mutation.kind === "update_task") {
    return {
      operation: "update" as const,
      table: "workspace_tasks" as const,
      targetId: mutation.taskId,
      row: compactRow({
        title: mutation.patch.title,
        status: mutation.patch.status,
        priority: mutation.patch.priority,
        owner: mutation.patch.owner,
        source_type: mutation.patch.sourceType,
        source_id: mutation.patch.sourceId,
        project_id: mutation.patch.projectId,
        opportunity_id: mutation.patch.opportunityId,
        contact_id: mutation.patch.contactId,
        source_email_message_id: mutation.patch.sourceEmailMessageId,
        source_proposal_batch_id: mutation.patch.sourceProposalBatchId,
        due_at: mutation.patch.dueAt,
        deadline_at: mutation.patch.deadlineAt,
        deadline_date: mutation.patch.deadlineDate,
        scheduled_start_at: mutation.patch.scheduledStartAt,
        scheduled_end_at: mutation.patch.scheduledEndAt,
        category_key: mutation.patch.categoryKey,
        blocked_reason: mutation.patch.blockedReason,
        completed_at: mutation.patch.completedAt,
        dismissed_at: mutation.patch.dismissedAt,
        updated_at: timestamp
      })
    };
  }

  if (mutation.kind === "create_calendar_item") {
    return {
      operation: "insert" as const,
      table: "workspace_calendar_items" as const,
      row: {
        user_id: userId,
        title: mutation.calendarItem.title,
        kind: mutation.calendarItem.kind,
        starts_at: calendarStorageTimestamp(mutation.calendarItem.startsAt, mutation.calendarItem.allDay),
        ends_at: calendarStorageTimestamp(mutation.calendarItem.endsAt, mutation.calendarItem.allDay) ?? null,
        all_day: mutation.calendarItem.allDay ?? false,
        location: mutation.calendarItem.location ?? null,
        external_event_id: null,
        ...(mutation.calendarItem.icalUid ? { ical_uid: mutation.calendarItem.icalUid } : {}),
        notes: mutation.calendarItem.notes ?? "",
        color_id: mutation.calendarItem.colorId || null,
        reminder_minutes: mutation.calendarItem.reminderMinutes ?? null,
        source_type: mutation.calendarItem.sourceType ?? null,
        source_id: mutation.calendarItem.sourceId ?? null,
        updated_at: timestamp
      }
    };
  }

  if (mutation.kind === "update_calendar_item") {
    return {
      operation: "update" as const,
      table: "workspace_calendar_items" as const,
      targetId: mutation.calendarItemId,
      row: compactRow({
        title: mutation.patch.title,
        kind: mutation.patch.kind,
        starts_at: calendarStorageTimestamp(mutation.patch.startsAt, mutation.patch.allDay),
        ends_at: mutation.patch.endsAt === "" ? null : calendarStorageTimestamp(mutation.patch.endsAt, mutation.patch.allDay),
        all_day: mutation.patch.allDay,
        location: mutation.patch.location,
        ical_uid: mutation.patch.icalUid,
        notes: mutation.patch.notes,
        color_id: mutation.patch.colorId === "" ? null : mutation.patch.colorId,
        reminder_minutes: mutation.patch.reminderMinutes,
        source_type: mutation.patch.sourceType,
        source_id: mutation.patch.sourceId,
        updated_at: timestamp
      })
    };
  }

  if (mutation.kind === "create_plan") {
    return {
      operation: "insert" as const,
      table: "workspace_plans" as const,
      row: {
        user_id: userId,
        title: mutation.plan.title,
        kind: mutation.plan.kind,
        status: mutation.plan.status,
        goal_ids: mutation.plan.goalIds,
        summary: mutation.plan.summary,
        outcome: (mutation.plan.outcome ?? mutation.plan.summary) || mutation.plan.title,
        starts_at: mutation.plan.startsAt ?? null,
        target_at: mutation.plan.targetAt ?? null,
        progress_percent: mutation.plan.progressPercent ?? null,
        risk_summary: mutation.plan.riskSummary ?? "",
        blocker_summary: mutation.plan.blockerSummary ?? "",
        opportunity_id: mutation.plan.opportunityId ?? null,
        next_action_task_id: mutation.plan.nextActionTaskId ?? null,
        project_version: mutation.plan.projectVersion ?? 1,
        updated_at: timestamp
      }
    };
  }

  if (mutation.kind === "update_plan") {
    return {
      operation: "update" as const,
      table: "workspace_plans" as const,
      targetId: mutation.planId,
      row: compactRow({
        title: mutation.patch.title,
        kind: mutation.patch.kind,
        status: mutation.patch.status,
        goal_ids: mutation.patch.goalIds,
        summary: mutation.patch.summary,
        outcome: mutation.patch.outcome,
        starts_at: mutation.patch.startsAt,
        target_at: mutation.patch.targetAt,
        progress_percent: mutation.patch.progressPercent,
        risk_summary: mutation.patch.riskSummary,
        blocker_summary: mutation.patch.blockerSummary,
        opportunity_id: mutation.patch.opportunityId,
        next_action_task_id: mutation.patch.nextActionTaskId,
        project_version: mutation.patch.projectVersion,
        updated_at: timestamp
      })
    };
  }

  return {
    operation: "insert" as const,
    table: "agent_session_items" as const,
    row: {
      user_id: userId,
      session_id: mutation.sessionId,
      title: mutation.title,
      detail: mutation.detail,
      status: mutation.status,
      source_ref_ids: [],
      updated_at: timestamp
    },
    sessionUpdate: {
      status: mutation.status,
      updated_at: timestamp
    }
  };
}
export async function storePendingMutations(
  userId: string,
  mutations: ProposedWorkspaceMutation[],
  db: SupabaseLike = createSupabaseAdmin()
) {
  if (mutations.length === 0) {
    return;
  }

  await checked(
    db.from("pending_workspace_mutations").upsert(
      mutations.map((mutation) => ({
        id: mutation.id,
        user_id: userId,
        kind: mutation.kind,
        payload: mutation,
        proposal_batch_id: mutation.proposalBatchId ?? null,
        sequence_no: mutation.sequenceNo ?? 0,
        dedupe_key: mutation.dedupeKey ?? null,
        reason: mutation.reason ?? "",
        evidence_json: mutation.evidence ?? [],
        confidence: mutation.confidence ?? null,
        depends_on_mutation_ids: mutation.dependsOnMutationIds ?? [],
        selected: mutation.selected ?? true
      })),
      { onConflict: "id" }
    )
  );
}
export async function applyWorkspaceMutationsDirectly(
  userId: string,
  mutations: ProposedWorkspaceMutation[],
  db: SupabaseLike = createSupabaseAdmin(),
  options: { audit?: { sourceType: "chat" | "manual" | "system"; sourceId?: string; commandText?: string } } = {}
) {
  if (options.audit && canUseRpc(db)) {
    return applyWorkspaceMutationBatchTransaction(userId, mutations, db, {
      trustState: "approved",
      upsertCanonicalNote: true,
      audit: options.audit
    });
  }

  const appliedRefs: WorkspaceAppliedMutationRef[] = [];
  const objectIdByMutationId = new Map<string, WorkspaceAppliedMutationRef>();

  for (const mutation of mutations) {
    const applied = await applyApprovedWorkspaceMutation(userId, mutation, db, {
      trustState: "approved",
      upsertCanonicalNote: true,
      objectIdByMutationId
    });
    if (applied) {
      appliedRefs.push(applied);
      objectIdByMutationId.set(mutation.id, applied);
    }
  }

  const undoToken = options.audit
    ? await recordWorkspaceMutationAuditEvent(userId, {
        sourceType: options.audit.sourceType,
        sourceId: options.audit.sourceId,
        commandText: options.audit.commandText ?? "",
        mutationIds: mutations.map((mutation) => mutation.id),
        appliedRefs
      }, db)
    : undefined;

  return { appliedRefs, undoToken };
}
function rejectPendingPeople(mutations: ProposedWorkspaceMutation[]) {
  if (mutations.some(item => item.kind === "create_contact")) throw new Error("Add this person manually in Relationships.");
}
export async function applyWorkspaceMutationBatchTransaction(
  userId: string,
  mutations: ProposedWorkspaceMutation[],
  db: SupabaseLike = createSupabaseAdmin(),
  options: WorkspaceTransactionOptions = {}
) {
  if (mutations.some(item => item.kind === "create_task" && item.task.sourceEmailMessageId)) throw new Error("ASSISTANT_UNAVAILABLE");
  await validateContactTagApprovals(userId, mutations, db);
  const pendingIds = new Set(options.pendingDeleteIds ?? []);
  rejectPendingPeople(mutations.filter(mutation => pendingIds.has(mutation.id)));
  if (options.reviewedAction && (!canUseRpc(db) || mutations.length !== 1 ||
      (mutations[0].kind !== "create_task" && mutations[0].kind !== "create_calendar_item"))) throw new Error("Invalid note action");
  if (options.reviewedEdit && (!canUseRpc(db) || mutations.length !== 1 || mutations[0].kind !== "update_note" ||
      mutations[0].noteId !== options.reviewedEdit.noteId)) throw new Error("Invalid reviewed edit");
  if (options.reviewedNote && (!canUseRpc(db) || mutations.length !== 1 ||
      mutations[0].id !== options.reviewedNote.id || mutations[0].kind !== "create_note")) {
    throw new Error("A reviewed note requires a single atomic insert.");
  }
  const expectedMutations = options.reviewedMutations ?? mutations;
  mutations = await resolvePreviouslyApprovedReferences(userId, orderWorkspaceMutations(mutations), db);
  if (!canUseRpc(db)) {
    if (options.reviewedPackets || (options.proposalIds?.length ?? 0) > 1) {
      throw new Error("Atomic dependency Proposal approval requires the canonical proposal transaction RPC.");
    }
    return applyWorkspaceMutationBatchFallback(userId, mutations, db, options);
  }

  await checkCalendarRanges(userId, mutations, db);
  const built = buildWorkspaceMutationTransaction(userId, mutations, options);
  const proposalIds = Array.from(new Set(options.proposalIds ?? []));
  await options.reviewedNote?.beforeInsert();
  const { data, error } = options.reviewedAction
    ? await db.rpc("om_apply_note_action", {
        p_user_id: userId, p_note_id: options.reviewedAction.noteId, p_revision: options.reviewedAction.revision,
        p_turn_id: options.reviewedAction.turnId, p_operations: built.operations, p_audit: built.audit
      })
    : options.reviewedEdit
    ? await db.rpc("om_apply_living_note_edit", {
        p_user_id: userId, p_note_id: options.reviewedEdit.noteId, p_revision: options.reviewedEdit.revision,
        p_turn_id: options.reviewedEdit.turnId ?? null, p_batch: options.reviewedEdit.batch ?? null,
        p_operations: built.operations, p_audit: built.audit
      })
    : options.reviewedPackets
    ? await db.rpc("om_apply_relationship_review_transaction", {
        p_user_id: userId,
        p_packets: options.reviewedPackets,
        p_expected_mutations: expectedMutations.map(m => Object.fromEntries(Object.entries(m).filter(([key]) => ["id","kind","contact","affiliation"].includes(key)))),
        p_operations: built.operations,
        p_pending_delete_ids: options.pendingDeleteIds ?? [],
        p_audit: built.audit,
      })
    : options.reviewVersion
    ? await db.rpc("om_apply_contextual_review_transaction_v2", {
        p_user_id:userId, p_expected_packet_id:options.reviewVersion.packetId,p_expected_updated_at:options.reviewVersion.updatedAt,
        p_expected_mutations:expectedMutations.map(m=>Object.fromEntries(Object.entries(m).filter(([key])=>["id","kind","contact","contactId","contactTag","patch","task","taskId","plan","planId","calendarItem","calendarItemId","affiliation","affiliationId","opportunity","opportunityId","title","folderPath","noteType","bodyMd","path","sessionId"].includes(key)))),
        p_operations:built.operations,p_pending_delete_ids:options.pendingDeleteIds??[],p_proposal_ids:proposalIds,
        p_packet_status:options.packet?.status??null,p_packet_resolved:options.packet?.resolved??false,p_audit:built.audit
      })
    : proposalIds.length > 0
    ? await db.rpc("om_apply_canonical_proposal_transaction_v2", {
        p_user_id: userId,
        p_operations: built.operations,
        p_pending_delete_ids: options.pendingDeleteIds ?? [],
        p_proposal_ids: proposalIds,
        p_audit: built.audit
      })
    : await db.rpc("om_apply_workspace_transaction_v2", {
        p_user_id: userId,
        p_operations: built.operations,
        p_pending_delete_ids: options.pendingDeleteIds ?? [],
        p_packet_id: options.packet?.id ?? null,
        p_packet_status: options.packet?.status ?? null,
        p_packet_resolved: options.packet?.resolved ?? false,
        p_suppress_rule_key: options.packet?.suppressRuleKey ?? null,
        p_audit: built.audit
      });
  if (error) throw new Error(error.message);

  const auditEventId = Array.isArray(data) ? (data[0] as { audit_event_id?: string } | undefined)?.audit_event_id : undefined;
  return { appliedRefs: built.appliedRefs, undoToken: auditEventId };
}
function buildWorkspaceMutationTransaction(
  userId: string,
  mutations: ProposedWorkspaceMutation[],
  options: WorkspaceTransactionOptions
) {
  const operations: WorkspaceTransactionOperation[] = [];
  const appliedRefs: WorkspaceAppliedMutationRef[] = [];
  const objectIdByMutationId = new Map<string, WorkspaceAppliedMutationRef>();

  for (const originalMutation of orderWorkspaceMutations(mutations)) {
    const mutation = resolveMutationReferences(originalMutation, objectIdByMutationId);
    const applied = applyWorkspaceMutationToRows(userId, mutation, new Date().toISOString(), { trustState: options.trustState, createdBy: options.createdBy });
    const row = "row" in applied ? ({ ...(applied.row as JsonRecord) } as JsonRecord) : {};

    let operation: WorkspaceTransactionOperation;
    let inserted: { id: string };

    if (applied.operation === "update") {
      inserted = { id: applied.targetId };
      operation = {
        operation: "update",
        table: applied.table,
        targetId: applied.targetId,
        // The transaction verifies ownership on updates as well as inserts.
        row: { user_id: userId, ...row }
      };
    } else {
      inserted = { id: String(row.id ?? options.reviewedNote?.id ?? randomUUID()) };
      if (!row.id) row.id = inserted.id;
      operation = {
        operation: shouldUpsertWorkspaceMutation(mutation, applied.table, options) ? "upsert" : "insert",
        table: applied.table,
        row
      };
      inserted = { id: String(row.id) };
    }
    operations.push(operation);

    if (mutation.kind === "update_session" && applied.table === "agent_session_items") {
      operations.push({
        operation: "update",
        table: "agent_sessions",
        targetId: mutation.sessionId,
        row: {
          user_id: userId,
          ...applied.sessionUpdate
        } as JsonRecord
      });
    }

  if (mutation.kind === "create_note") {
      operations.push(...canonicalNoteSettingOperations(userId, mutation, inserted.id));
    }

    const ref = appliedMutationRef(mutation, applied, inserted);
    if (ref) {
      appliedRefs.push(ref);
      objectIdByMutationId.set(mutation.id, ref);
      const sources = uniqueSourceLinkContexts(options.sources ?? (options.source ? [options.source] : []));
      const ownedSources = mutation.proposalBatchId ? sources.filter(source => source.proposalBatchId === mutation.proposalBatchId) : [];
      for (const source of ownedSources.length ? ownedSources : sources) {
        const sourceRef = workspaceObjectSourceRefOperation(userId, ref, source);
        if (sourceRef) operations.push(sourceRef);
      }
    }
    operations.push(...workspaceContactIdentityOperations(userId, mutation, inserted.id));
  }

  return {
    operations,
    appliedRefs,
    audit: options.audit
      ? {
          sourceType: options.audit.sourceType,
          sourceId: options.audit.sourceId,
          commandText: options.audit.commandText ?? "",
          mutationIds: mutations.map((mutation) => mutation.id),
          appliedRefs,
          undoPayload: buildUndoPayload(appliedRefs)
        }
      : null
  };
}
async function applyWorkspaceMutationBatchFallback(
  userId: string,
  mutations: ProposedWorkspaceMutation[],
  db: SupabaseLike,
  options: WorkspaceTransactionOptions
) {
  const appliedRefs: WorkspaceAppliedMutationRef[] = [];
  const sources = uniqueSourceLinkContexts(options.sources ?? (options.source ? [options.source] : []));
  const objectIdByMutationId = new Map<string, WorkspaceAppliedMutationRef>();
  for (const mutation of mutations) {
    const applied = await applyApprovedWorkspaceMutation(userId, mutation, db, {
      trustState: options.trustState,
      upsertCanonicalNote: options.upsertCanonicalNote,
      objectIdByMutationId,
      source: sources[0]
    });
    if (applied) {
      appliedRefs.push(applied);
      objectIdByMutationId.set(mutation.id, applied);
      for (const source of sources.slice(1)) {
        await upsertWorkspaceObjectSourceRef(userId, applied, source, db);
      }
    }
  }

  if (options.pendingDeleteIds?.length) {
    for (const id of options.pendingDeleteIds) {
      await rejectPendingMutation(userId, id, db);
    }
  }

  const undoToken = options.audit
    ? await recordWorkspaceMutationAuditEvent(userId, {
        sourceType: options.audit.sourceType,
        sourceId: options.audit.sourceId,
        commandText: options.audit.commandText ?? "",
        mutationIds: mutations.map((mutation) => mutation.id),
        appliedRefs
      }, db)
    : undefined;
  return { appliedRefs, undoToken };
}
function shouldUpsertWorkspaceMutation(
  mutation: ProposedWorkspaceMutation,
  table: string,
  options: WorkspaceTransactionOptions
) {
  void mutation;
  void options;
  if (table === "note_folders") return true;
  return false;
}
function uniqueSourceLinkContexts(sources: SourceLinkContext[]) {
  const unique = new Map<string, SourceLinkContext>();
  for (const source of sources) {
    const key = source.emailMessageId
      ? `email:${source.emailMessageId}`
      : `proposal:${source.proposalBatchId ?? ""}:${source.relation ?? ""}`;
    unique.set(key, source);
  }
  return Array.from(unique.values());
}
function canonicalNoteSettingOperations(
  userId: string,
  mutation: ProposedWorkspaceMutation,
  noteId: string
): WorkspaceTransactionOperation[] {
  if (mutation.kind !== "create_note") return [];
  const lowerTitle = mutation.title.toLowerCase();
  const row: JsonRecord = { user_id: userId, updated_at: new Date().toISOString() };

  if (lowerTitle === "identity.md" || mutation.noteType === "identity") {
    row.identity_note_id = noteId;
  }
  if (lowerTitle === "soul.md" || mutation.noteType === "soul") {
    row.soul_note_id = noteId;
  }
  if (lowerTitle === "agents.md") {
    row.agents_note_id = noteId;
  }

  return Object.keys(row).length > 2
    ? [{ operation: "upsert", table: "workspace_settings", row }]
    : [];
}
export function workspaceObjectSourceRefOperation(
  userId: string,
  applied: WorkspaceAppliedMutationRef,
  source?: SourceLinkContext
): WorkspaceTransactionOperation | undefined {
  if (!["relationship", "opportunity", "project", "task", "calendar_item", "note"].includes(applied.objectType)) {
    return undefined;
  }
  if (!source?.emailMessageId && !source?.proposalBatchId) {
    return undefined;
  }
  return {
    operation: "upsert",
    table: "workspace_object_source_refs",
    row: {
      id: randomUUID(),
      user_id: userId,
      object_type: applied.objectType,
      object_id: applied.objectId,
      email_message_id: source.emailMessageId ?? null,
      proposal_batch_id: source.proposalBatchId ?? null,
      relation: source.relation ?? applied.sourceRelation ?? "evidence"
    }
  };
}
export async function approvePendingMutation(
  userId: string,
  mutationId: string,
  db: SupabaseLike = createSupabaseAdmin(),
  options: { objectIdByMutationId?: Map<string, WorkspaceAppliedMutationRef>; source?: SourceLinkContext } = {}
) {
  const pending = await checkedSingle<PendingWorkspaceMutationRow>(
    db.from("pending_workspace_mutations").select("*").eq("user_id", userId).eq("id", mutationId).single()
  );
  if (pending.payload.contactReconciliation && pending.payload.contactReconciliation.classification !== "new_person") throw new Error("Answer the relationship question before approving this suggestion.");
  const mutation = resolveMutationReferences({ ...pending.payload, userEditedFields: pending.user_edited_fields ?? pending.payload.userEditedFields }, options.objectIdByMutationId);
  rejectPendingPeople([mutation]);
  const applied = await applyApprovedWorkspaceMutation(userId, mutation, db, { source: options.source });
  await rejectPendingMutation(userId, mutationId, db);
  return applied;
}
// Approving one suggestion from a review batch writes it and moves the batch
// status in one locked transaction. The transaction refuses a batch that was
// already settled, and the status change settles a paired Memory suggestion.
const RELATIONSHIP_KINDS = new Set<string>(["create_contact", "update_contact", "create_affiliation", "update_affiliation"]);
export async function approvePendingMutationInBatch(userId: string, mutationId: string, db: SupabaseLike): Promise<WorkspaceMutationResult | undefined> {
  const pending = await checkedSingle<PendingWorkspaceMutationRow>(
    db.from("pending_workspace_mutations").select("*").eq("user_id", userId).eq("id", mutationId).single()
  );
  const batchId = pending.proposal_batch_id;
  // Only Relationship changes take the locked path (paired suggestions are Relationships).
  // Other kinds keep the direct writer, which has handling the transaction lacks,
  // such as tag memberships and the canonical AGENTS.md note.
  if (!batchId || !RELATIONSHIP_KINDS.has(pending.payload.kind)) return undefined;
  if (pending.payload.contactReconciliation && pending.payload.contactReconciliation.classification !== "new_person") throw new Error("Answer the relationship question before approving this suggestion.");
  const [others, knowledge] = await Promise.all([
    checked(db.from("pending_workspace_mutations").select("id").eq("user_id", userId).eq("proposal_batch_id", batchId).neq("id", mutationId)),
    checked(db.from("canonical_memory_entries").select("id").eq("user_id", userId).eq("proposal_batch_id", batchId).eq("status", "suggested")),
  ]);
  const done = !(others as unknown[] | null)?.length && !(knowledge as unknown[] | null)?.length;
  const mutation = { ...pending.payload, proposalBatchId: batchId, userEditedFields: pending.user_edited_fields ?? pending.payload.userEditedFields };
  const result = await applyWorkspaceMutationBatchTransaction(userId, [mutation], db, {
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
// A suggestion settled elsewhere (for example kept in Memory instead) keeps its
// mutation rows for de-duplication, so they must not be approvable one by one.
async function assertMutationBatchOpen(userId: string, mutationId: string, db: SupabaseLike) {
  const pending = await checkedSingle<{ proposal_batch_id: string | null }>(
    db.from("pending_workspace_mutations").select("proposal_batch_id").eq("user_id", userId).eq("id", mutationId).single()
  );
  if (!pending.proposal_batch_id) return;
  const batch = await checkedSingle<{ status: string }>(
    db.from("workspace_proposal_batches").select("status").eq("user_id", userId).eq("id", pending.proposal_batch_id).single()
  );
  if (batch.status !== "pending" && batch.status !== "partially_approved") throw new Error("This suggestion was already settled.");
}
async function rejectPendingMutation(userId: string, mutationId: string, db: SupabaseLike = createSupabaseAdmin()) {
  await checked(db.from("pending_workspace_mutations").delete().eq("user_id", userId).eq("id", mutationId));
}
async function applyDirectWorkspaceMutation(userId: string, action: LegacyDirectWorkspaceMutationAction, db: SupabaseLike) {
  const mutation = mutationFromDirectAction(action, `direct-${randomUUID()}`);
  return applyApprovedWorkspaceMutation(userId, mutation, db);
}
// Validate effective values for partial edits, including consecutive edits in one batch.
async function checkCalendarRanges(userId: string, mutations: ProposedWorkspaceMutation[], db: SupabaseLike) {
  type Schedule = { starts_at: string; ends_at: string | null; all_day: boolean };
  const schedules = new Map<string, Schedule>();
  for (const mutation of mutations) {
    if (mutation.kind === "create_calendar_item") {
      const { startsAt, endsAt, allDay } = mutation.calendarItem;
      if (!validCalendarRange(startsAt, endsAt, allDay)) throw new InvalidCalendarRange();
    }
    if (mutation.kind !== "update_calendar_item") continue;
    const { calendarItemId, patch } = mutation;
    if (patch.startsAt === undefined && patch.endsAt === undefined && patch.allDay === undefined) continue;
    const prior = patch.startsAt !== undefined && patch.endsAt !== undefined && patch.allDay !== undefined
      ? undefined
      : schedules.get(calendarItemId) ?? await checkedSingle<Schedule>(
        db.from("workspace_calendar_items").select("starts_at,ends_at,all_day").eq("user_id", userId).eq("id", calendarItemId).single()
      );
    const starts_at = patch.startsAt ?? prior?.starts_at ?? "";
    const ends_at = patch.endsAt === undefined ? prior?.ends_at ?? null : patch.endsAt || null;
    const all_day = patch.allDay ?? prior?.all_day ?? false;
    if (!validCalendarRange(starts_at, ends_at, all_day)) throw new InvalidCalendarRange();
    schedules.set(calendarItemId, { starts_at, ends_at, all_day });
  }
}

async function applyApprovedWorkspaceMutation(
  userId: string,
  mutation: ProposedWorkspaceMutation,
  db: SupabaseLike,
  options: ApplyMutationOptions = {}
) {
  await checkCalendarRanges(userId, [mutation], db);
  if (mutation.kind === "create_task" && mutation.task.sourceEmailMessageId) throw new Error("ASSISTANT_UNAVAILABLE");
  const applied = applyWorkspaceMutationToRows(userId, mutation, new Date().toISOString(), { trustState: options.trustState, createdBy: options.createdBy });
  if (options.calendarInviteId && applied.operation === "insert" && applied.table === "workspace_calendar_items") {
    Object.assign(applied.row, { calendar_invite_id: options.calendarInviteId });
  }
  const inserted = await writeAppliedWorkspaceMutation(userId, mutation, applied, db, {
    upsertCanonicalNote: options.upsertCanonicalNote
  });

  if (mutation.kind === "create_note" && inserted) {
    await updateCanonicalNoteSettings(userId, mutation, inserted.id, db);
  }

  const ref = appliedMutationRef(mutation, applied, inserted);
  if (ref && options.source) {
    await upsertWorkspaceObjectSourceRef(userId, ref, options.source, db);
  }
  return ref;
}
async function openDailyNote(userId: string, date: string, db: SupabaseLike): Promise<WorkspaceMutationResult> {
  if (!isDailyNoteDate(date)) throw new Error("Invalid daily note date.");
  // A stable per-owner ID makes parallel requests and lost-response retries converge.
  const hex = createHash("sha256").update(JSON.stringify(["albarque-daily-note", userId, date])).digest("hex");
  const id = [hex.slice(0, 8), hex.slice(8, 12), "8" + hex.slice(13, 16), "a" + hex.slice(17, 20), hex.slice(20, 32)].join("-");
  const base = db.from("notes");
  const inserted = await checkedMaybe<NoteRow>(base.upsert({
    id, user_id: userId, folder_path: DAILY_NOTES_FOLDER, title: date, note_type: "user",
    body_md: "", frontmatter_json: { owner: "user", trustState: "working", dailyDate: date },
    trust_state: "working", created_by: "user",
  }, { onConflict: "id", ignoreDuplicates: true }).select("*").maybeSingle());
  let row = inserted ?? await checkedSingle<NoteRow>(db.from("notes").select("*").eq("user_id", userId).eq("id", id).single());
  if (row.trust_state === "archived") {
    await updateNoteTrustState(userId, id, "working", db);
    row = await checkedSingle<NoteRow>(db.from("notes").select("*").eq("user_id", userId).eq("id", id).single());
  }
  return { appliedRefs: [], created: !!inserted, note: {
    id, title: row.title, folderPath: row.folder_path, bodyMd: row.body_md, noteType: "user",
    frontmatter: row.frontmatter_json, trustState: row.trust_state, tags: row.tags, sourceRefs: [], updatedAt: row.updated_at,
  } };
}
async function addUserFolder(userId: string, path: string, db: SupabaseLike) {
  await checked(
    db.from("note_folders").upsert(
      {
        user_id: userId,
        path,
        created_by: "user",
        metadata: {}
      },
      { onConflict: "user_id,path", ignoreDuplicates: true }
    )
  );
}
async function updateNoteTrustState(
  userId: string,
  noteId: string,
  trustState: TrustState,
  db: SupabaseLike
) {
  const note = await checkedSingle<Pick<NoteRow, "frontmatter_json" | "tags">>(
    db.from("notes").select("frontmatter_json,tags").eq("user_id", userId).eq("id", noteId).single()
  );
  const tags = trustState === "approved" ? ["memory", "approved"] : [trustState];
  await checked(
    db
      .from("notes")
      .update({
        trust_state: trustState,
        library_archived_from: null,
        frontmatter_json: {
          ...note.frontmatter_json,
          trustState,
          reviewedAt: new Date().toISOString()
        },
        tags: mergeTags(note.tags, tags),
        updated_at: new Date().toISOString()
      })
      .eq("user_id", userId)
      .eq("id", noteId)
  );
}
async function writeAppliedWorkspaceMutation(
  userId: string,
  mutation: ProposedWorkspaceMutation,
  applied: ReturnType<typeof applyWorkspaceMutationToRows>,
  db: SupabaseLike,
  options: { upsertCanonicalNote?: boolean } = {}
) {
  if (applied.operation === "update") {
    await checked(db.from(applied.table).update(applied.row as never).eq("user_id", userId).eq("id", applied.targetId));
    await upsertWorkspaceContactIdentities(userId, applied.targetId, mutation, db);
    return { id: applied.targetId };
  }

  if (applied.table === "note_folders") {
    return checkedSingle<{ id: string }>(
      db
        .from("note_folders")
        .upsert(applied.row, { onConflict: "user_id,path" })
        .select("id")
        .single()
    );
  }

  if (applied.table === "notes") {
    return options.upsertCanonicalNote || (mutation.kind === "create_note" && isCanonicalOpenClawTitle(mutation.title))
      ? upsertApprovedBootstrapNote(userId, mutation, applied.row as BootstrapNoteRow, db)
      : checkedSingle<{ id: string }>(db.from("notes").insert(applied.row).select("id").single());
  }

  const inserted = await checkedSingle<{ id: string }>(db.from(applied.table).insert(applied.row as never).select("id").single());

  if (mutation.kind === "update_session" && applied.table === "agent_session_items") {
    await checked(db.from("agent_sessions").update(applied.sessionUpdate).eq("user_id", userId).eq("id", mutation.sessionId));
  }
  await upsertWorkspaceContactIdentities(userId, inserted.id, mutation, db);

  return inserted;
}
function workspaceContactIdentityOperations(
  userId: string,
  mutation: ProposedWorkspaceMutation,
  contactId: string
): WorkspaceTransactionOperation[] {
  return workspaceContactIdentityRows(userId, mutation, contactId).map((row) => ({
    operation: "upsert",
    table: "workspace_contact_identities",
    row
  }));
}
async function upsertWorkspaceContactIdentities(
  userId: string,
  contactId: string,
  mutation: ProposedWorkspaceMutation,
  db: SupabaseLike
) {
  const rows = workspaceContactIdentityRows(userId, mutation, contactId);
  if (rows.length === 0) return;
  await checked(
    db
      .from("workspace_contact_identities")
      .upsert(rows as never, { onConflict: "user_id,identity_type,identity_value" })
  );
}
function workspaceContactIdentityRows(
  userId: string,
  mutation: ProposedWorkspaceMutation,
  contactId: string
): JsonRecord[] {
  const identities =
    mutation.kind === "create_contact"
      ? mutation.contact.identities ?? []
      : mutation.kind === "update_contact"
        ? mutation.patch.identities ?? []
        : [];
  const now = new Date().toISOString();
  const seen = new Set<string>();

  return identities.flatMap((identity) => {
    const value = identity.value.trim().toLowerCase();
    if (!value) return [];
    const key = `${identity.type}:${value}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{
      user_id: userId,
      contact_id: contactId,
      identity_type: identity.type,
      identity_value: value,
      source: identity.source ?? "email_extraction",
      verified: identity.verified ?? false,
      created_from_message_id: identity.createdFromMessageId ?? null,
      last_seen_at: identity.lastSeenAt ?? null,
      updated_at: now
    }];
  });
}
function appliedMutationRef(
  mutation: ProposedWorkspaceMutation,
  applied: ReturnType<typeof applyWorkspaceMutationToRows>,
  row?: { id: string }
): WorkspaceAppliedMutationRef | undefined {
  const objectId = row?.id;
  if (!objectId) return undefined;
  const objectType = objectTypeForAppliedMutation(mutation, applied.table);
  if (!objectType) return undefined;

  return {
    mutationId: mutation.id,
    kind: mutation.kind,
    operation: applied.operation,
    objectType,
    objectId,
    table: applied.table,
    sourceRelation: mutation.kind.startsWith("create_") ? "origin" : "update"
  };
}
function objectTypeForAppliedMutation(mutation: ProposedWorkspaceMutation, table: string): WorkspaceAppliedMutationRef["objectType"] | undefined {
  if (table === "workspace_contacts") return "relationship";
  if (table === "workspace_contact_tag_memberships") return "relationship_tag_membership";
  if (table === "workspace_relationship_affiliations") return "affiliation";
  if (table === "workspace_opportunities") return "opportunity";
  if (table === "workspace_tasks") return "task";
  if (table === "workspace_calendar_items") return "calendar_item";
  if (table === "workspace_plans") return "project";
  if (table === "notes") return "note";
  if (table === "note_folders") return "folder";
  if (table === "agent_session_items") return "session_item";
  return mutation.kind === "create_plan" || mutation.kind === "update_plan" ? "project" : undefined;
}
export async function upsertWorkspaceObjectSourceRef(
  userId: string,
  applied: WorkspaceAppliedMutationRef,
  source: SourceLinkContext,
  db: SupabaseLike
) {
  if (!["relationship", "opportunity", "project", "task", "calendar_item", "note"].includes(applied.objectType)) {
    return;
  }
  if (!source.emailMessageId) {
    return;
  }

  await checked(
    db
      .from("workspace_object_source_refs")
      .upsert(
        {
          user_id: userId,
          object_type: applied.objectType,
          object_id: applied.objectId,
          email_message_id: source.emailMessageId ?? null,
          proposal_batch_id: source.proposalBatchId ?? null,
          relation: source.relation ?? applied.sourceRelation ?? "evidence"
        },
        { onConflict: "user_id,object_type,object_id,email_message_id,relation" }
      )
  );
}
async function resolvePreviouslyApprovedReferences(userId: string, mutations: ProposedWorkspaceMutation[], db: SupabaseLike) {
  const current = new Set(mutations.map(m => m.id));
  const missing = [...collectMutationReferences(mutations)].filter(id => !current.has(id));
  if (!missing.length) return mutations;
  const refs = new Map<string, WorkspaceAppliedMutationRef>();
  for (const id of missing) {
    const rows = await checked<Array<{applied_refs: WorkspaceAppliedMutationRef[]}>>(db.from("workspace_mutation_audit_events").select("applied_refs").eq("user_id", userId).contains("mutation_ids", [id]).is("undone_at", null));
    for (const row of rows ?? []) for (const ref of row.applied_refs ?? []) if (ref.mutationId === id) refs.set(id, ref);
    if (!refs.has(id)) throw new Error("A required relationship proposal is unavailable. Reopen this review.");
  }
  return mutations.map(m => resolveMutationReferences(m, refs));
}
function resolveMutationReferences(
  mutation: ProposedWorkspaceMutation,
  refsByMutationId?: Map<string, WorkspaceAppliedMutationRef>
): ProposedWorkspaceMutation {
  if (!refsByMutationId || refsByMutationId.size === 0) {
    return mutation;
  }

  return replaceMutationReferences(mutation, refsByMutationId) as ProposedWorkspaceMutation;
}
function replaceMutationReferences(value: unknown, refsByMutationId: Map<string, WorkspaceAppliedMutationRef>): unknown {
  if (typeof value === "string") {
    const mutationId = value.startsWith("mutation:") ? value.slice("mutation:".length) : value.startsWith("pending:") ? value.slice("pending:".length) : "";
    return mutationId && refsByMutationId.has(mutationId) ? refsByMutationId.get(mutationId)?.objectId : value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => replaceMutationReferences(item, refsByMutationId));
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, replaceMutationReferences(item, refsByMutationId)])
    );
  }
  return value;
}
// All-day dates use the same UTC-noon date carrier as calendarDraftItem.
// Preserve the supplied local date before timestamptz converts its offset.
function calendarStorageTimestamp(value: string | undefined, allDay?: boolean) {
  return value && allDay ? value.slice(0, 10) + "T12:00:00.000Z" : value;
}
export function isExplicitWorkspaceCommand(message: string, mutations: ProposedWorkspaceMutation[]) {
  if (mutations.length === 0) return false;
  const text = message.trim().toLowerCase();
  if (/\b(?:don['’]?t|do not|never|not yet|maybe|perhaps|should i|if i)\b|^[>"“]/.test(text)) return false;
  const normalized = text.replace(/^(?:(?:can|could|would|will) you\s+)?(?:please\s+)?/, "");
  if (!normalized) return false;

  if (/\bcalendar\b/.test(normalized)) return isExplicitCalendarCommand(message) && mutations.every(m => m.kind === "create_calendar_item" || m.kind === "update_calendar_item");

  return /^(create|add|make|schedule|set up|turn this into|save|mark|complete|update|change|rename|move|edit)\b/.test(normalized) ||
    /^(do it|go ahead|apply this|create it|add it|save it|mark it done)\b/.test(normalized);
}
export async function recordWorkspaceMutationAuditEvent(
  userId: string,
  input: {
    sourceType: "chat" | "manual" | "review" | "system";
    sourceId?: string;
    commandText: string;
    mutationIds: string[];
    appliedRefs: WorkspaceAppliedMutationRef[];
  },
  db: SupabaseLike = createSupabaseAdmin()
) {
  const { data, error } = await db
    .from("workspace_mutation_audit_events")
    .insert({
      user_id: userId,
      source_type: input.sourceType,
      source_id: input.sourceId ?? null,
      command_text: input.commandText,
      mutation_ids: input.mutationIds,
      applied_refs: input.appliedRefs,
      undo_payload: buildUndoPayload(input.appliedRefs)
    })
    .select("id")
    .single();

  if (error || !data) {
    throw new Error(error?.message ?? "Could not record workspace mutation audit event.");
  }
  return (data as { id: string }).id;
}
export async function undoWorkspaceMutationAuditEvent(userId: string, auditEventId: string, db: SupabaseLike = createSupabaseAdmin()) {
  if (canUseRpc(db)) {
    const { data, error } = await db.rpc("om_undo_workspace_mutation_audit_event", {
      p_user_id: userId,
      p_audit_event_id: auditEventId
    });
    if (error) throw new Error(error.message);
    const row = Array.isArray(data) ? data[0] as { undone?: boolean; reason?: string | null } | undefined : undefined;
    if (!row) throw new Error("Could not undo workspace mutation audit event.");
    return row.undone ? { undone: true as const } : { undone: false as const, reason: (row.reason ?? "already_undone") as "already_undone" };
  }

  const event = await checkedSingle<WorkspaceMutationAuditRow>(
    db
      .from("workspace_mutation_audit_events")
      .select("*")
      .eq("user_id", userId)
      .eq("id", auditEventId)
      .single()
  );

  if (event.undone_at) {
    return { undone: false, reason: "already_undone" as const };
  }

  const operations = event.undo_payload?.operations ?? [];
  for (const operation of operations) {
    await checked(
      db
        .from("workspace_object_source_refs")
        .delete()
        .eq("user_id", userId)
        .eq("object_type", operation.objectType)
        .eq("object_id", operation.objectId)
    );
    await checked(db.from(operation.table).delete().eq("user_id", userId).eq("id", operation.objectId));
  }

  await checked(
    db
      .from("workspace_mutation_audit_events")
      .update({ undone_at: new Date().toISOString() })
      .eq("user_id", userId)
      .eq("id", auditEventId)
  );

  return { undone: true as const };
}
function buildUndoPayload(appliedRefs: WorkspaceAppliedMutationRef[]): WorkspaceUndoPayload {
  return {
    operations: appliedRefs.slice().reverse()
      .filter((ref) => ref.operation === "insert" || ref.operation === "upsert")
      .flatMap((ref) => {
        const table = deletableTableForObjectType(ref.objectType);
        return table ? [{ type: "delete" as const, table, objectType: ref.objectType, objectId: ref.objectId }] : [];
      })
  };
}
function deletableTableForObjectType(objectType: WorkspaceAppliedMutationRef["objectType"]) {
  switch (objectType) {
    case "relationship":
      return "workspace_contacts";
    case "relationship_tag_membership":
      return "workspace_contact_tag_memberships";
    case "affiliation":
      return "workspace_relationship_affiliations";
    case "opportunity":
      return "workspace_opportunities";
    case "project":
      return "workspace_plans";
    case "task":
      return "workspace_tasks";
    case "calendar_item":
      return "workspace_calendar_items";
    case "note":
      return "notes";
    case "session_item":
      return "agent_session_items";
    default:
      return undefined;
  }
}
async function upsertApprovedBootstrapNote(
  userId: string,
  mutation: ProposedWorkspaceMutation,
  row: BootstrapNoteRow,
  db: SupabaseLike
) {
  if (mutation.kind !== "create_note") {
    throw new Error("Expected create_note mutation.");
  }

  const existing = await checkedMaybe<{ id: string }>(
    db
      .from("notes")
      .select("id")
      .eq("user_id", userId)
      .eq("title", mutation.title)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle()
  );

  if (!existing) {
    return checkedSingle<{ id: string }>(db.from("notes").insert(row).select("id").single());
  }

  await checked(db.from("notes").update(row).eq("user_id", userId).eq("id", existing.id));
  return existing;
}
async function updateCanonicalNoteSettings(userId: string, mutation: ProposedWorkspaceMutation, noteId: string, db: SupabaseLike) {
  if (mutation.kind !== "create_note") {
    return;
  }

  const lowerTitle = mutation.title.toLowerCase();

  if (lowerTitle === "agents.md") {
    await updateWorkspaceSettings(userId, { agentsNoteId: noteId, agentSkillNoteId: noteId }, db);
  }
}
function isCanonicalOpenClawTitle(title: string) {
  return title.toLowerCase() === "agents.md";
}
function normalizeEmail(value?: string) {
  const trimmed = value?.trim().toLowerCase();
  return trimmed || undefined;
}
function stageFromLegacyOpportunityStatus(status: "open" | "won" | "lost" | "paused" | "archived") {
  if (status === "won" || status === "lost" || status === "archived") {
    return status;
  }
  if (status === "paused") {
    return "qualifying";
  }
  return "new";
}
function compactRow<T extends Record<string, unknown>>(row: T) {
  return Object.fromEntries(Object.entries(row).filter(([, value]) => value !== undefined)) as Partial<T>;
}
function mergeTags(existing: string[], additions: string[]) {
  return Array.from(new Set([...existing, ...additions]));
}
function canUseRpc(db: SupabaseLike): db is SupabaseLike & {
  rpc: (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
} {
  return typeof (db as { rpc?: unknown }).rpc === "function";
}
async function checked<T>(query: PromiseLike<{ data: T | null; error: { message: string } | null }>) {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data;
}
async function checkedMaybe<T>(query: PromiseLike<{ data: T | null; error: { message: string } | null }>) {
  return checked(query);
}
async function checkedSingle<T>(query: PromiseLike<{ data: T | null; error: { message: string } | null }>) {
  const data = await checked(query);
  if (!data) throw new Error("Expected one row.");
  return data;
}
