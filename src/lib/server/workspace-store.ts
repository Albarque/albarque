import { libraryState } from "@/lib/knowledge-library";
import type { GeneratedRow } from "@/lib/supabase/row";
import type { ProjectOverviewState } from "@/lib/project-workspace";
import type { WorkspaceContent } from "@/lib/workspace-content";
import { randomUUID } from "crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isLegacyDemoMutation, legacyDemoChatBodies, legacyDemoFolderSeedIds, legacyDemoSessionItemTitles, legacyDemoSourceRefLabels } from "@/lib/legacy-demo-cleanup";
import { normalizeEmailDraftingPreferences } from "@/lib/manual-email-drafting-preferences";
import { workspaceWithEmailConnectionState } from "@/lib/email-workspace-state";
import { initialWorkspace } from "@/lib/sample-workspace";
import { normalizeBootstrapAnswers } from "@/lib/workspace";
import { ensureSingleAgentsNote } from "./single-agents-note";
import { grantNewAccountTrial } from "./new-account-trial";
import { recordProductEvent } from "./product-activity";
import type { AgentPermission, AgentSession, AgentSessionItem, BootstrapAnswers, BootstrapStep, CanonicalMemoryConfidence, CanonicalMemoryEntry, CanonicalMemorySection, CanonicalMemorySensitivity, CanonicalMemoryStatus, ChatMessage, Connector, ConnectorKind, ConnectorStatus, EmailDraftingPreferences, EmailConnectorSetupStatus, EmailProvider, EmailRouteSummary, MemoryAutoMode, MemoryCandidate, Note, NoteFolder, NoteType, OnboardingTodoItem, ProposedWorkspaceMutation, SessionItemStatus, SourceRef, SourceType, TrustState, Workspace, WorkspaceCalendarItem, WorkspaceContact, WorkspaceObjectSourceRef, WorkspaceOpportunity, WorkspacePlan, WorkspaceProjectMilestone, WorkspaceRelationshipAffiliation, WorkspaceTask } from "@/lib/types";
import { isLocalePreference } from "@/lib/preferences";
import { createSupabaseAdmin } from "./supabase-admin";
import { proposalAdmissionComplete, proposalBatchFromRow, type WorkspaceProposalBatchRow } from "./proposal-batch-row";
import { hydrateContactEmails } from "./contact-emails";
import { normalizeOnboardingTodos } from "../onboarding-defaults";
export type { WorkspaceProposalBatchRow } from "./proposal-batch-row";
type JsonRecord = Record<string, unknown>;
export type WorkspaceRows = {
  settings?: WorkspaceSettingsRow | null;
  connectors: ConnectorRow[];
  emailConnectors?: EmailConnectorStateRow[];
  emailRoute?: EmailRouteStateRow | null;
  noteFolders: NoteFolderRow[];
  notes: NoteRow[];
  sourceRefs: SourceRefRow[];
  noteSourceRefs: NoteSourceRefRow[];
  sessions: AgentSessionRow[];
  sessionItems: AgentSessionItemRow[];
  memoryCandidates: MemoryCandidateRow[];
  memoryFacts: MemoryFactRow[];
  canonicalMemoryEntries?: CanonicalMemoryEntryRow[];
  contacts?: WorkspaceContactRow[];
  affiliations?: WorkspaceRelationshipAffiliationRow[];
  opportunities?: WorkspaceOpportunityRow[];
  tasks?: WorkspaceTaskRow[];
  calendarItems?: WorkspaceCalendarItemRow[];
  plans?: WorkspacePlanRow[];
  proposalBatches?: WorkspaceProposalBatchRow[];
  objectSourceRefs?: WorkspaceObjectSourceRefRow[];
  projectMilestones?: WorkspaceProjectMilestoneRow[];
  pendingMutations: PendingWorkspaceMutationRow[];
};
export type WorkspaceSettingsRow =
  Pick<GeneratedRow<"workspace_settings">, "user_id" | "onboarding_complete" | "bootstrap_step" | "identity_note_id" | "soul_note_id" | "agents_note_id" | "locale_preference"> &
  Partial<Pick<GeneratedRow<"workspace_settings">, "startup_routine_id" | "updated_at">> &
  {
  bootstrap_answers: Partial<BootstrapAnswers> | null;
  onboarding_todos?: OnboardingTodoItem[] | null;
  chat_messages?: ChatMessage[] | null;
  email_drafting_preferences?: Partial<EmailDraftingPreferences> | null;
  startup_destination?: "today" | "inbox" | "manager" | "briefing" | "last_visited" | null;
  memory_auto_mode?: MemoryAutoMode | null;
};
export type ConnectorRow =
  Pick<GeneratedRow<"connectors">, "label"> &
  Partial<Pick<GeneratedRow<"connectors">, "id" | "user_id">> &
  {
  kind: ConnectorKind;
  status: ConnectorStatus;
  enabled_permissions: AgentPermission[];
  available_permissions: AgentPermission[];
  metadata?: JsonRecord | null;
};
type EmailConnectorStateRow =
  Pick<GeneratedRow<"email_connectors">, "from_email"> &
  {
  provider: EmailProvider;
  auth_method?: "smtp" | "oauth" | null;
  status: EmailConnectorSetupStatus;
};
type EmailRouteStateRow =
  Pick<GeneratedRow<"email_routes">, "agent_email" | "route_key" | "forwarding_verified" | "verification_token">;
export type NoteFolderRow =
  Pick<GeneratedRow<"note_folders">, "path"> &
  Partial<Pick<GeneratedRow<"note_folders">, "id" | "user_id">> &
  {
  created_by: "user" | "agent";
  metadata?: JsonRecord | null;
};
export type NoteRow =
  Pick<GeneratedRow<"notes">, "folder_path" | "title" | "body_md" | "tags" | "updated_at"> &
  Partial<Pick<GeneratedRow<"notes">, "id" | "user_id" | "created_at" | "assisted_lines" |
    "library_revision" | "library_date" | "library_pinned" | "library_archived_from" | "library_collections">> &
  {
  note_type: NoteType | string;
  frontmatter_json: Record<string, string | number | boolean | string[]>;
  trust_state: TrustState;
  created_by?: "user" | "agent" | "system";
};
export type SourceRefRow =
  Pick<GeneratedRow<"source_refs">, "label" | "excerpt" | "captured_at"> &
  Partial<Pick<GeneratedRow<"source_refs">, "id" | "user_id">> &
  {
  source_type: SourceType;
};
type NoteSourceRefRow =
  Pick<GeneratedRow<"note_source_refs">, "note_id" | "source_ref_id"> &
  Partial<Pick<GeneratedRow<"note_source_refs">, "user_id">>;
export type AgentSessionRow =
  Pick<GeneratedRow<"agent_sessions">, "title" | "description" | "updated_at"> &
  Partial<Pick<GeneratedRow<"agent_sessions">, "id" | "user_id" | "last_rotated_at" | "message_count">> &
  {
  kind: AgentSession["kind"];
  status: SessionItemStatus;
  doctor_warnings?: unknown[];
};
export type AgentSessionItemRow =
  Pick<GeneratedRow<"agent_session_items">, "session_id" | "title" | "detail" | "source_ref_ids"> &
  Partial<Pick<GeneratedRow<"agent_session_items">, "id" | "user_id" | "updated_at">> &
  {
  status: SessionItemStatus;
};
type MemoryCandidateRow =
  Pick<GeneratedRow<"memory_candidates">, "title" | "body_md" | "suggested_folder"> &
  Partial<Pick<GeneratedRow<"memory_candidates">, "id" | "user_id" | "source_ref_ids">> &
  {
  state: MemoryCandidate["state"];
};
type MemoryFactRow =
  Pick<GeneratedRow<"memory_facts">, "note_id" | "text" | "approved_at"> &
  Partial<Pick<GeneratedRow<"memory_facts">, "id" | "user_id" | "source_ref_ids">>;
