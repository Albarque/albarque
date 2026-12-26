import type { Note, ProposedWorkspaceMutation, TrustState, Workspace, WorkspaceCalendarItem, WorkspaceCalendarItemDraft, WorkspaceContact, WorkspaceContactDraft, WorkspaceOpportunity, WorkspaceOpportunityDraft, WorkspacePlan, WorkspacePlanDraft, WorkspaceTask, WorkspaceTaskDraft, WorkspaceTaskUpdatePatch, WorkspaceAppliedMutationRef } from "./types";
export type WorkspaceMutationDraft = ProposedWorkspaceMutation extends infer Mutation
  ? Mutation extends { id: string }
    ? Omit<Mutation, "id">
    : never
  : never;
export type WorkspaceMutationCommand =
  | { action: "approve"; mutationId: string }
  | { action: "reject"; mutationId: string }
  | { action: "delete_calendar_item"; calendarItemId: string }
  | { action: "create_folder"; path: string }
  | { action: "delete_note_folder"; path: string }
  | { action: "open_daily_note"; date: string }
  | { action: "update_note_trust"; noteId: string; trustState: TrustState }
  | { action: "apply"; mutation: WorkspaceMutationDraft };
export type LegacyDirectWorkspaceMutationAction =
  | { action: "create_contact"; contact: Pick<WorkspaceContact, "label" | "kind" | "email" | "organization" | "status" | "notes"> }
  | { action: "update_contact"; contactId: string; patch: Partial<Pick<WorkspaceContact, "label" | "kind" | "email" | "organization" | "status" | "notes">> & { color?: string | null } }
  | { action: "create_opportunity"; opportunity: Pick<WorkspaceOpportunity, "title" | "kind" | "contactId" | "status" | "valueLabel" | "deadlineAt" | "notes"> }
  | { action: "update_opportunity"; opportunityId: string; patch: Partial<Pick<WorkspaceOpportunity, "title" | "kind" | "contactId" | "status" | "valueLabel" | "deadlineAt" | "notes">> }
  | { action: "create_task"; task: WorkspaceTaskDraft }
  | { action: "update_task"; taskId: string; patch: WorkspaceTaskUpdatePatch }
  | { action: "create_calendar_item"; calendarItem: Pick<WorkspaceCalendarItem, "title" | "kind" | "startsAt" | "endsAt" | "allDay" | "location" | "notes" | "colorId" | "reminderMinutes" | "sourceType" | "sourceId"> }
  | { action: "update_calendar_item"; calendarItemId: string; patch: Partial<Pick<WorkspaceCalendarItem, "title" | "kind" | "startsAt" | "endsAt" | "allDay" | "location" | "notes" | "colorId" | "reminderMinutes" | "sourceType" | "sourceId">> }
  | { action: "create_plan"; plan: Pick<WorkspacePlan, "title" | "kind" | "status" | "goalIds" | "summary"> }
  | { action: "update_plan"; planId: string; patch: Partial<Pick<WorkspacePlan, "title" | "kind" | "status" | "goalIds" | "summary">> };
export type WorkspaceMutationAction = WorkspaceMutationCommand | LegacyDirectWorkspaceMutationAction;
export type DirectWorkspaceMutationAction = LegacyDirectWorkspaceMutationAction;
export type WorkspaceMutationResult = {
  appliedRefs: WorkspaceAppliedMutationRef[];
  note?: Note;
  created?: boolean;
};
export function mutationFromDirectAction(action: DirectWorkspaceMutationAction, id: string): ProposedWorkspaceMutation {
  return withWorkspaceMutationId(legacyActionToMutationDraft(action), id);
}
export function legacyActionToMutationDraft(action: DirectWorkspaceMutationAction): WorkspaceMutationDraft {
  if (action.action === "create_contact") {
    return { kind: "create_contact", contact: action.contact };
  }
  if (action.action === "update_contact") {
    return { kind: "update_contact", contactId: action.contactId, patch: action.patch };
  }
  if (action.action === "create_opportunity") {
    return { kind: "create_opportunity", opportunity: action.opportunity };
  }
  if (action.action === "update_opportunity") {
    return { kind: "update_opportunity", opportunityId: action.opportunityId, patch: action.patch };
  }
  if (action.action === "create_task") {
    return { kind: "create_task", task: action.task };
  }
  if (action.action === "update_task") {
    return { kind: "update_task", taskId: action.taskId, patch: action.patch };
  }
  if (action.action === "create_calendar_item") {
    return { kind: "create_calendar_item", calendarItem: action.calendarItem };
  }
  if (action.action === "update_calendar_item") {
    return { kind: "update_calendar_item", calendarItemId: action.calendarItemId, patch: action.patch };
  }
  if (action.action === "create_plan") {
    return { kind: "create_plan", plan: action.plan };
  }
  return { kind: "update_plan", planId: action.planId, patch: action.patch };
}
export function withWorkspaceMutationId(mutation: WorkspaceMutationDraft, id: string): ProposedWorkspaceMutation {
  return { id, ...mutation } as ProposedWorkspaceMutation;
}
export function approveMutationCommand(mutationId: string): WorkspaceMutationCommand {
  return { action: "approve", mutationId };
}
export function rejectMutationCommand(mutationId: string): WorkspaceMutationCommand {
  return { action: "reject", mutationId };
}
export function createFolderCommand(path: string): WorkspaceMutationCommand {
  return { action: "create_folder", path };
}
export function updateNoteTrustCommand(
  noteId: string,
  trustState: Extract<TrustState, "approved" | "rejected" | "archived">
): WorkspaceMutationCommand {
  return { action: "update_note_trust", noteId, trustState };
}
export function saveContactCommand(contact: WorkspaceContactDraft, contactId?: string): WorkspaceMutationCommand {
  return {
    action: "apply",
    mutation: contactId
      ? { kind: "update_contact", contactId, patch: contact }
      : { kind: "create_contact", contact }
  };
}
export function saveOpportunityCommand(opportunity: WorkspaceOpportunityDraft, opportunityId?: string): WorkspaceMutationCommand {
  return {
    action: "apply",
    mutation: opportunityId
      ? { kind: "update_opportunity", opportunityId, patch: opportunity }
      : { kind: "create_opportunity", opportunity }
  };
}
export function saveTaskCommand(task: WorkspaceTaskDraft, taskId?: string): WorkspaceMutationCommand {
  return {
    action: "apply",
    mutation: taskId
      ? { kind: "update_task", taskId, patch: task }
      : { kind: "create_task", task }
  };
}
export function patchTaskCommand(taskId: string, patch: WorkspaceTaskUpdatePatch): WorkspaceMutationCommand {
  return { action: "apply", mutation: { kind: "update_task", taskId, patch } };
}
export function saveCalendarItemCommand(calendarItem: WorkspaceCalendarItemDraft, calendarItemId?: string): WorkspaceMutationCommand {
  return {
    action: "apply",
    mutation: calendarItemId
      ? { kind: "update_calendar_item", calendarItemId, patch: calendarItem }
      : { kind: "create_calendar_item", calendarItem }
  };
}
export function savePlanCommand(plan: WorkspacePlanDraft, planId?: string): WorkspaceMutationCommand {
  return {
    action: "apply",
    mutation: planId
      ? { kind: "update_plan", planId, patch: plan }
      : { kind: "create_plan", plan }
  };
}
export function applyWorkspaceMutationResult(
  workspace: Workspace,
  action: WorkspaceMutationAction,
  result: WorkspaceMutationResult
): Workspace {
  if (action.action === "delete_calendar_item") return { ...workspace, calendarItems: workspace.calendarItems.filter(item => item.id !== action.calendarItemId) };
  if (action.action === "reject") {
    return removePendingMutationAndEmptyBatch(workspace, action.mutationId);
  }

  if (action.action === "open_daily_note") {
    const note = result.note;
    return note ? { ...workspace, notes: [note, ...workspace.notes.filter(item => item.id !== note.id)] } : workspace;
  }

  if (action.action === "delete_note_folder") {
    return { ...workspace, noteFolders: workspace.noteFolders.filter(folder => folder.path !== action.path) };
  }

  if (action.action === "create_folder") {
    if (workspace.noteFolders.some((folder) => folder.path === action.path)) return workspace;
    return {
      ...workspace,
      noteFolders: [
        ...workspace.noteFolders,
        { id: `folder-${encodeURIComponent(action.path)}`, path: action.path, createdBy: "user" }
      ]
    };
  }

  if (action.action === "update_note_trust") {
    const now = new Date().toISOString();
    return {
      ...workspace,
      notes: workspace.notes.map((note) => note.id === action.noteId
        ? { ...note, trustState: action.trustState, updatedAt: now }
        : note)
    };
  }

  const appliedRef = result.appliedRefs[0];
  const mutation = action.action === "approve"
    ? workspace.pendingMutations.find((candidate) => candidate.id === action.mutationId)
    : action.action === "apply"
      ? withWorkspaceMutationId(action.mutation, appliedRef?.mutationId ?? `direct-${Date.now()}`)
      : mutationFromDirectAction(action, appliedRef?.mutationId ?? `direct-${Date.now()}`);

  if (!mutation) {
    return action.action === "approve"
      ? removePendingMutationAndEmptyBatch(workspace, action.mutationId)
      : workspace;
  }

  const applied = applyMutation(workspace, mutation);
  let withServerId = appliedRef ? replaceProvisionalAppliedId(applied, mutation, appliedRef.objectId) : applied;
  if (action.action === "apply" && mutation.kind === "create_note") {
    const noteId = appliedRef?.objectId ?? `note-${mutation.id}`;
    withServerId = { ...withServerId, notes: withServerId.notes.map(note => note.id === noteId
      ? { ...note, createdBy: "user", createdAt: note.updatedAt, frontmatter: { owner: "user", trustState: "working" }, trustState: "working", tags: [] }
      : note) };
  }
  return removeEmptyProposalBatch(withServerId, mutation.proposalBatchId);
}
export function applyMutation(workspace: Workspace, mutation: ProposedWorkspaceMutation): Workspace {
  const now = new Date().toISOString();

  if (mutation.kind === "create_folder") {
    if (workspace.noteFolders.some((folder) => folder.path === mutation.path)) {
      return removePendingMutation(workspace, mutation.id);
    }

    return removePendingMutation(
      {
        ...workspace,
        noteFolders: [
          ...workspace.noteFolders,
          {
            id: `folder-${mutation.id}`,
            path: mutation.path,
            role: mutation.role,
            routingGuidance: mutation.routingGuidance,
            createdBy: "agent",
            approvedAt: now
          }
        ]
      },
      mutation.id
    );
  }

  if (mutation.kind === "create_note") {
    const note = createNoteFromMutation(mutation);
    const isAgentsNote = mutation.title.toLowerCase() === "agents.md";

    return removePendingMutation(
      {
        ...workspace,
        notes: [note, ...workspace.notes],
        agentsNoteId: isAgentsNote ? note.id : workspace.agentsNoteId,
        agentSkillNoteId: isAgentsNote ? note.id : workspace.agentSkillNoteId
      },
      mutation.id
    );
  }

  if (mutation.kind === "update_note") {
    return removePendingMutation(
      {
        ...workspace,
        notes: workspace.notes.map((note) =>
          note.id === mutation.noteId ? { ...note, ...mutation.patch, updatedAt: now } : note,
        ),
      },
      mutation.id,
    );
  }

  if (mutation.kind === "create_contact") {
    return removePendingMutation(
      { ...workspace, contacts: [{ id: `contact-${mutation.id}`, updatedAt: now, ...mutation.contact }, ...workspace.contacts] },
      mutation.id
    );
  }

  if (mutation.kind === "update_contact") {
    const { color, nextFollowUpAt, ...rest } = mutation.patch;
    const patchWithoutColor = rest;
    return removePendingMutation(
      {
        ...workspace,
        contacts: workspace.contacts.map((contact) => contact.id === mutation.contactId ? {
          ...contact,
          ...patchWithoutColor,
          color: color === null ? undefined : (color ?? contact.color),
          nextFollowUpAt: nextFollowUpAt === null ? undefined : (nextFollowUpAt ?? contact.nextFollowUpAt),
          updatedAt: now
        } : contact)
      },
      mutation.id
    );
  }

  if (mutation.kind === "create_affiliation") {
    const affiliation = {
      id: `affiliation-${mutation.id}`,
      updatedAt: now,
      ...mutation.affiliation,
    };
    return removePendingMutation(
      {
        ...workspace,
        contacts: workspace.contacts.map((contact) =>
          contact.id === mutation.affiliation.personId
            ? { ...contact, affiliations: [...(contact.affiliations ?? []), affiliation], updatedAt: now }
            : contact,
        ),
      },
      mutation.id,
    );
  }

  if (mutation.kind === "update_affiliation") {
    return removePendingMutation(
      {
        ...workspace,
        contacts: workspace.contacts.map((contact) => ({
          ...contact,
          affiliations: contact.affiliations?.map((affiliation) =>
            affiliation.id === mutation.affiliationId
              ? { ...affiliation, ...mutation.patch, updatedAt: now }
              : affiliation,
          ),
        })),
      },
      mutation.id,
    );
  }

  if (mutation.kind === "create_opportunity") {
    return removePendingMutation(
      { ...workspace, opportunities: [{ id: `opportunity-${mutation.id}`, updatedAt: now, ...mutation.opportunity }, ...workspace.opportunities] },
      mutation.id
    );
  }

  if (mutation.kind === "update_opportunity") {
    return removePendingMutation(
      {
        ...workspace,
        opportunities: workspace.opportunities.map((opportunity) =>
          opportunity.id === mutation.opportunityId ? { ...opportunity, ...mutation.patch, updatedAt: now } : opportunity
        )
      },
      mutation.id
    );
  }

  if (mutation.kind === "create_task") {
    return removePendingMutation(
      { ...workspace, tasks: [{ id: `task-${mutation.id}`, updatedAt: now, ...mutation.task }, ...workspace.tasks] },
      mutation.id
    );
  }

  if (mutation.kind === "update_task") {
    return removePendingMutation(
      {
        ...workspace,
        tasks: workspace.tasks.map((task) => {
          if (task.id !== mutation.taskId) return task;
          const merged = { ...task, ...mutation.patch, updatedAt: now };
          // Explicit nulls in the patch clear the field locally as well.
          for (const key of ["dueAt", "deadlineAt", "deadlineDate", "scheduledStartAt", "scheduledEndAt", "completedAt"] as const) {
            if (merged[key] === null) delete merged[key];
          }
          return merged as WorkspaceTask;
        })
      },
      mutation.id
    );
  }

  if (mutation.kind === "create_calendar_item") {
    return removePendingMutation(
      { ...workspace, calendarItems: [{ id: `calendar-${mutation.id}`, updatedAt: now, ...mutation.calendarItem }, ...workspace.calendarItems] },
      mutation.id
    );
  }

  if (mutation.kind === "update_calendar_item") {
    return removePendingMutation(
      {
        ...workspace,
        calendarItems: workspace.calendarItems.map((item) =>
          item.id === mutation.calendarItemId ? { ...item, ...mutation.patch, updatedAt: now } : item
        )
      },
      mutation.id
    );
  }

  if (mutation.kind === "create_plan") {
    return removePendingMutation(
      { ...workspace, plans: [{ id: `plan-${mutation.id}`, updatedAt: now, ...mutation.plan }, ...workspace.plans] },
      mutation.id
    );
  }

  if (mutation.kind === "update_plan") {
    return removePendingMutation(
      { ...workspace, plans: workspace.plans.map((plan) => (plan.id === mutation.planId ? { ...plan, ...mutation.patch, updatedAt: now } : plan)) },
      mutation.id
    );
  }

  if (mutation.kind === "add_contact_tag") return removePendingMutationAndEmptyBatch(workspace, mutation.id);
  const session = workspace.sessions.find((item) => item.id === mutation.sessionId);

  if (!session) {
    return removePendingMutation(workspace, mutation.id);
  }

  return removePendingMutation(
    {
      ...workspace,
      sessions: workspace.sessions.map((item) =>
        item.id === mutation.sessionId
          ? {
              ...item,
              status: mutation.status,
              updatedAt: now,
              items: [
                {
                  id: `session-item-${mutation.id}`,
                  title: mutation.title,
                  detail: mutation.detail,
                  status: mutation.status,
                  sourceRefIds: []
                },
                ...item.items
              ]
            }
          : item
      )
    },
    mutation.id
  );
}
export function removePendingMutation(workspace: Workspace, mutationId: string): Workspace {
  return {
    ...workspace,
    pendingMutations: workspace.pendingMutations.filter((mutation) => mutation.id !== mutationId)
  };
}
function removePendingMutationAndEmptyBatch(workspace: Workspace, mutationId: string): Workspace {
  const mutation = workspace.pendingMutations.find((candidate) => candidate.id === mutationId);
  return removeEmptyProposalBatch(removePendingMutation(workspace, mutationId), mutation?.proposalBatchId);
}
function removeEmptyProposalBatch(workspace: Workspace, proposalBatchId?: string): Workspace {
  if (!proposalBatchId || workspace.pendingMutations.some((mutation) => mutation.proposalBatchId === proposalBatchId)) {
    return workspace;
  }
  return {
    ...workspace,
    proposalBatches: (workspace.proposalBatches ?? []).filter((batch) => batch.id !== proposalBatchId)
  };
}
function replaceProvisionalAppliedId(
  workspace: Workspace,
  mutation: ProposedWorkspaceMutation,
  objectId: string
): Workspace {
  const provisionalId = provisionalObjectId(mutation);
  if (!provisionalId || provisionalId === objectId) return workspace;

  if (mutation.kind === "create_contact") {
    return { ...workspace, contacts: workspace.contacts.map((item) => item.id === provisionalId ? { ...item, id: objectId } : item) };
  }
  if (mutation.kind === "create_opportunity") {
    return { ...workspace, opportunities: workspace.opportunities.map((item) => item.id === provisionalId ? { ...item, id: objectId } : item) };
  }
  if (mutation.kind === "create_task") {
    return { ...workspace, tasks: workspace.tasks.map((item) => item.id === provisionalId ? { ...item, id: objectId } : item) };
  }
  if (mutation.kind === "create_calendar_item") {
    return { ...workspace, calendarItems: workspace.calendarItems.map((item) => item.id === provisionalId ? { ...item, id: objectId } : item) };
  }
  if (mutation.kind === "create_plan") {
    return { ...workspace, plans: workspace.plans.map((item) => item.id === provisionalId ? { ...item, id: objectId } : item) };
  }
  if (mutation.kind === "create_note") {
    return { ...workspace, notes: workspace.notes.map((item) => item.id === provisionalId ? { ...item, id: objectId } : item) };
  }
  if (mutation.kind === "create_folder") {
    return { ...workspace, noteFolders: workspace.noteFolders.map((item) => item.id === provisionalId ? { ...item, id: objectId } : item) };
  }
  if (mutation.kind === "update_session") {
    return {
      ...workspace,
      sessions: workspace.sessions.map((session) => session.id === mutation.sessionId
        ? { ...session, items: session.items.map((item) => item.id === provisionalId ? { ...item, id: objectId } : item) }
        : session)
    };
  }
  return workspace;
}
function provisionalObjectId(mutation: ProposedWorkspaceMutation) {
  if (mutation.kind === "create_contact") return `contact-${mutation.id}`;
  if (mutation.kind === "create_opportunity") return `opportunity-${mutation.id}`;
  if (mutation.kind === "create_task") return `task-${mutation.id}`;
  if (mutation.kind === "create_calendar_item") return `calendar-${mutation.id}`;
  if (mutation.kind === "create_plan") return `plan-${mutation.id}`;
  if (mutation.kind === "create_note") return `note-${mutation.id}`;
  if (mutation.kind === "create_folder") return `folder-${mutation.id}`;
  if (mutation.kind === "update_session") return `session-item-${mutation.id}`;
  return undefined;
}
export function queueMutations(workspace: Workspace, mutations: ProposedWorkspaceMutation[]): Workspace {
  const existingIds = new Set(workspace.pendingMutations.map((mutation) => mutation.id));
  const additions = mutations.filter((mutation) => !existingIds.has(mutation.id));

  if (additions.length === 0) {
    return workspace;
  }

  return {
    ...workspace,
    pendingMutations: [...workspace.pendingMutations, ...additions]
  };
}
function createNoteFromMutation(mutation: Extract<ProposedWorkspaceMutation, { kind: "create_note" }>): Note {
  const now = new Date().toISOString();
  return {
    id: `note-${mutation.id}`,
    title: mutation.title,
    folderPath: mutation.folderPath,
    noteType: mutation.noteType,
    bodyMd: mutation.bodyMd,
    frontmatter: {
      createdBy: "agent",
      approvedAt: now
    },
    trustState: "approved",
    tags: [mutation.noteType],
    sourceRefs: [],
    updatedAt: now
  };
}