type CanonicalMemoryEntryRow =
  Pick<GeneratedRow<"canonical_memory_entries">, "body_md" | "normalized_key" | "first_observed_at" | "last_observed_at" | "created_at" | "updated_at"> &
  Partial<Pick<GeneratedRow<"canonical_memory_entries">, "revision" | "id" | "user_id" | "last_reviewed_at">> &
  {
  reconciliation?: CanonicalMemoryEntry["reconciliation"] | null;
  section: CanonicalMemorySection;
  status: CanonicalMemoryStatus;
  confidence: CanonicalMemoryConfidence;
  sensitivity: CanonicalMemorySensitivity;
  source_type: SourceType | "system";
  source_label: GeneratedRow<"canonical_memory_entries">["source_label"] | null;
  reason: GeneratedRow<"canonical_memory_entries">["reason"] | null;
  created_by: "user" | "agent" | "system";
};
export type PendingWorkspaceMutationRow =
  Pick<GeneratedRow<"pending_workspace_mutations">, "id"> &
  Partial<Pick<GeneratedRow<"pending_workspace_mutations">, "user_id" | "proposal_batch_id" | "dedupe_key" | "confidence" | "created_at" | "updated_at">> &
  {
  kind: ProposedWorkspaceMutation["kind"];
  payload: ProposedWorkspaceMutation;
  sequence_no?: GeneratedRow<"pending_workspace_mutations">["sequence_no"] | null;
  reason?: GeneratedRow<"pending_workspace_mutations">["reason"] | null;
  evidence_json?: unknown;
  depends_on_mutation_ids?: GeneratedRow<"pending_workspace_mutations">["depends_on_mutation_ids"] | null;
  selected?: GeneratedRow<"pending_workspace_mutations">["selected"] | null;
  user_edited_fields?: GeneratedRow<"pending_workspace_mutations">["user_edited_fields"] | null;
};
export type WorkspaceObjectSourceRefRow =
  Pick<GeneratedRow<"workspace_object_source_refs">, "id" | "object_id" | "created_at"> &
  Partial<Pick<GeneratedRow<"workspace_object_source_refs">, "user_id" | "source_ref_id" | "email_message_id" | "proposal_batch_id" | "confirmation_only">> &
  {
  object_type: WorkspaceObjectSourceRef["objectType"];
  relation: WorkspaceObjectSourceRef["relation"];
};
export type WorkspaceContactRow =
  Pick<GeneratedRow<"workspace_contacts">, "label" | "notes" | "updated_at"> &
  Partial<Pick<GeneratedRow<"workspace_contacts">, "id" | "user_id" | "organization_contact_id" | "parent_organization_id" | "email" | "organization" | "relationship_to_user" | "phone" | "location" | "primary_email_normalized" | "last_interaction_at" | "next_follow_up_at" | "color" | "avatar_manual_path" | "avatar_automatic_path" | "avatar_automatic_checked_at">> &
  {
  localized_labels?: Record<string, string> | null;
  kind: WorkspaceContact["kind"];
  status: WorkspaceContact["status"];
  entity_type?: WorkspaceContact["entityType"] | null;
  importance?: WorkspaceContact["importance"] | null;
  relationship_summary?: GeneratedRow<"workspace_contacts">["relationship_summary"] | null;
  avatar_mode?: "auto" | "manual" | "initials" | null;
  avatar_updated_at?: GeneratedRow<"workspace_contacts">["avatar_updated_at"] | null;
};
export type WorkspaceRelationshipAffiliationRow =
  Pick<GeneratedRow<"workspace_relationship_affiliations">, "person_id" | "organization_id" | "updated_at"> &
  Partial<Pick<GeneratedRow<"workspace_relationship_affiliations">, "id" | "user_id" | "title" | "department" | "starts_at" | "ends_at">> &
  {
  status: "current" | "former";
  is_primary?: GeneratedRow<"workspace_relationship_affiliations">["is_primary"] | null;
  created_at?: GeneratedRow<"workspace_relationship_affiliations">["created_at"] | null;
};
export type WorkspaceOpportunityRow =
  Pick<GeneratedRow<"workspace_opportunities">, "title" | "notes" | "updated_at"> &
  Partial<Pick<GeneratedRow<"workspace_opportunities">, "id" | "user_id" | "contact_id" | "value_label" | "value_amount" | "value_currency" | "deadline_at" | "next_action_due_at" | "decision_at" | "converted_project_id" | "last_activity_at">> &
  {
  kind: WorkspaceOpportunity["kind"];
  status: WorkspaceOpportunity["status"];
  stage?: WorkspaceOpportunity["stage"] | null;
  next_action?: GeneratedRow<"workspace_opportunities">["next_action"] | null;
  risk_summary?: GeneratedRow<"workspace_opportunities">["risk_summary"] | null;
  is_paused?: GeneratedRow<"workspace_opportunities">["is_paused"] | null;
};
export type WorkspaceTaskRow =
  Pick<GeneratedRow<"workspace_tasks">, "title" | "updated_at"> &
  Partial<Pick<GeneratedRow<"workspace_tasks">, "id" | "user_id" | "source_id" | "project_id" | "opportunity_id" | "contact_id" | "source_email_message_id" | "source_proposal_batch_id" | "due_at" | "deadline_at" | "deadline_date" | "scheduled_start_at" | "scheduled_end_at" | "calendar_item_id" | "google_task_id" | "completed_at" | "dismissed_at">> &
  {
  status: WorkspaceTask["status"];
  priority?: WorkspaceTask["priority"] | null;
  owner?: WorkspaceTask["owner"] | null;
  source_type?: WorkspaceTask["sourceType"] | null;
  category_key?: GeneratedRow<"workspace_tasks">["category_key"] | null;
  blocked_reason?: GeneratedRow<"workspace_tasks">["blocked_reason"] | null;
};
export type WorkspaceCalendarItemRow =
  Pick<GeneratedRow<"workspace_calendar_items">, "title" | "starts_at" | "updated_at"> &
  Partial<Pick<GeneratedRow<"workspace_calendar_items">, "id" | "user_id" | "ends_at" | "location" | "external_event_id" | "color_id" | "reminder_minutes" | "source_id">> &
  {
  kind: WorkspaceCalendarItem["kind"];
  all_day?: GeneratedRow<"workspace_calendar_items">["all_day"] | null;
  notes?: GeneratedRow<"workspace_calendar_items">["notes"] | null;
  source_type?: WorkspaceCalendarItem["sourceType"] | null;
};
export type WorkspacePlanRow =
  Pick<GeneratedRow<"workspace_plans">, "title" | "summary" | "updated_at"> &
  Partial<Pick<GeneratedRow<"workspace_plans">, "id" | "user_id" | "starts_at" | "target_at" | "progress_percent" | "opportunity_id" | "next_action_task_id">> &
  {
  project_overview?: ProjectOverviewState;
  project_context?: import("@/lib/project-workspace").ProjectContext | null;
  kind: WorkspacePlan["kind"];
  status: WorkspacePlan["status"];
  goal_ids: WorkspacePlan["goalIds"];
  outcome?: GeneratedRow<"workspace_plans">["outcome"] | null;
  risk_summary?: GeneratedRow<"workspace_plans">["risk_summary"] | null;
  blocker_summary?: GeneratedRow<"workspace_plans">["blocker_summary"] | null;
  project_version?: GeneratedRow<"workspace_plans">["project_version"] | null;
};
export type WorkspaceProjectMilestoneRow =
  Pick<GeneratedRow<"workspace_project_milestones">, "project_id" | "title" | "sort_order" | "updated_at"> &
  Partial<Pick<GeneratedRow<"workspace_project_milestones">, "archived_at" | "deleted_at" | "details" | "id" | "user_id" | "due_at" | "completed_at">> &
  {
  status: WorkspaceProjectMilestone["status"];
};
type SupabaseLike = Pick<SupabaseClient, "from">;
type RpcCapable = SupabaseLike & {
  rpc: (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
};
export function buildWorkspaceFromRows(rows: WorkspaceRows): Workspace {
  const sourceRefsById = new Map(rows.sourceRefs.map((row) => [row.id ?? "", sourceRefFromRow(row)]));
  const sourceIdsByNoteId = rows.noteSourceRefs.reduce<Record<string, string[]>>((accumulator, link) => {
    (accumulator[link.note_id] ??= []).push(link.source_ref_id);
    return accumulator;
  }, {});
  const sourceRefsByObject = (rows.objectSourceRefs ?? []).reduce<Record<string, WorkspaceObjectSourceRef[]>>((accumulator, row) => {
    const key = `${row.object_type}:${row.object_id}`;
    (accumulator[key] ??= []).push(objectSourceRefFromRow(row));
    return accumulator;
  }, {});
  const milestonesByProjectId = (rows.projectMilestones ?? []).reduce<Record<string, WorkspaceProjectMilestone[]>>((accumulator, row) => {
    (accumulator[row.project_id] ??= []).push(projectMilestoneFromRow(row));
    return accumulator;
  }, {});
  const itemsBySessionId = rows.sessionItems.reduce<Record<string, AgentSessionItem[]>>((accumulator, row) => {
    (accumulator[row.session_id] ??= []).push(sessionItemFromRow(row));
    return accumulator;
  }, {});
  const affiliationsByPersonId = new Map<string, WorkspaceRelationshipAffiliation[]>();
  for (const row of rows.affiliations ?? []) {
    const personId = row.person_id;
    const affiliations = affiliationsByPersonId.get(personId) ?? [];
    affiliations.push(affiliationFromRow(row));
    affiliationsByPersonId.set(personId, affiliations);
  }
  const mutationBatchIds = new Set(rows.pendingMutations.map((row) => row.proposal_batch_id).filter((id): id is string => Boolean(id)));
  const awaitingAdmission = new Set((rows.proposalBatches ?? [])
    .filter(batch => !proposalAdmissionComplete(batch)).map(batch => batch.id));
  const visibleProposalBatches = (rows.proposalBatches ?? []).filter(
    (batch) => !awaitingAdmission.has(batch.id) && !isPendingEmptyProposalBatch(batch, mutationBatchIds)
  );

  const workspace: Workspace = {
    onboardingComplete: rows.settings?.onboarding_complete ?? false,
    bootstrapAnswers: rows.settings?.bootstrap_answers
      ? normalizeBootstrapAnswers(rows.settings.bootstrap_answers as BootstrapAnswers)
      : undefined,
    bootstrapStep: normalizeBootstrapStep(rows.settings?.bootstrap_step ?? "creator"),
    memoryAutoMode: normalizeMemoryAutoMode(rows.settings?.memory_auto_mode),
    emailDraftingPreferences: normalizeEmailDraftingPreferences(rows.settings?.email_drafting_preferences),
    startupDestination: rows.settings?.startup_destination ?? "inbox",
    startupRoutineId: rows.settings?.startup_routine_id ?? undefined,
    settingsOpen: false,
    onboardingTodos: normalizeOnboardingTodos(rows.settings?.onboarding_todos).map((todo) =>
      // Force `done: false` for the connect_email todo; the live connector
      // status is the source of truth. The client derives the effective
      // done-state on every render.
      todo.kind === "connect_email" ? { ...todo, done: false } : todo
    ),
    identityNoteId: rows.settings?.identity_note_id ?? undefined,
    soulNoteId: rows.settings?.soul_note_id ?? undefined,
    agentsNoteId: rows.settings?.agents_note_id ?? undefined,
    agentSkillNoteId: rows.settings?.agents_note_id ?? undefined,
    localePreference: isLocalePreference(rows.settings?.locale_preference)
      ? rows.settings?.locale_preference
      : undefined,
    pendingMutations: rows.pendingMutations
      .filter(row => !row.proposal_batch_id || !awaitingAdmission.has(row.proposal_batch_id))
      .map(pendingMutationFromRow),
    proposalBatches: visibleProposalBatches.map(proposalBatchFromRow),
    // The Instagram and TikTok placeholders are retired; older workspaces may still store them.
    connectors: rows.connectors.filter((row) => row.kind !== "instagram" && row.kind !== "tiktok").map(connectorFromRow),
    emailDrafts: [],
    emailMessages: [],
    noteFolders: rows.noteFolders.map(noteFolderFromRow),
    sessions: rows.sessions.map((row) => ({
      id: row.id ?? "",
      kind: row.kind,
      title: row.title,
      description: row.description,
      status: row.status,
      updatedAt: row.updated_at,
      lastRotatedAt: row.last_rotated_at ?? undefined,
      messageCount: row.message_count ?? undefined,
      doctorWarnings: Array.isArray(row.doctor_warnings) ? row.doctor_warnings as string[] : [],
      items: itemsBySessionId[row.id ?? ""] ?? []
    })),
    notes: rows.notes.map((row) => ({
      id: row.id ?? "",
      folderPath: row.folder_path,
      title: row.title,
      noteType: row.note_type as NoteType,
      createdBy: row.created_by,
      createdAt: row.created_at,
      assistedLines: row.assisted_lines,
      library: libraryState(row),
      bodyMd: row.body_md,
      frontmatter: row.frontmatter_json,
      trustState: row.trust_state,
      tags: row.tags,
      sourceRefs: (sourceIdsByNoteId[row.id ?? ""] ?? [])
        .map((id) => sourceRefsById.get(id))
        .filter((sourceRef): sourceRef is SourceRef => Boolean(sourceRef)),
      updatedAt: row.updated_at
    })),
    memoryCandidates: rows.memoryCandidates.map((row) => ({
      id: row.id ?? "",
      title: row.title,
      body: row.body_md,
      suggestedFolder: row.suggested_folder,
      sourceRefs: (row.source_ref_ids ?? [])
        .map((id) => sourceRefsById.get(id))
        .filter((sourceRef): sourceRef is SourceRef => Boolean(sourceRef)),
      state: row.state
    })),
    memoryFacts: rows.memoryFacts.map((row) => ({
      id: row.id ?? "",
      text: row.text,
      noteId: row.note_id,
      sourceRefIds: row.source_ref_ids ?? [],
      approvedAt: row.approved_at
    })),
    canonicalMemoryEntries: (rows.canonicalMemoryEntries ?? []).map(canonicalMemoryEntryFromRow),
    contacts: (rows.contacts ?? []).map((row) => contactFromRow(
      row,
      sourceRefsByObject[`relationship:${row.id ?? ""}`] ?? [],
      affiliationsByPersonId.get(row.id ?? "") ?? []
    )),
    opportunities: (rows.opportunities ?? []).map((row) => opportunityFromRow(row, sourceRefsByObject[`opportunity:${row.id ?? ""}`] ?? [])),
    tasks: (rows.tasks ?? []).map((row) => taskFromRow(row, sourceRefsByObject[`task:${row.id ?? ""}`] ?? [])),
    calendarItems: (rows.calendarItems ?? []).map((row) => calendarItemFromRow(row, sourceRefsByObject[`calendar_item:${row.id ?? ""}`] ?? [])),
    plans: (rows.plans ?? []).map((row) =>
      planFromRow(row, milestonesByProjectId[row.id ?? ""] ?? [], sourceRefsByObject[`project:${row.id ?? ""}`] ?? [])
    ),
    chatMessages: (rows.settings?.chat_messages ?? []).map((message) => ({
      id: message.id,
      role: message.role,
      body: message.body,
      ...(message.inlineAction
        ? {
            inlineAction: {
              label: String(message.inlineAction.label ?? ""),
              ...(message.inlineAction.kind === "connect_email"
                ? { kind: "connect_email" as const }
                : {}),
              ...(message.inlineAction.provider
                ? { provider: message.inlineAction.provider }
                : {})
            }
          }
        : {}),
      ...(Array.isArray(message.memoryEntryIds)
        ? { memoryEntryIds: message.memoryEntryIds.filter((id): id is string => typeof id === "string" && Boolean(id)) }
        : {})
    }))
  };

  if (rows.emailConnectors === undefined && rows.emailRoute === undefined) {
    return workspace;
  }

  return workspaceWithEmailConnectionState(workspace, {
    route: rows.emailRoute ? emailRouteFromRow(rows.emailRoute) : undefined,
    connectors: (rows.emailConnectors ?? []).map((row) => ({
      provider: row.provider,
      fromEmail: row.from_email,
      authMethod: row.auth_method === "oauth" ? "oauth" : "smtp",
      status: row.status
    }))
  });
}
function isPendingEmptyProposalBatch(row: WorkspaceProposalBatchRow, mutationBatchIds: Set<string>) {
  return (row.status === "pending" || row.status === "partially_approved") && !mutationBatchIds.has(row.id);
}
export function createInitialWorkspaceRows(userId: string, workspace: Workspace = initialWorkspace, timestamp = new Date().toISOString()) {
  const idBySeedId = new Map<string, string>();
  const idFor = (seedId: string) => {
    const existing = idBySeedId.get(seedId);
    if (existing) return existing;
    const next = randomUUID();
    idBySeedId.set(seedId, next);
    return next;
  };

  workspace.notes.forEach((note) => {
    idFor(note.id);
    note.sourceRefs.forEach((sourceRef) => idFor(sourceRef.id));
  });
  workspace.sessions.forEach((session) => {
    idFor(session.id);
    session.items.forEach((item) => idFor(item.id));
  });
  workspace.memoryCandidates.forEach((candidate) => {
    idFor(candidate.id);
    candidate.sourceRefs.forEach((sourceRef) => idFor(sourceRef.id));
  });
  workspace.memoryFacts.forEach((fact) => idFor(fact.id));
  workspace.contacts.forEach((contact) => idFor(contact.id));
  workspace.opportunities.forEach((opportunity) => idFor(opportunity.id));
  workspace.tasks.forEach((task) => idFor(task.id));
  workspace.calendarItems.forEach((item) => idFor(item.id));
  workspace.plans.forEach((plan) => idFor(plan.id));
  workspace.chatMessages.forEach((message) => idFor(message.id));

  const sourceRefs = uniqueById(
    [
      ...workspace.notes.flatMap((note) => note.sourceRefs),
      ...workspace.memoryCandidates.flatMap((candidate) => candidate.sourceRefs)
    ].map((sourceRef) => sourceRefToRow(userId, sourceRef, idFor(sourceRef.id)))
  );

  return {
    settings: workspaceSettingsFromWorkspace(userId, {
      ...workspace,
      identityNoteId: workspace.identityNoteId ? idFor(workspace.identityNoteId) : undefined,
      soulNoteId: workspace.soulNoteId ? idFor(workspace.soulNoteId) : undefined,
      agentsNoteId: workspace.agentsNoteId ? idFor(workspace.agentsNoteId) : undefined,
      agentSkillNoteId: workspace.agentSkillNoteId ? idFor(workspace.agentSkillNoteId) : undefined
    }),
    connectors: workspace.connectors.map((connector) => connectorToRow(userId, connector, idFor(connector.id))),
    noteFolders: workspace.noteFolders.map((folder) => noteFolderToRow(userId, folder, idFor(folder.id))),
    notes: workspace.notes.map((note) => noteToRow(userId, note, idFor(note.id), timestamp)),
    sourceRefs,
    noteSourceRefs: workspace.notes.flatMap((note) =>
      note.sourceRefs.map((sourceRef) => ({
        user_id: userId,
        note_id: idFor(note.id),
        source_ref_id: idFor(sourceRef.id)
      }))
    ),
    sessions: workspace.sessions.map((session) => sessionToRow(userId, session, idFor(session.id), timestamp)),
    sessionItems: workspace.sessions.flatMap((session) =>
      session.items.map((item) => sessionItemToRow(userId, item, idFor(item.id), idFor(session.id), timestamp, idBySeedId))
    ),
    memoryCandidates: workspace.memoryCandidates.map((candidate) => ({
      id: idFor(candidate.id),
      user_id: userId,
      title: candidate.title,
      body_md: candidate.body,
      suggested_folder: candidate.suggestedFolder,
      source_ref_ids: candidate.sourceRefs.map((sourceRef) => idFor(sourceRef.id)),
      state: candidate.state
    })),
    memoryFacts: workspace.memoryFacts.map((fact) => ({
      id: idFor(fact.id),
      user_id: userId,
      note_id: idBySeedId.get(fact.noteId) ?? idFor(fact.noteId),
      text: fact.text,
      source_ref_ids: fact.sourceRefIds.map((sourceRefId) => idBySeedId.get(sourceRefId) ?? sourceRefId),
      approved_at: fact.approvedAt
    })),
    canonicalMemoryEntries: (workspace.canonicalMemoryEntries ?? []).map((entry) => ({
      id: idFor(entry.id),
      user_id: userId,
      section: entry.section,
      body_md: entry.bodyMd,
      normalized_key: entry.normalizedKey,
      status: entry.status,
      confidence: entry.confidence,
      sensitivity: entry.sensitivity,
      source_type: entry.sourceType,
      source_label: entry.sourceLabel,
      reason: entry.reason,
      created_by: entry.createdBy,
      first_observed_at: entry.firstObservedAt,
      last_observed_at: entry.lastObservedAt,
      last_reviewed_at: entry.lastReviewedAt ?? null,
      created_at: entry.createdAt,
      updated_at: entry.updatedAt
    })),
    contacts: workspace.contacts.map((contact) => contactToRow(userId, contact, idFor(contact.id))),
    opportunities: workspace.opportunities.map((opportunity) => opportunityToRow(userId, opportunity, idFor(opportunity.id), idBySeedId)),
    tasks: workspace.tasks.map((task) => taskToRow(userId, task, idFor(task.id), idBySeedId)),
    calendarItems: workspace.calendarItems.map((item) => calendarItemToRow(userId, item, idFor(item.id), idBySeedId)),
    plans: workspace.plans.map((plan) => planToRow(userId, plan, idFor(plan.id))),
    proposalBatches: [],
    objectSourceRefs: [],
    projectMilestones: workspace.plans.flatMap((plan) =>
      (plan.milestones ?? []).map((milestone) => projectMilestoneToRow(userId, milestone, idFor(milestone.id), idFor(plan.id), timestamp))
    ),
    chatMessages: workspace.chatMessages.map((message) => ({
      id: idFor(message.id),
      user_id: userId,
      role: message.role,
      body: message.body,
      created_at: timestamp
    }))
  };
}
export function workspaceSettingsFromWorkspace(userId: string, workspace: Workspace): WorkspaceSettingsRow {
  return {
    user_id: userId,
    onboarding_complete: workspace.onboardingComplete,
    bootstrap_step: workspace.bootstrapStep ?? (workspace.onboardingComplete ? "personalization" : "creator"),
    bootstrap_answers: workspace.bootstrapAnswers ? normalizeBootstrapAnswers(workspace.bootstrapAnswers) : null,
    identity_note_id: workspace.identityNoteId ?? null,
    soul_note_id: workspace.soulNoteId ?? null,
    agents_note_id: workspace.agentsNoteId ?? workspace.agentSkillNoteId ?? null,
    locale_preference: workspace.localePreference ?? null,
    email_drafting_preferences: normalizeEmailDraftingPreferences(workspace.emailDraftingPreferences),
    startup_destination: workspace.startupDestination ?? "inbox",
    startup_routine_id: workspace.startupRoutineId ?? null,
    memory_auto_mode: workspace.memoryAutoMode ?? "safe",
    onboarding_todos: workspace.onboardingTodos
  };
}
export async function getWorkspaceForUser(userId: string, db: SupabaseLike = createSupabaseAdmin(), options: { projection?: "startup" } = {}): Promise<Workspace> {
  await ensureWorkspaceForUser(userId, db);
  const startup = options.projection === "startup";
  if (!startup) await cleanupLegacyDemoWorkspaceRows(userId, db);
  const { agentsNoteId } = await ensureSingleAgentsNote(userId, db);
  const rows = await loadWorkspaceRows(userId, db, { startup, agentsNoteId });
  if (startup) rows.pendingMutations = rows.pendingMutations.filter(row => !isLegacyDemoMutation(row.payload));
  const workspace = buildWorkspaceFromRows(rows);
  const [contacts, activities] = await Promise.all([
    hydrateContactEmails(userId, workspace.contacts, db),
    checkedArray<{ summary: string; occurred_at: string }>(db.from("email_activity_context").select("summary,occurred_at").eq("user_id", userId).gt("expires_at", new Date().toISOString()).order("occurred_at", { ascending: false }).limit(12)),
  ]);
  return { ...workspace, contacts, recentEmailActivities: activities.map((activity) => ({ summary: activity.summary, occurredAt: activity.occurred_at })) };
}
/** Bulky Knowledge/history data is fetched only when a consuming surface opens. */
export async function getWorkspaceContentForUser(userId: string, db: SupabaseLike = createSupabaseAdmin()): Promise<WorkspaceContent> {
  await cleanupLegacyDemoWorkspaceRows(userId, db);
  const [settings, noteFolders, notes, sourceRefs, noteSourceRefs, sessions, sessionItems, memoryCandidates, memoryFacts] = await Promise.all([
    checkedMaybe<WorkspaceSettingsRow>(db.from("workspace_settings").select("chat_messages").eq("user_id", userId).maybeSingle()),
    checkedArray<NoteFolderRow>(db.from("note_folders").select("*").eq("user_id", userId).order("path")),
    checkedArray<NoteRow>(db.from("notes").select("*").eq("user_id", userId).order("updated_at", { ascending: false })),
    checkedArray<SourceRefRow>(db.from("source_refs").select("*").eq("user_id", userId).order("captured_at", { ascending: false })),
    checkedArray<NoteSourceRefRow>(db.from("note_source_refs").select("*").eq("user_id", userId)),
    checkedArray<AgentSessionRow>(db.from("agent_sessions").select("*").eq("user_id", userId).order("updated_at", { ascending: false })),
    checkedArray<AgentSessionItemRow>(db.from("agent_session_items").select("*").eq("user_id", userId).order("updated_at", { ascending: false })),
    checkedArray<MemoryCandidateRow>(db.from("memory_candidates").select("*").eq("user_id", userId).order("created_at", { ascending: false })),
    checkedArray<MemoryFactRow>(db.from("memory_facts").select("*").eq("user_id", userId).order("approved_at", { ascending: false })),
  ]);
  const workspace = buildWorkspaceFromRows({ settings, noteFolders, notes, sourceRefs, noteSourceRefs, sessions, sessionItems, memoryCandidates, memoryFacts, connectors: [], pendingMutations: [] });
  return { notes: workspace.notes, noteFolders: workspace.noteFolders, memoryCandidates: workspace.memoryCandidates, memoryFacts: workspace.memoryFacts, chatMessages: workspace.chatMessages, sessionItems: Object.fromEntries(workspace.sessions.map(session => [session.id, session.items])) };
}
/**
 * Read only the two fields needed to choose the first authenticated route.
 * Loading a full Workspace here delays every cold app launch behind unrelated
 * message, note, and cleanup reads.
 */
export async function getWorkspaceStartupDestinationForUser(
  userId: string,
  db: SupabaseLike = createSupabaseAdmin()
): Promise<Pick<Workspace, "startupDestination" | "startupRoutineId">> {
  const settings = await checkedMaybe<Pick<WorkspaceSettingsRow, "startup_destination" | "startup_routine_id">>(
    db
      .from("workspace_settings")
      .select("startup_destination,startup_routine_id")
      .eq("user_id", userId)
      .maybeSingle()
  );

  return {
    // A missing row is a first login before workspace bootstrap. Match the
    // database default for new accounts; existing saved choices are unchanged.
    startupDestination: settings?.startup_destination ?? "today",
    startupRoutineId: settings?.startup_routine_id ?? undefined
  };
}
export async function getUserDisplayName(userId: string, db: SupabaseLike = createSupabaseAdmin()) {
  const profile = await checkedMaybe<{ display_name?: string | null }>(
    db.from("profiles").select("display_name").eq("user_id", userId).maybeSingle()
  );
  return typeof profile?.display_name === "string" ? profile.display_name.trim() : "";
}
export async function updateUserDisplayName(userId: string, displayName: string, db: SupabaseLike = createSupabaseAdmin()) {
  const profile = await checkedSingle<{ display_name?: string | null }>(
    db.from("profiles").upsert({ user_id: userId, display_name: displayName }).select("display_name").single()
  );
  return typeof profile.display_name === "string" ? profile.display_name.trim() : "";
}
export async function updateWorkspaceSettings(
  userId: string,
  settings: Partial<
    Pick<
      Workspace,
      | "onboardingComplete"
      | "bootstrapAnswers"
      | "bootstrapStep"
      | "identityNoteId"
      | "soulNoteId"
      | "agentsNoteId"
      | "agentSkillNoteId"
      | "onboardingTodos"
      | "chatMessages"
      | "localePreference"
      | "memoryAutoMode"
      | "emailDraftingPreferences"
      | "startupDestination"
      | "startupRoutineId"
    >
  >,
  db: SupabaseLike = createSupabaseAdmin()
) {
  const row: Partial<WorkspaceSettingsRow> & { user_id: string; updated_at: string } = {
    user_id: userId,
    updated_at: new Date().toISOString()
  };

  if (settings.onboardingComplete !== undefined) row.onboarding_complete = settings.onboardingComplete;
  if (settings.bootstrapAnswers !== undefined) row.bootstrap_answers = normalizeBootstrapAnswers(settings.bootstrapAnswers);
  if (settings.bootstrapStep !== undefined) row.bootstrap_step = settings.bootstrapStep;
  if (settings.identityNoteId !== undefined) row.identity_note_id = settings.identityNoteId;
  if (settings.soulNoteId !== undefined) row.soul_note_id = settings.soulNoteId;
  if (settings.agentsNoteId !== undefined || settings.agentSkillNoteId !== undefined) {
    row.agents_note_id = settings.agentsNoteId ?? settings.agentSkillNoteId ?? null;
  }
  if (settings.memoryAutoMode !== undefined) row.memory_auto_mode = settings.memoryAutoMode;
  if (settings.onboardingTodos !== undefined) row.onboarding_todos = settings.onboardingTodos;
  if (settings.chatMessages !== undefined) row.chat_messages = settings.chatMessages;
  if (settings.localePreference !== undefined) row.locale_preference = settings.localePreference;
  if (settings.emailDraftingPreferences !== undefined) {
    row.email_drafting_preferences = normalizeEmailDraftingPreferences(settings.emailDraftingPreferences);
  }

  if (settings.startupDestination !== undefined) row.startup_destination = settings.startupDestination;
  if (settings.startupRoutineId !== undefined) row.startup_routine_id = settings.startupRoutineId;

  await checked(db.from("workspace_settings").upsert(row));
}
export async function resetWorkspaceForUser(userId: string, db: RpcCapable = createSupabaseAdmin()) {
  // One server transaction owns deletion and dependency ordering. Never fall
  // back to separate REST deletes: a failure must preserve the whole workspace.
  await checked(db.rpc("om_reset_workspace", { p_user_id: userId }));
  await ensureWorkspaceForUser(userId, db);
  return getWorkspaceForUser(userId, db);
}
/** Exported for tests. Creates a new account's workspace once; later calls do nothing. */
export async function ensureWorkspaceForUser(userId: string, db: SupabaseLike) {
  const existing = await db.from("workspace_settings").select("user_id").eq("user_id", userId).maybeSingle();
  if (existing.error) throw new Error(existing.error.message);
  if (existing.data) return;

  const rows = createInitialWorkspaceRows(userId);

  if (canUseRpc(db)) {
    const { error } = await db.rpc("om_bootstrap_workspace", {
      p_user_id: userId,
      p_payload: {
        settings: { ...rows.settings, startup_destination: "today" },
        connectors: rows.connectors,
        noteFolders: rows.noteFolders,
        sourceRefs: rows.sourceRefs,
        notes: rows.notes,
        noteSourceRefs: rows.noteSourceRefs,
        sessions: rows.sessions,
        sessionItems: rows.sessionItems,
        memoryCandidates: rows.memoryCandidates,
        memoryFacts: rows.memoryFacts,
        canonicalMemoryEntries: rows.canonicalMemoryEntries,
        proposalBatches: rows.proposalBatches,
        contacts: rows.contacts,
        opportunities: rows.opportunities,
        tasks: rows.tasks,
        calendarItems: rows.calendarItems,
        plans: rows.plans,
        objectSourceRefs: rows.objectSourceRefs,
        projectMilestones: rows.projectMilestones
      }
    });
    if (error) throw new Error(error.message);

    // These are intentionally best-effort and independently idempotent. A
    // failure leaves the complete workspace usable on Free for operator repair.
    const rpcDb = db as unknown as Pick<SupabaseClient, "rpc">;
    await grantNewAccountTrial(userId, rpcDb);
    await recordProductEvent(userId, "account_created", rpcDb);
    return;
  }

  // Lightweight custom adapters used by isolated fixtures have no RPC surface.
  // Production Supabase always takes the transactional branch above.
  await ensureDefaultChatThread(userId, db);

  await checked(db.from("profiles").upsert({ user_id: userId, display_name: "" }, { onConflict: "user_id", ignoreDuplicates: true }));
  await checked(db.from("workspace_settings").upsert({ ...rows.settings, startup_destination: "today" }));
  await insertMany(db, "connectors", rows.connectors);
  await insertMany(db, "note_folders", rows.noteFolders);
  await insertMany(db, "source_refs", rows.sourceRefs);
  await insertMany(db, "notes", rows.notes);
  await insertMany(db, "note_source_refs", rows.noteSourceRefs);
  await insertMany(db, "agent_sessions", rows.sessions);
  await insertMany(db, "agent_session_items", rows.sessionItems);
  await insertMany(db, "memory_candidates", rows.memoryCandidates);
  await insertMany(db, "memory_facts", rows.memoryFacts);
  await insertMany(db, "canonical_memory_entries", rows.canonicalMemoryEntries ?? []);
  await insertMany(db, "workspace_proposal_batches", rows.proposalBatches);
  await insertMany(db, "workspace_contacts", rows.contacts);
  await insertMany(db, "workspace_opportunities", rows.opportunities);
  await insertMany(db, "workspace_tasks", rows.tasks);
  await insertMany(db, "workspace_calendar_items", rows.calendarItems);
  await insertMany(db, "workspace_plans", rows.plans);
  await insertMany(db, "workspace_project_milestones", rows.projectMilestones);
  await insertMany(db, "workspace_object_source_refs", rows.objectSourceRefs);
}
async function cleanupLegacyDemoWorkspaceRows(userId: string, db: SupabaseLike) {
  const pending = await checkedArray<PendingWorkspaceMutationRow>(
    db.from("pending_workspace_mutations").select("*").eq("user_id", userId)
  );
  const pendingIds = pending.filter((row) => isLegacyDemoMutation(row.payload)).map((row) => row.id);

  if (pendingIds.length > 0) {
    await checked(db.from("pending_workspace_mutations").delete().eq("user_id", userId).in("id", pendingIds));
  }

  await checked(db.from("chat_messages").delete().eq("user_id", userId).in("body", legacyDemoChatBodies));
  await checked(db.from("agent_session_items").delete().eq("user_id", userId).in("title", legacyDemoSessionItemTitles));
  await checked(db.from("memory_candidates").delete().eq("user_id", userId).eq("title", "Usage Rights Rule").eq("suggested_folder", "Rules/Sponsorship Terms"));
  await checked(
    db
      .from("memory_facts")
      .delete()
      .eq("user_id", userId)
      .eq("text", "Minimum bundled TikTok + Instagram Reel sponsorship is $2,500.")
  );
  await checked(db.from("notes").delete().eq("user_id", userId).eq("title", "Fenty Beauty").eq("folder_path", "My sponsor partners/Fenty Beauty"));
  await checked(db.from("notes").delete().eq("user_id", userId).eq("title", "Minimum Sponsorship Rules").eq("folder_path", "My deal playbook/Rate rules"));
  await checked(db.from("notes").delete().eq("user_id", userId).eq("title", "Sponsor Inbox Briefing").eq("folder_path", "My deal playbook/Daily briefings"));
  await checked(db.from("source_refs").delete().eq("user_id", userId).in("label", legacyDemoSourceRefLabels));
  await checked(db.from("note_folders").delete().eq("user_id", userId).in("metadata->>seed_id", legacyDemoFolderSeedIds));
}
async function loadWorkspaceRows(userId: string, db: SupabaseLike, options: { startup?: boolean; agentsNoteId?: string } = {}): Promise<WorkspaceRows> {
  const [
    settings,
    connectors,
    emailConnectors,
    emailRoute,
    noteFolders,
    notes,
    sourceRefs,
    noteSourceRefs,
    sessions,
    sessionItems,
    memoryCandidates,
    memoryFacts,
    canonicalMemoryEntries,
    contacts,
    affiliations,
    opportunities,
    tasks,
    calendarItems,
    plans,
    proposalBatches,
    objectSourceRefs,
    projectMilestones,
    pendingMutations
  ] = await Promise.all([
    checkedMaybe<WorkspaceSettingsRow>(db.from("workspace_settings").select(options.startup ? "user_id,onboarding_complete,bootstrap_step,bootstrap_answers,identity_note_id,soul_note_id,agents_note_id,locale_preference,onboarding_todos,email_drafting_preferences,startup_destination,startup_routine_id,memory_auto_mode,updated_at" : "*").eq("user_id", userId).maybeSingle()),
    checkedArray<ConnectorRow>(db.from("connectors").select("*").eq("user_id", userId).order("updated_at", { ascending: false })),
    checkedArray<EmailConnectorStateRow>(
      db.from("email_connectors").select("provider, from_email, auth_method, status").eq("user_id", userId).order("provider", { ascending: true })
    ),
    checkedMaybe<EmailRouteStateRow>(
      db.from("email_routes").select("agent_email, route_key, forwarding_verified, verification_token").eq("user_id", userId).maybeSingle()
    ),
    options.startup ? [] : checkedArray<NoteFolderRow>(db.from("note_folders").select("*").eq("user_id", userId).order("path")),
    options.startup
      ? options.agentsNoteId ? checkedArray<NoteRow>(db.from("notes").select("*").eq("user_id", userId).eq("id", options.agentsNoteId)) : []
      : checkedArray<NoteRow>(db.from("notes").select("*").eq("user_id", userId).order("updated_at", { ascending: false })),
    options.startup ? [] : checkedArray<SourceRefRow>(db.from("source_refs").select("*").eq("user_id", userId).order("captured_at", { ascending: false })),
    options.startup ? [] : checkedArray<NoteSourceRefRow>(db.from("note_source_refs").select("*").eq("user_id", userId)),
    checkedArray<AgentSessionRow>(db.from("agent_sessions").select("*").eq("user_id", userId).order("updated_at", { ascending: false })),
    options.startup ? [] : checkedArray<AgentSessionItemRow>(db.from("agent_session_items").select("*").eq("user_id", userId).order("updated_at", { ascending: false })),
    options.startup ? [] : checkedArray<MemoryCandidateRow>(db.from("memory_candidates").select("*").eq("user_id", userId).order("created_at", { ascending: false })),
    options.startup ? [] : checkedArray<MemoryFactRow>(db.from("memory_facts").select("*").eq("user_id", userId).order("approved_at", { ascending: false })),
    checkedArray<CanonicalMemoryEntryRow>(db.from("canonical_memory_entries").select("*").eq("user_id", userId).order("updated_at", { ascending: false })),
    checkedArray<WorkspaceContactRow>(db.from("workspace_contacts").select("*").eq("user_id", userId).order("updated_at", { ascending: false })),
    checkedArray<WorkspaceRelationshipAffiliationRow>(db.from("workspace_relationship_affiliations").select("*").eq("user_id", userId).order("updated_at", { ascending: false })),
    checkedArray<WorkspaceOpportunityRow>(db.from("workspace_opportunities").select("*").eq("user_id", userId).order("updated_at", { ascending: false })),
    checkedArray<WorkspaceTaskRow>(db.from("workspace_tasks").select("*").eq("user_id", userId).order("updated_at", { ascending: false })),
    checkedArray<WorkspaceCalendarItemRow>(db.from("workspace_calendar_items").select("*").eq("user_id", userId).order("starts_at", { ascending: true })),
    checkedArray<WorkspacePlanRow>(db.from("workspace_plans").select("id,user_id,title,kind,status,goal_ids,summary,outcome,starts_at,target_at,progress_percent,risk_summary,blocker_summary,opportunity_id,next_action_task_id,project_version,project_overview,project_context,updated_at").eq("user_id", userId).order("updated_at", { ascending: false })),
    checkedArray<WorkspaceProposalBatchRow>(db.from("workspace_proposal_batches").select("*").eq("user_id", userId).order("created_at", { ascending: false })),
    checkedArray<WorkspaceObjectSourceRefRow>(db.from("workspace_object_source_refs").select("*").eq("user_id", userId).order("created_at", { ascending: false })),
    checkedArray<WorkspaceProjectMilestoneRow>(
      db.from("workspace_project_milestones").select("*").eq("user_id", userId).order("sort_order", { ascending: true })
    ),
    checkedArray<PendingWorkspaceMutationRow>(db.from("pending_workspace_mutations").select("*").eq("user_id", userId).order("created_at"))
  ]);

  return {
    settings,
    connectors,
    emailConnectors,
    emailRoute,
    noteFolders,
    notes,
    sourceRefs,
    noteSourceRefs,
    sessions,
    sessionItems,
    memoryCandidates,
    memoryFacts,
    canonicalMemoryEntries,
    contacts,
    affiliations,
    opportunities,
    tasks,
    calendarItems,
    plans,
    proposalBatches,
    objectSourceRefs,
    projectMilestones,
    pendingMutations
  };
}
async function ensureDefaultChatThread(userId: string, db: SupabaseLike) {
  const existing = await checkedMaybe<{ id: string }>(
    db.from("chat_threads").select("id").eq("user_id", userId).order("created_at").limit(1).maybeSingle()
  );

  if (existing?.id) {
    return existing.id;
  }

  const thread = await checkedSingle<{ id: string }>(
    db
      .from("chat_threads")
      .insert({
        user_id: userId,
        title: "Default"
      })
      .select("id")
      .single()
  );
  return thread.id;
}
function connectorFromRow(row: ConnectorRow): Connector {
  return {
    id: row.id ?? "",
    kind: row.kind,
    label: row.label,
    description: stringFromMetadata(row.metadata, "description") ?? "",
    status: row.status,
    enabledPermissions: row.enabled_permissions,
    availablePermissions: row.available_permissions
  };
}
function emailRouteFromRow(row: EmailRouteStateRow): EmailRouteSummary {
  return {
    agentEmail: row.agent_email,
    routeKey: row.route_key,
    forwardingVerified: row.forwarding_verified,
    verificationToken: row.verification_token
  };
}
function noteFolderFromRow(row: NoteFolderRow): NoteFolder {
  return {
    id: row.id ?? "",
    path: row.path,
    createdBy: row.created_by,
    role: stringFromMetadata(row.metadata, "role"),
    routingGuidance: stringFromMetadata(row.metadata, "routing_guidance"),
    approvedAt: stringFromMetadata(row.metadata, "approved_at")
  };
}
function sourceRefFromRow(row: SourceRefRow): SourceRef {
  return {
    id: row.id ?? "",
    sourceType: row.source_type,
    label: row.label,
    excerpt: row.excerpt,
    capturedAt: row.captured_at
  };
}
function canonicalMemoryEntryFromRow(row: CanonicalMemoryEntryRow): CanonicalMemoryEntry {
  return {
    revision: row.revision,
    reconciliation: row.reconciliation ?? undefined,
    id: row.id ?? "",
    section: row.section,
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
    updatedAt: row.updated_at
  };
}
function sessionItemFromRow(row: AgentSessionItemRow): AgentSessionItem {
  return {
    id: row.id ?? "",
    title: row.title,
    detail: row.detail,
    status: row.status,
    sourceRefIds: row.source_ref_ids
  };
}
function pendingMutationFromRow(row: PendingWorkspaceMutationRow): ProposedWorkspaceMutation {
  return {
    ...row.payload,
    proposalBatchId: row.proposal_batch_id ?? row.payload.proposalBatchId,
    sequenceNo: row.sequence_no ?? row.payload.sequenceNo,
    dedupeKey: row.dedupe_key ?? row.payload.dedupeKey,
    reason: row.reason ?? row.payload.reason,
    evidence: evidenceFromJson(row.evidence_json) ?? row.payload.evidence,
    confidence: row.confidence ?? row.payload.confidence,
    dependsOnMutationIds: row.depends_on_mutation_ids ?? row.payload.dependsOnMutationIds,
    selected: row.selected ?? row.payload.selected
  };
}
function objectSourceRefFromRow(row: WorkspaceObjectSourceRefRow): WorkspaceObjectSourceRef {
  return {
    id: row.id,
    objectType: row.object_type,
    objectId: row.object_id,
    sourceRefId: row.source_ref_id ?? undefined,
    emailMessageId: row.email_message_id ?? undefined,
    ...(row.confirmation_only ? {confirmationOnly:true} : {}),
    proposalBatchId: row.proposal_batch_id ?? undefined,
    relation: row.relation,
    createdAt: row.created_at
  };
}
function projectMilestoneFromRow(row: WorkspaceProjectMilestoneRow): WorkspaceProjectMilestone {
  return {
    id: row.id ?? "",
    projectId: row.project_id,
    archivedAt: row.archived_at ?? undefined,
    deletedAt: row.deleted_at ?? undefined,
    details: row.details ?? undefined,
    title: row.title,
    status: row.status,
    dueAt: row.due_at ?? undefined,
    completedAt: row.completed_at ?? undefined,
    sortOrder: row.sort_order,
    updatedAt: row.updated_at
  };
}
function contactFromRow(
  row: WorkspaceContactRow,
  sourceRefs: WorkspaceObjectSourceRef[] = [],
  affiliations: WorkspaceRelationshipAffiliation[] = []
): WorkspaceContact {
  return {
    id: row.id ?? "",
    label: row.label,
    localizedLabels: row.localized_labels ?? {},
    kind: row.kind,
    email: row.email ?? undefined,
    organization: row.organization ?? undefined,
    relationshipToUser: row.relationship_to_user ?? undefined,
    phone: row.phone ?? undefined,
    location: row.location ?? undefined,
    organizationContactId: row.organization_contact_id ?? undefined,
    parentOrganizationId: row.parent_organization_id ?? undefined,
    status: row.status,
    notes: row.notes,
    entityType: row.entity_type ?? "person",
    primaryEmailNormalized: row.primary_email_normalized ?? normalizedEmail(row.email),
    affiliations,
    importance: row.importance ?? "normal",
    relationshipSummary: row.relationship_summary ?? "",
    lastInteractionAt: row.last_interaction_at ?? undefined,
    nextFollowUpAt: row.next_follow_up_at ?? undefined,
    color: row.color ?? undefined,
    avatarMode: row.avatar_mode ?? "auto",
    avatarUpdatedAt: row.avatar_updated_at ?? undefined,
    hasManualAvatar: Boolean(row.avatar_manual_path),
    hasAutomaticAvatar: Boolean(row.avatar_automatic_path),
    avatarAutomaticCheckedAt: row.avatar_automatic_checked_at ?? undefined,
    sourceRefs,
    updatedAt: row.updated_at
  };
}
function affiliationFromRow(row: WorkspaceRelationshipAffiliationRow): WorkspaceRelationshipAffiliation {
  return {
    id: row.id ?? "",
    personId: row.person_id,
    organizationId: row.organization_id,
    title: row.title ?? undefined,
    department: row.department ?? undefined,
    startsAt: row.starts_at ?? undefined,
    endsAt: row.ends_at ?? undefined,
    status: row.status,
    isPrimary: row.is_primary ?? false,
    createdAt: row.created_at ?? undefined,
    updatedAt: row.updated_at
  };
}
function opportunityFromRow(row: WorkspaceOpportunityRow, sourceRefs: WorkspaceObjectSourceRef[] = []): WorkspaceOpportunity {
  return {
    id: row.id ?? "",
    title: row.title,
    kind: row.kind,
    contactId: row.contact_id ?? undefined,
    status: row.status,
    stage: row.stage ?? stageFromLegacyOpportunityStatus(row.status),
    valueLabel: row.value_label ?? undefined,
    valueAmount: row.value_amount ?? undefined,
    valueCurrency: row.value_currency ?? undefined,
    deadlineAt: row.deadline_at ?? undefined,
    nextAction: row.next_action ?? "",
    nextActionDueAt: row.next_action_due_at ?? undefined,
    decisionAt: row.decision_at ?? undefined,
    convertedProjectId: row.converted_project_id ?? undefined,
    riskSummary: row.risk_summary ?? "",
    lastActivityAt: row.last_activity_at ?? undefined,
    isPaused: row.is_paused ?? row.status === "paused",
    sourceRefs,
    notes: row.notes,
    updatedAt: row.updated_at
  };
}
function taskFromRow(row: WorkspaceTaskRow, sourceRefs: WorkspaceObjectSourceRef[] = []): WorkspaceTask {
  return {
    id: row.id ?? "",
    title: row.title,
    status: row.status,
    priority: row.priority ?? "medium",
    owner: row.owner ?? "user",
    sourceType: row.source_type ?? undefined,
    sourceId: row.source_id ?? undefined,
    projectId: row.project_id ?? undefined,
    opportunityId: row.opportunity_id ?? undefined,
    contactId: row.contact_id ?? undefined,
    sourceEmailMessageId: row.source_email_message_id ?? undefined,
    sourceProposalBatchId: row.source_proposal_batch_id ?? undefined,
    dueAt: row.due_at ?? undefined,
    deadlineAt: row.deadline_at ?? undefined,
    deadlineDate: row.deadline_date ?? undefined,
    scheduledStartAt: row.scheduled_start_at ?? undefined,
    scheduledEndAt: row.scheduled_end_at ?? undefined,
    categoryKey: row.category_key ?? undefined,
    calendarItemId: row.calendar_item_id ?? undefined,
    googleTaskId: row.google_task_id ?? undefined,
    blockedReason: row.blocked_reason ?? "",
    completedAt: row.completed_at ?? undefined,
    dismissedAt: row.dismissed_at ?? undefined,
    sourceRefs,
    updatedAt: row.updated_at
  };
}
/** Fetch only the user's requested committed calendar rows. */
export async function getCalendarItemsForUser(userId:string,ids:string[],db: Pick<ReturnType<typeof createSupabaseAdmin>, "from"> = createSupabaseAdmin()):Promise<WorkspaceCalendarItem[]> {
 if(!ids.length)return [];
 const rows=await checkedArray<WorkspaceCalendarItemRow>(db.from("workspace_calendar_items").select("*").eq("user_id",userId).in("id",ids));
 return rows.map(row=>calendarItemFromRow(row));
}
function calendarItemFromRow(row: WorkspaceCalendarItemRow, sourceRefs: WorkspaceObjectSourceRef[] = []): WorkspaceCalendarItem {
  return {
    id: row.id ?? "",
    title: row.title,
    kind: row.kind,
    startsAt: row.starts_at,
    endsAt: row.ends_at ?? undefined,
    allDay: row.all_day ?? false,
    location: row.location ?? undefined,
    externalEventId: row.external_event_id ?? undefined,
    notes: row.notes ?? "",
    colorId: row.color_id ?? undefined,
    reminderMinutes: row.reminder_minutes ?? undefined,
    sourceType: row.source_type ?? undefined,
    sourceId: row.source_id ?? undefined,
    sourceRefs,
    updatedAt: row.updated_at
  };
}
function planFromRow(
  row: WorkspacePlanRow,
  milestones: WorkspaceProjectMilestone[] = [],
  sourceRefs: WorkspaceObjectSourceRef[] = []
): WorkspacePlan {
  return {
    id: row.id ?? "",
    title: row.title,
    kind: row.kind,
    status: row.status,
    goalIds: row.goal_ids,
    summary: row.summary,
    outcome: (row.outcome ?? row.summary) || row.title,
    startsAt: row.starts_at ?? undefined,
    targetAt: row.target_at ?? undefined,
    progressPercent: row.progress_percent ?? undefined,
    riskSummary: row.risk_summary ?? "",
    blockerSummary: row.blocker_summary ?? "",
    opportunityId: row.opportunity_id ?? undefined,
    nextActionTaskId: row.next_action_task_id ?? undefined,
    projectVersion: row.project_version ?? 1,
    overview: row.project_overview,
    context: row.project_context,
    milestones,
    sourceRefs,
    updatedAt: row.updated_at
  };
}
function connectorToRow(userId: string, connector: Connector, id: string): ConnectorRow {
  return {
    id,
    user_id: userId,
    kind: connector.kind,
    label: connector.label,
    status: connector.status,
    enabled_permissions: connector.enabledPermissions,
    available_permissions: connector.availablePermissions,
    metadata: {
      description: connector.description,
      seed_id: connector.id
    }
  };
}
function noteFolderToRow(userId: string, folder: NoteFolder, id: string): NoteFolderRow {
  return {
    id,
    user_id: userId,
    path: folder.path,
    created_by: folder.createdBy,
    metadata: {
      seed_id: folder.id,
      role: folder.role,
      routing_guidance: folder.routingGuidance,
      approved_at: folder.approvedAt
    }
  };
}
function noteToRow(userId: string, note: Note, id: string, timestamp: string): NoteRow {
  return {
    id,
    user_id: userId,
    folder_path: note.folderPath,
    title: note.title,
    note_type: note.noteType,
    body_md: note.bodyMd,
    frontmatter_json: note.frontmatter,
    trust_state: note.trustState,
    tags: note.tags,
    created_by: note.createdBy ?? (note.frontmatter.owner === "user" ? "user" : "agent"),
    ...(note.createdAt ? { created_at: note.createdAt } : {}),
    ...(note.assistedLines?.length ? { assisted_lines: note.assistedLines } : {}),
    updated_at: note.updatedAt || timestamp
  };
}
function sourceRefToRow(userId: string, sourceRef: SourceRef, id: string): SourceRefRow {
  return {
    id,
    user_id: userId,
    source_type: sourceRef.sourceType,
    label: sourceRef.label,
    excerpt: sourceRef.excerpt,
    captured_at: sourceRef.capturedAt
  };
}
function sessionToRow(userId: string, session: AgentSession, id: string, timestamp: string): AgentSessionRow {
  return {
    id,
    user_id: userId,
    kind: session.kind,
    title: session.title,
    description: session.description,
    status: session.status,
    updated_at: session.updatedAt || timestamp,
    last_rotated_at: session.lastRotatedAt ?? null,
    message_count: session.messageCount ?? null,
    doctor_warnings: session.doctorWarnings ?? []
  };
}
function sessionItemToRow(
  userId: string,
  item: AgentSessionItem,
  id: string,
  sessionId: string,
  timestamp: string,
  idBySeedId: Map<string, string>
): AgentSessionItemRow {
  return {
    id,
    user_id: userId,
    session_id: sessionId,
    title: item.title,
    detail: item.detail,
    status: item.status,
    source_ref_ids: item.sourceRefIds.map((sourceRefId) => idBySeedId.get(sourceRefId) ?? sourceRefId),
    updated_at: timestamp
  };
}
function contactToRow(userId: string, contact: WorkspaceContact, id: string): WorkspaceContactRow {
  return {
    id,
    user_id: userId,
    label: contact.label,
    localized_labels: contact.localizedLabels ?? {},
    kind: contact.kind,
    email: contact.email ?? null,
    organization: contact.organization ?? null,
    relationship_to_user: contact.relationshipToUser ?? null,
    phone: contact.phone ?? null,
    location: contact.location ?? null,
    organization_contact_id: contact.organizationContactId ?? null,
    status: contact.status,
    notes: contact.notes,
    entity_type: contact.entityType ?? "person",
    primary_email_normalized: contact.primaryEmailNormalized ?? normalizedEmail(contact.email) ?? null,
    importance: contact.importance ?? "normal",
    relationship_summary: contact.relationshipSummary ?? "",
    last_interaction_at: contact.lastInteractionAt ?? null,
    next_follow_up_at: contact.nextFollowUpAt ?? null,
    color: contact.color ?? null,
    updated_at: contact.updatedAt
  };
}
function opportunityToRow(
  userId: string,
  opportunity: WorkspaceOpportunity,
  id: string,
  idBySeedId: Map<string, string>
): WorkspaceOpportunityRow {
  return {
    id,
    user_id: userId,
    title: opportunity.title,
    kind: opportunity.kind,
    contact_id: opportunity.contactId ? idBySeedId.get(opportunity.contactId) ?? opportunity.contactId : null,
    status: opportunity.status,
    stage: opportunity.stage ?? stageFromLegacyOpportunityStatus(opportunity.status),
    value_label: opportunity.valueLabel ?? null,
    value_amount: opportunity.valueAmount ?? null,
    value_currency: opportunity.valueCurrency ?? null,
    deadline_at: opportunity.deadlineAt ?? null,
    next_action: opportunity.nextAction ?? "",
    next_action_due_at: opportunity.nextActionDueAt ?? null,
    decision_at: opportunity.decisionAt ?? null,
    converted_project_id: opportunity.convertedProjectId ? idBySeedId.get(opportunity.convertedProjectId) ?? opportunity.convertedProjectId : null,
    risk_summary: opportunity.riskSummary ?? "",
    last_activity_at: opportunity.lastActivityAt ?? null,
    is_paused: opportunity.isPaused ?? opportunity.status === "paused",
    notes: opportunity.notes,
    updated_at: opportunity.updatedAt
  };
}
function taskToRow(userId: string, task: WorkspaceTask, id: string, idBySeedId: Map<string, string>): WorkspaceTaskRow {
  return {
    id,
    user_id: userId,
    title: task.title,
    status: task.status,
    priority: task.priority ?? "medium",
    owner: task.owner ?? "user",
    source_type: task.sourceType ?? null,
    source_id: task.sourceId ? idBySeedId.get(task.sourceId) ?? task.sourceId : null,
    project_id: task.projectId ? idBySeedId.get(task.projectId) ?? task.projectId : null,
    opportunity_id: task.opportunityId ? idBySeedId.get(task.opportunityId) ?? task.opportunityId : null,
    contact_id: task.contactId ? idBySeedId.get(task.contactId) ?? task.contactId : null,
    source_email_message_id: task.sourceEmailMessageId ?? null,
    source_proposal_batch_id: task.sourceProposalBatchId ?? null,
    due_at: task.dueAt ?? null,
    blocked_reason: task.blockedReason ?? "",
    completed_at: task.completedAt ?? null,
    dismissed_at: task.dismissedAt ?? null,
    updated_at: task.updatedAt
  };
}
function calendarItemToRow(
  userId: string,
  item: WorkspaceCalendarItem,
  id: string,
  idBySeedId: Map<string, string>
): WorkspaceCalendarItemRow {
  return {
    id,
    user_id: userId,
    title: item.title,
    kind: item.kind,
    starts_at: item.startsAt,
    ends_at: item.endsAt ?? null,
    all_day: item.allDay ?? false,
    location: item.location ?? null,
    external_event_id: item.externalEventId ?? null,
    notes: item.notes ?? "",
    color_id: item.colorId ?? null,
    reminder_minutes: item.reminderMinutes ?? null,
    source_type: item.sourceType ?? null,
    source_id: item.sourceId ? idBySeedId.get(item.sourceId) ?? item.sourceId : null,
    updated_at: item.updatedAt
  };
}
function planToRow(userId: string, plan: WorkspacePlan, id: string): WorkspacePlanRow {
  return {
    id,
    user_id: userId,
    title: plan.title,
    kind: plan.kind,
    status: plan.status,
    goal_ids: plan.goalIds,
    summary: plan.summary,
    outcome: (plan.outcome ?? plan.summary) || plan.title,
    starts_at: plan.startsAt ?? null,
    target_at: plan.targetAt ?? null,
    progress_percent: plan.progressPercent ?? null,
    risk_summary: plan.riskSummary ?? "",
    blocker_summary: plan.blockerSummary ?? "",
    opportunity_id: plan.opportunityId ?? null,
    next_action_task_id: plan.nextActionTaskId ?? null,
    project_version: plan.projectVersion ?? 1,
    updated_at: plan.updatedAt
  };
}
function projectMilestoneToRow(
  userId: string,
  milestone: WorkspaceProjectMilestone,
  id: string,
  projectId: string,
  timestamp: string
): WorkspaceProjectMilestoneRow {
  return {
    id,
    user_id: userId,
    project_id: projectId,
    title: milestone.title,
    status: milestone.status,
    due_at: milestone.dueAt ?? null,
    completed_at: milestone.completedAt ?? null,
    archived_at: milestone.archivedAt ?? null,
    deleted_at: milestone.deletedAt ?? null,
    details: milestone.details ?? null,
    sort_order: milestone.sortOrder,
    updated_at: milestone.updatedAt || timestamp
  };
}
function normalizeBootstrapStep(step?: string): BootstrapStep {
  if (step === "workflow" || step === "folders") {
    return "personalization";
  }

  if (step === "goals") {
    return "goals";
  }

  return step === "personalization" ? step : "creator";
}
function normalizeMemoryAutoMode(value?: string | null): MemoryAutoMode {
  if (value === "off" || value === "safe" || value === "suggest_only") {
    return value;
  }
  return "suggest_only";
}
function uniqueById<T extends { id?: string }>(rows: T[]) {
  const seen = new Set<string>();
  return rows.filter((row) => {
    if (!row.id || seen.has(row.id)) {
      return false;
    }
    seen.add(row.id);
    return true;
  });
}
function stringFromMetadata(metadata: JsonRecord | null | undefined, key: string) {
  const value = metadata?.[key];
  return typeof value === "string" ? value : undefined;
}
function normalizedEmail(value?: string | null) {
  const trimmed = value?.trim().toLowerCase();
  return trimmed || undefined;
}
function stageFromLegacyOpportunityStatus(status: WorkspaceOpportunity["status"]): NonNullable<WorkspaceOpportunity["stage"]> {
  if (status === "won" || status === "lost" || status === "archived") {
    return status;
  }
  if (status === "paused") {
    return "qualifying";
  }
  return "new";
}
function evidenceFromJson(value: unknown) {
  if (!Array.isArray(value)) {
    return undefined;
  }
  return value.filter((item): item is string => typeof item === "string");
}
async function insertMany(db: SupabaseLike, table: string, rows: unknown[]) {
  if (rows.length === 0) {
    return;
  }
  await checked(db.from(table).insert(rows));
}
function canUseRpc(db: SupabaseLike): db is RpcCapable {
  return typeof (db as { rpc?: unknown }).rpc === "function";
}
type SupabaseQueryResult<T> = {
  data: T | null;
  error: { message?: string } | null;
};
async function checked<T>(query: PromiseLike<SupabaseQueryResult<T>>) {
  const { data, error } = await withTransientSupabaseRetry(() => query);
  if (error) throw new Error(error.message);
  return data;
}
async function checkedArray<T>(query: PromiseLike<{ data: T[] | null; error: { message: string } | null }>) {
  return (await checked(query)) ?? [];
}
async function checkedMaybe<T>(query: PromiseLike<{ data: T | null; error: { message: string } | null }>) {
  return await checked(query);
}
async function checkedSingle<T>(query: PromiseLike<{ data: T | null; error: { message: string } | null }>) {
  const data = await checked(query);
  if (!data) throw new Error("Expected database row was not found.");
  return data;
}
async function withTransientSupabaseRetry<T extends { error?: { message?: string } | null }>(
  run: () => PromiseLike<T>,
  attempts = 3
): Promise<T> {
  let lastResult: T | undefined;
  let lastThrown: unknown;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const result = await run();
      lastResult = result;
      if (!isTransientSupabaseError(result.error?.message)) {
        return result;
      }
      lastThrown = new Error(result.error?.message ?? "Supabase request failed.");
    } catch (error) {
      lastThrown = error;
      if (!isTransientSupabaseError(error instanceof Error ? error.message : String(error))) {
        throw error;
      }
    }

    if (attempt < attempts) {
      await new Promise((resolveDelay) => setTimeout(resolveDelay, attempt * 500));
    }
  }

  if (lastResult) return lastResult;
  throw lastThrown instanceof Error ? lastThrown : new Error("Supabase request failed.");
}
function isTransientSupabaseError(message: string | undefined) {
  return Boolean(message && /fetch failed|connect timeout|und_err_connect_timeout|network/i.test(message));
}
