import { enrichOrganizationProposals } from "./organization-proposals";
import { listApprovalInbox } from "./approval-inbox-store";
import type { ProjectHandoff } from "@/lib/project-correspondence";
import type { TodayProject } from "@/lib/today-model";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { RelationshipActivity, RelationshipProjectSummary, Workspace, WorkspaceCalendarItem, WorkspaceContact, WorkspaceLinkedObjectSummary, WorkspaceObjectDetailContext, WorkspaceObjectSourceRef, WorkspaceObjectTimelineEvent, WorkspaceSourceEmailSummary } from "@/lib/types";
import { storePendingMutations } from "./workspace-mutation-store";
import { getReviewPacket } from "./review-store";
import { createSupabaseAdmin } from "./supabase-admin";
import { hydrateContactEmails } from "./contact-emails";
import { headerId } from "@/lib/email-conversation";
import { contactEmails } from "@/lib/contact-emails";
import { buildWorkspaceFromRows, type WorkspaceCalendarItemRow, type WorkspaceContactRow, type WorkspaceObjectSourceRefRow, type WorkspaceOpportunityRow, type WorkspacePlanRow, type WorkspaceProjectMilestoneRow, type WorkspaceProposalBatchRow, type WorkspaceRelationshipAffiliationRow, type WorkspaceRows, type WorkspaceTaskRow } from "./workspace-store";
type SupabaseLike = Pick<SupabaseClient, "from">;
type WorkspaceDetailObjectType = WorkspaceObjectSourceRef["objectType"];
type EmailSourceRow = {
  id: string;
  sender: string;
  subject: string;
  triage_summary?: string | null;
  card_preview?: string | null;
  received_at: string;
  account_id?: string | null;
  provider?: string | null;
  gmail_thread_id?: string | null;
  message_id?: string | null;
  in_reply_to?: string | null;
  references_header?: string[] | null;
  classifier_source?: string | null;
  llm_called?: boolean | null;
  triage_decision_evidence?: { reviewState?: string } | null;
};
export type CalendarViewItem = {
  id: string;
  sourceType: "calendar_item" | "task" | "opportunity" | "project" | "milestone" | "relationship_follow_up";
  sourceId: string;
  title: string;
  startsAt: string;
  endsAt?: string;
  allDay?: boolean;
  editableAtSource: boolean;
};
export async function getWorkOverview(userId: string) {
  const workspace = await loadWorkDomainWorkspace(userId);
  const openTasks = workspace.tasks.filter((task) => task.status !== "done" && task.status !== "dismissed");
  const activeProjects = workspace.plans.filter((plan) => plan.status !== "complete" && plan.status !== "archived");
  const activeOpportunities = workspace.opportunities.filter((opportunity) => opportunity.status === "open" || opportunity.status === "paused");

  const focus = {
      openTaskCount: openTasks.length,
      activeProjectCount: activeProjects.length,
      activeOpportunityCount: activeOpportunities.length,
      overdueTaskCount: openTasks.filter((task) => task.dueAt && new Date(task.dueAt).getTime() < Date.now()).length,
      nextTasks: openTasks.slice(0, 10),
      activeProjects: activeProjects.slice(0, 10),
      decisionOpportunities: activeOpportunities.filter((opportunity) => opportunity.decisionAt || opportunity.deadlineAt).slice(0, 10),
      pendingEmailActionCount: (await listApprovalInbox(userId, new URLSearchParams("view=attention&type=email_reply"))).total
    };

  return {
    focus,
    // One-release compatibility for for older Work Focus clients.
    today: focus
  };
}
// List rows deliberately exclude correspondence, milestones and source references.
// Those can grow with email history and are only needed when opening a project.
export async function listProjectSummaries(userId: string) {
  const db = createSupabaseAdmin();
  const rows = await checkedArray<Pick<WorkspacePlanRow, "id" | "title" | "status" | "summary" | "updated_at">>(
    db.from("workspace_plans").select("id,title,status,summary,updated_at")
      .eq("user_id", userId).order("updated_at", { ascending: false })
  );
  return rows.map(row => ({
    id: row.id!, title: row.title, status: row.status, summary: row.summary, updatedAt: row.updated_at
  }));
}
export async function listProjects(userId: string) {
  const db = createSupabaseAdmin();
  const [plans, projectMilestones, objectSourceRefs] = await Promise.all([
    checkedArray<WorkspacePlanRow>(db.from("workspace_plans").select("*").eq("user_id", userId).order("updated_at", { ascending: false })),
    checkedArray<WorkspaceProjectMilestoneRow>(db.from("workspace_project_milestones").select("*").eq("user_id", userId).order("sort_order", { ascending: true })),
    checkedArray<WorkspaceObjectSourceRefRow>(db.from("workspace_object_source_refs").select("*").eq("user_id", userId).order("created_at", { ascending: false }))
  ]);
  return buildDomainWorkspace({ plans, projectMilestones, objectSourceRefs }).plans;
}
export async function listTodayProjects(userId: string): Promise<TodayProject[]> {
  const db = createSupabaseAdmin();
  const plans = await checkedArray<WorkspacePlanRow & { correspondence?: unknown }>(db.from("workspace_plans").select("*").eq("user_id", userId).in("status", ["planned", "active"]).order("updated_at", { ascending: false }).limit(100));
  if (!plans.length) return [];
  const projectIds = plans.map(plan => plan.id).filter((id): id is string => Boolean(id));
  const projectMilestones = await checkedArray<WorkspaceProjectMilestoneRow>(db.from("workspace_project_milestones").select("*").eq("user_id", userId).in("project_id", projectIds).in("status", ["open", "in_progress"]).order("sort_order", { ascending: true }).limit(1000));
  const handoffByProject = new Map(plans.map(plan => {
    const mail = readTodayProjectHandoff(plan.correspondence);
    // A current mail conflict carries the source thread required by the reply action.
    const handoff = mail?.conflictReply || !plan.project_context ? mail : { ...plan.project_context, sourceIds: [] };
    return [plan.id, handoff] as const;
  }));
  return buildDomainWorkspace({ plans, projectMilestones: projectMilestones.filter(item => !item.archived_at && !item.deleted_at) }).plans.map(project => ({
    ...project,
    handoff: handoffByProject.get(project.id) ?? null
  }));
}
function readTodayProjectHandoff(value: unknown): ProjectHandoff | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const handoff = (value as { handoff?: unknown }).handoff;
  if (!handoff || typeof handoff !== "object" || Array.isArray(handoff)) return null;
  const candidate = handoff as Record<string, unknown>;
  if (!["your_turn", "waiting", "no_open_step", "needs_review"].includes(String(candidate.state)) ||
      typeof candidate.status !== "string" || !candidate.status.trim() ||
      (candidate.nextStep !== null && typeof candidate.nextStep !== "string") ||
      !Array.isArray(candidate.sourceIds) || candidate.sourceIds.length === 0 ||
      candidate.sourceIds.some(id => typeof id !== "string")) return null;
  const target = candidate.conflictReply;
  const conflictReply = target && typeof target === "object" &&
    "messageId" in target && typeof target.messageId === "string" && candidate.sourceIds.includes(target.messageId) &&
    "sender" in target && typeof target.sender === "string"
    ? { messageId: target.messageId, sender: target.sender } : undefined;
  return {
    state: candidate.state as ProjectHandoff["state"],
    status: candidate.status,
    nextStep: candidate.nextStep as string | null,
    ...(conflictReply ? { conflictReply } : {}),
    sourceIds: candidate.sourceIds as string[]
  };
}
export async function updateProjectStatus(
  userId: string,
  projectId: string,
  expectedUpdatedAt: string,
  status: WorkspacePlanRow["status"]
) {
  const db = createSupabaseAdmin();
  const owned = db.from("workspace_plans")
    .update({ status, updated_at: new Date().toISOString() })
    .eq("user_id", userId).eq("id", projectId).eq("updated_at", expectedUpdatedAt);
  const transition = status === "archived" ? owned.neq("status", "archived") : owned.eq("status", "archived");
  const result = await checkedMaybe<Pick<WorkspacePlanRow, "status" | "updated_at">>(
    transition.select("status,updated_at").maybeSingle()
  );
  return result ? { status: result.status, updatedAt: result.updated_at } : null;
}
export async function deleteProject(userId: string, projectId: string) {
  const db = createSupabaseAdmin();
  const sourceRefs = () => db.from("workspace_object_source_refs");
  const refs = await checkedArray<{ id: string }>(
    sourceRefs().select("id").eq("user_id", userId).eq("object_type", "project").eq("object_id", projectId)
  );
  await checked(db.rpc("om_apply_workspace_transaction", {
    p_user_id: userId,
    p_operations: [
      { operation: "delete", table: "workspace_plans", targetId: projectId },
      ...refs.map(ref => ({ operation: "delete", table: "workspace_object_source_refs", targetId: ref.id }))
    ]
  }));
  // Clear links committed by a correspondence save between the reference read and the project delete.
  await checked(sourceRefs().delete().eq("user_id", userId).eq("object_type", "project").eq("object_id", projectId));
}
export async function getProjectDetail(userId: string, projectId: string) {
  const db = createSupabaseAdmin();
  const [workspace, { data: activity, error: activityError }] = await Promise.all([
    loadProjectDetailDomainWorkspace(userId, projectId, db),
    db.from("workspace_project_activity").select("id,objective_id,action,title,created_at").eq("user_id", userId).eq("project_id", projectId).order("created_at", { ascending: false }).limit(200)
  ]);
  const project = workspace.plans.find((item) => item.id === projectId);
  if (!project) throw new Error("Project not found.");
  if (activityError) throw new Error("Project history is unavailable.");
  return {
    activity: (activity ?? []).map(item => ({ id: item.id, objectiveId: item.objective_id, action: item.action, title: item.title, createdAt: item.created_at })),
    project,
    detail: await getWorkspaceObjectDetailContext(userId, workspace, "project", projectId, db)
  };
}
export async function listTasks(userId: string) {
  const db = createSupabaseAdmin();
  const [tasks, objectSourceRefs] = await Promise.all([
    checkedArray<WorkspaceTaskRow>(db.from("workspace_tasks").select("*").eq("user_id", userId).order("updated_at", { ascending: false })),
    checkedArray<WorkspaceObjectSourceRefRow>(db.from("workspace_object_source_refs").select("*").eq("user_id", userId).order("created_at", { ascending: false }))
  ]);
  return buildDomainWorkspace({ tasks, objectSourceRefs }).tasks;
}
export async function getTaskDetail(userId: string, taskId: string) {
  const workspace = await loadDetailDomainWorkspace(userId);
  const task = workspace.tasks.find((item) => item.id === taskId);
  if (!task) throw new Error("Task not found.");
  return {
    task,
    detail: await getWorkspaceObjectDetailContext(userId, workspace, "task", taskId)
  };
}
export async function listRelationships(userId: string) {
  const db = createSupabaseAdmin();
  const [contacts, objectSourceRefs] = await Promise.all([
    checkedArray<WorkspaceContactRow>(db.from("workspace_contacts").select("*").eq("user_id", userId).order("updated_at", { ascending: false })),
    checkedArray<WorkspaceObjectSourceRefRow>(db.from("workspace_object_source_refs").select("*").eq("user_id", userId).order("created_at", { ascending: false }))
  ]);
  return hydrateContactEmails(userId, buildDomainWorkspace({ contacts, objectSourceRefs }).contacts, db);
}
export async function listRelationshipActivity(userId: string) {
  const db = createSupabaseAdmin();
  const refs = await checkedArray<Pick<WorkspaceObjectSourceRefRow, "object_id" | "email_message_id">>(
    db.from("workspace_object_source_refs").select("object_id,email_message_id")
      .eq("user_id", userId).eq("object_type", "relationship")
      .not("email_message_id", "is", null).order("created_at", { ascending: false })
  );
  const idsByContact = new Map<string, Set<string>>();
  const add = (contactId: string, messageId: string) => {
    const ids = idsByContact.get(contactId) ?? new Set<string>();
    if (ids.size < 12) ids.add(messageId);
    idsByContact.set(contactId, ids);
  };
  // Mail the person took part in counts as an interaction, as on the person's timeline;
  // suggestion sources alone missed every later email.
  for (const [contactId, messageId] of await recentParticipantMessages(userId, db)) add(contactId, messageId);
  for (const ref of refs) if (ref.email_message_id) add(ref.object_id, ref.email_message_id);
  const ids = [...new Set([...idsByContact.values()].flatMap(values => [...values]))];
  type ActivityEmail = Pick<EmailSourceRow, "id" | "subject" | "triage_summary" | "received_at">;
  const rows: ActivityEmail[] = [];
  // Keep each request small and cap fan-out even for large relationship graphs.
  for (let offset = 0; offset < ids.length; offset += 400) {
    const batches = Array.from({ length: Math.min(4, Math.ceil((ids.length - offset) / 100)) }, (_, index) =>
      checkedArray<ActivityEmail>(
        db.from("email_messages").select("id,subject,triage_summary,received_at")
          .eq("user_id", userId).in("id", ids.slice(offset + index * 100, offset + (index + 1) * 100))
      ));
    rows.push(...(await Promise.all(batches)).flat());
  }
  const emailById = new Map(rows.map(row => [row.id, row]));
  return Object.fromEntries([...idsByContact].map(([contactId, messageIds]) => {
    const activity: RelationshipActivity[] = [...messageIds].flatMap(id => {
      const email = emailById.get(id);
      const summary = (email?.triage_summary?.trim() || email?.subject?.trim())?.replace(/\s+/g, " ");
      if (!email || !summary || !Number.isFinite(Date.parse(email.received_at))) return [];
      return [{ id, summary, occurredAt: email.received_at }];
    });
    activity.sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt));
    const seen = new Set<string>();
    return [contactId, activity.filter(item => {
      const key = item.summary.normalize("NFKC").toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).slice(0, 3)];
  }));
}
/** [contactId, messageId] pairs for each person's newest participations, newest first. */
async function recentParticipantMessages(userId: string, db: SupabaseLike): Promise<Array<[string, string]>> {
  const contacts = await checkedArray<{ id: string; email: string | null; primary_email_normalized: string | null; entity_type: string | null }>(
    db.from("workspace_contacts").select("id,email,primary_email_normalized,entity_type").eq("user_id", userId)
  );
  const identities = await checkedArray<{ contact_id: string; identity_value: string }>(
    db.from("workspace_contact_identities").select("contact_id,identity_value").eq("user_id", userId).eq("identity_type", "email")
  );
  const contactsByEmail = new Map<string, Set<string>>();
  const link = (email: string | null | undefined, contactId: string) => {
    const key = email?.trim().toLowerCase();
    if (!key) return;
    contactsByEmail.set(key, (contactsByEmail.get(key) ?? new Set()).add(contactId));
  };
  const people = new Set(contacts.filter(contact => contact.entity_type !== "organization").map(contact => contact.id));
  for (const contact of contacts) if (people.has(contact.id)) { link(contact.email, contact.id); link(contact.primary_email_normalized, contact.id); }
  for (const identity of identities) if (people.has(identity.contact_id)) link(identity.identity_value, identity.contact_id);
  const emails = [...contactsByEmail.keys()];
  const pairs: Array<[string, string]> = [];
  for (let offset = 0; offset < emails.length; offset += 100) {
    const rows = await checkedArray<{ message_id: string; email_normalized: string }>(
      db.from("email_message_participants").select("message_id,email_normalized").eq("user_id", userId)
        .in("email_normalized", emails.slice(offset, offset + 100)).order("created_at", { ascending: false }).limit(1000)
    );
    for (const row of rows) for (const contactId of contactsByEmail.get(row.email_normalized) ?? []) pairs.push([contactId, row.message_id]);
  }
  return pairs;
}
export async function getRelationshipDetail(userId: string, relationshipId: string) {
  const workspace = await loadDetailDomainWorkspace(userId);
  const relationship = workspace.contacts.find((item) => item.id === relationshipId);
  if (!relationship) throw new Error("Relationship not found.");
  const [detail, relatedContacts] = await Promise.all([
    getWorkspaceObjectDetailContext(userId, workspace, "relationship", relationshipId),
    listRelatedContactsBySharedSource(userId, relationship, workspace)
  ]);
  const memberPeople = relationship.entityType === "organization"
    ? workspace.contacts.filter((contact) => contact.entityType !== "organization" && contact.affiliations?.some((affiliation) => affiliation.organizationId === relationship.id && affiliation.status === "current"))
    : [];
  const relatedProjects = await listRelationshipProjects(userId, detail.sourceEmails.map(email => email.id));
  return {
    relationship,
    detail,
    members: memberPeople,
    parentOrganization: workspace.contacts.find(c => c.id === relationship.parentOrganizationId),
    childOrganizations: workspace.contacts.filter(c => c.entityType === "organization" && c.parentOrganizationId === relationship.id),
    relatedContacts,
    relatedProjects
  };
}
type RelationshipProjectRow = {
  id: string;
  title: string;
  status: RelationshipProjectSummary["status"];
  updated_at: string;
  correspondence?: unknown;
};
export function relationshipProjectsFromCorrespondence(
  rows: RelationshipProjectRow[],
  sourceEmailIds: readonly string[],
): RelationshipProjectSummary[] {
  const sourceIds = new Set(sourceEmailIds);
  if (!sourceIds.size) return [];
  return rows.flatMap(row => {
    if (row.status === "archived") return [];
    const correspondence = row.correspondence;
    if (!correspondence || typeof correspondence !== "object") return [];
    const messages = "messages" in correspondence && Array.isArray(correspondence.messages) ? correspondence.messages : [];
    const sharedEmailCount = new Set(messages.flatMap(message => {
      if (!message || typeof message !== "object" || !("id" in message) || typeof message.id !== "string") return [];
      return sourceIds.has(message.id) ? [message.id] : [];
    })).size;
    return sharedEmailCount ? [{
      id: row.id,
      title: row.title,
      status: row.status,
      updatedAt: row.updated_at,
      sharedEmailCount,
    }] : [];
  }).sort((a, b) => b.sharedEmailCount - a.sharedEmailCount || b.updatedAt.localeCompare(a.updatedAt)).slice(0, 8);
}
async function listRelationshipProjects(userId: string, sourceEmailIds: string[]) {
  if (!sourceEmailIds.length) return [];
  const db = createSupabaseAdmin();
  const rows = await checkedArray<RelationshipProjectRow>(
    db.from("workspace_plans")
      .select("id,title,status,updated_at,correspondence")
      .eq("user_id", userId)
      .neq("status", "archived")
      .order("updated_at", { ascending: false })
      .limit(100)
  );
  return relationshipProjectsFromCorrespondence(rows, sourceEmailIds);
}
export type RelationshipRelatedContact = {
  contactId: string;
  contactLabel: string;
  sharedConversations: number;
  sharedMessageIds: string[];
};
const SHARED_SOURCE_RELATED_CONTACT_THRESHOLD = 2;
export function deriveRelatedContactsBySharedSource(
  contact: WorkspaceContact,
  workspace: Workspace,
  coParticipants: Array<{ message_id: string; email_normalized: string }>
): RelationshipRelatedContact[] {
  const ownEmails = new Set(contactEmails(contact));
  if (!ownEmails.size) return [];

  const contactByEmail = new Map<string, { contactId: string; contactLabel: string }>();
  for (const candidate of workspace.contacts) {
    if (candidate.id === contact.id) continue;
    for (const email of contactEmails(candidate)) contactByEmail.set(email, { contactId: candidate.id, contactLabel: candidate.label });
  }

  const tally = new Map<string, { contactId: string; contactLabel: string; messageIds: Set<string> }>();
  for (const row of coParticipants) {
    if (ownEmails.has(row.email_normalized)) continue;
    const match = contactByEmail.get(row.email_normalized);
    if (!match) continue;
    const existing = tally.get(match.contactId) ?? { contactId: match.contactId, contactLabel: match.contactLabel, messageIds: new Set<string>() };
    existing.messageIds.add(row.message_id);
    tally.set(match.contactId, existing);
  }

  return [...tally.values()]
    .filter((entry) => entry.messageIds.size >= SHARED_SOURCE_RELATED_CONTACT_THRESHOLD)
    .map((entry) => ({
      contactId: entry.contactId,
      contactLabel: entry.contactLabel,
      sharedConversations: entry.messageIds.size,
      sharedMessageIds: [...entry.messageIds].sort().reverse().slice(0, 5)
    }))
    .sort((a, b) => b.sharedConversations - a.sharedConversations);
}
async function listRelatedContactsBySharedSource(
  userId: string,
  contact: WorkspaceContact,
  workspace: Workspace
): Promise<RelationshipRelatedContact[]> {
  const targetEmails = contactEmails(contact);
  if (!targetEmails.length) return [];

  const db = createSupabaseAdmin();
  const { data: targetRows, error: targetError } = await db
    .from("email_message_participants")
    .select("message_id")
    .eq("user_id", userId)
    .in("email_normalized", targetEmails)
    .limit(2000);
  if (targetError) throw new Error(targetError.message);

  const targetMessageIds = [...new Set((targetRows ?? []).map((row: { message_id: string }) => row.message_id))];
  if (targetMessageIds.length === 0) return [];

  const { data: coParticipants, error: coError } = await db
    .from("email_message_participants")
    .select("message_id,email_normalized,role")
    .eq("user_id", userId)
    .in("message_id", targetMessageIds)
    .limit(20000);
  if (coError) throw new Error(coError.message);

  return deriveRelatedContactsBySharedSource(contact, workspace, (coParticipants ?? []) as Array<{ message_id: string; email_normalized: string }>);
}
export type RelationshipGraphEdge = import("@/lib/relationship-graph-layout").RelationshipMapEdge;
export type RelationshipGraphData = import("@/lib/relationship-graph-layout").RelationshipMapData;
const MAX_GRAPH_CONTACTS_PER_MESSAGE = 16;
const MAX_GRAPH_PAIR_CONTRIBUTIONS = 50_000;
const MAX_GRAPH_SHARED_EDGES = 1_000;
export function buildRelationshipGraphEdges(
  workspace: Workspace,
  coParticipants: Array<{ message_id: string; email_normalized: string }>
): RelationshipGraphEdge[] {
  const edges: RelationshipGraphEdge[] = [];

  for (const contact of workspace.contacts) {
    if (contact.entityType === "organization" && contact.parentOrganizationId && workspace.contacts.some(c => c.id === contact.parentOrganizationId && c.entityType === "organization")) {
      edges.push({ id: "organization-parent-" + contact.id, source: contact.id, target: contact.parentOrganizationId, kind: "organization_parent", label: "organization_parent" });
    }
  }
  const seenAffiliations = new Set<string>();
  for (const contact of workspace.contacts) {
    for (const affiliation of [...(contact.affiliations ?? [])].sort((a,b)=>Number(b.status==="current")-Number(a.status==="current")||Number(b.isPrimary)-Number(a.isPrimary))) {
      const key = `${affiliation.personId}:${affiliation.organizationId}`;
      if (seenAffiliations.has(key)) continue;
      seenAffiliations.add(key);
      edges.push({
        id: `affiliation-${affiliation.id}`,
        source: affiliation.personId,
        target: affiliation.organizationId,
        kind: "affiliation",
        label: affiliation.title,
        status: affiliation.status,
        isPrimary: affiliation.isPrimary
      });
    }
  }

  // A reviewed primary organization ID is already a saved relationship, even
  // when an older contact has no separate affiliation row. Never match free text.
  for (const contact of workspace.contacts) {
    const target = contact.organizationContactId;
    if (contact.entityType === "organization" || !target || seenAffiliations.has(contact.id + ":" + target)) continue;
    if (!workspace.contacts.some(org => org.id === target && org.entityType === "organization")) continue;
    edges.push({id:"primary-affiliation-" + contact.id,source:contact.id,target,kind:"affiliation",status:"current",isPrimary:true});
  }
  const contactByEmail = new Map<string, string>();
  for (const contact of workspace.contacts) for (const email of contactEmails(contact)) contactByEmail.set(email, contact.id);

  // A null entry marks a broad message. Dropping it entirely avoids inferring
  // relationships from an arbitrary subset of its recipients.
  const messageContacts = new Map<string, Set<string> | null>();
  for (const { message_id, email_normalized } of coParticipants) {
    const contactId = contactByEmail.get(email_normalized);
    if (!contactId) continue;
    const existing = messageContacts.get(message_id);
    if (existing === null) continue;
    const contacts = existing ?? new Set<string>();
    contacts.add(contactId);
    messageContacts.set(message_id, contacts.size > MAX_GRAPH_CONTACTS_PER_MESSAGE ? null : contacts);
  }

  // A contact pair can contribute only once per message, so counts suffice.
  const pairCounts = new Map<string, number>();
  let remainingPairs = MAX_GRAPH_PAIR_CONTRIBUTIONS;
  for (const contacts of messageContacts.values()) {
    if (!contacts || contacts.size < 2) continue;
    const pairCount = contacts.size * (contacts.size - 1) / 2;
    if (pairCount > remainingPairs) break;
    remainingPairs -= pairCount;
    const contactIds = [...contacts].sort();
    for (let a = 0; a < contactIds.length; a += 1) {
      for (let b = a + 1; b < contactIds.length; b += 1) {
        const key = `${contactIds[a]}:${contactIds[b]}`;
        pairCounts.set(key, (pairCounts.get(key) ?? 0) + 1);
      }
    }
  }

  const strongestPairs = [...pairCounts]
    .filter(([, count]) => count >= SHARED_SOURCE_RELATED_CONTACT_THRESHOLD)
    .sort(([a, aCount], [b, bCount]) => bCount - aCount || a.localeCompare(b))
    .slice(0, MAX_GRAPH_SHARED_EDGES);
  for (const [key, count] of strongestPairs) {
    const [source, target] = key.split(":");
    edges.push({
      id: `shared-${source}-${target}`,
      source,
      target,
      kind: "shared_source",
      count,
      label: `${count} shared`
    });
  }

  return edges;
}
export async function getRelationshipGraph(userId: string): Promise<RelationshipGraphData> {
  const workspace = await loadDetailDomainWorkspace(userId);
  const emails = workspace.contacts.flatMap(contactEmails);
  let coParticipants: Array<{ message_id: string; email_normalized: string }> = [];
  if (emails.length > 0) {
    const db = createSupabaseAdmin();
    const { data, error } = await db
      .from("email_message_participants")
      .select("message_id,email_normalized")
      .eq("user_id", userId)
      .in("email_normalized", emails)
      .limit(50000);
    if (error) throw new Error(error.message);
    coParticipants = (data ?? []) as Array<{ message_id: string; email_normalized: string }>;
  }

  return {
    nodes: workspace.contacts.map((contact) => ({
      id: contact.id,
      label: contact.label,
      entityType: contact.entityType ?? "person",
      color: contact.color,
      localizedLabels: contact.localizedLabels
    })),
    edges: buildRelationshipGraphEdges(workspace, coParticipants)
  };
}
export async function listOpportunities(userId: string) {
  const db = createSupabaseAdmin();
  const [opportunities, objectSourceRefs] = await Promise.all([
    checkedArray<WorkspaceOpportunityRow>(db.from("workspace_opportunities").select("*").eq("user_id", userId).order("updated_at", { ascending: false })),
    checkedArray<WorkspaceObjectSourceRefRow>(db.from("workspace_object_source_refs").select("*").eq("user_id", userId).order("created_at", { ascending: false }))
  ]);
  return buildDomainWorkspace({ opportunities, objectSourceRefs }).opportunities;
}
async function getOpportunity(userId: string, opportunityId: string) {
  const opportunity = (await listOpportunities(userId)).find((item) => item.id === opportunityId);
  if (!opportunity) throw new Error("Opportunity not found.");
  return opportunity;
}
export async function getOpportunityDetail(userId: string, opportunityId: string) {
  const workspace = await loadDetailDomainWorkspace(userId);
  const opportunity = workspace.opportunities.find((item) => item.id === opportunityId);
  if (!opportunity) throw new Error("Opportunity not found.");
  return {
    opportunity,
    detail: await getWorkspaceObjectDetailContext(userId, workspace, "opportunity", opportunityId)
  };
}
export async function createOpportunityProjectConversionPacket(userId: string, opportunityId: string) {
  const opportunity = await getOpportunity(userId, opportunityId);
  const db = createSupabaseAdmin();
  const dedupeKey = `opportunity-project:v1:${opportunity.id}`;
  const existing = await checkedMaybe<{ id: string }>(
    db
      .from("workspace_proposal_batches")
      .select("id")
      .eq("user_id", userId)
      .eq("dedupe_key", dedupeKey)
      .maybeSingle()
  );

  if (existing) {
    return getReviewPacket(userId, existing.id, db);
  }

  const batch = await checkedSingle<{ id: string }>(
    db
      .from("workspace_proposal_batches")
      .insert({
        user_id: userId,
        source_type: "manual",
        source_id: opportunity.id,
        title: `Create project from ${opportunity.title}`,
        summary: opportunity.nextAction || opportunity.notes || `Convert ${opportunity.title} into committed work.`,
        reason: "The user chose to convert a won or committed opportunity into a project.",
        confidence: 1,
        dedupe_key: dedupeKey,
        status: "pending"
      })
      .select("id")
      .single()
  );

  const createProjectId = `opportunity-project-${opportunity.id}-project`;
  await storePendingMutations(userId, [
    {
      id: createProjectId,
      kind: "create_plan",
      proposalBatchId: batch.id,
      sequenceNo: 1,
      dedupeKey: `project:opportunity:${opportunity.id}`,
      reason: "Create committed project workspace for the opportunity.",
      evidence: [`Opportunity: ${opportunity.title}`, opportunity.notes].filter(Boolean),
      confidence: 1,
      selected: true,
      plan: {
        title: opportunity.title,
        kind: "other",
        status: "planned",
        goalIds: [],
        summary: opportunity.notes || opportunity.nextAction || "",
        outcome: opportunity.title,
        targetAt: opportunity.decisionAt ?? opportunity.deadlineAt,
        opportunityId: opportunity.id,
        progressPercent: 0,
        riskSummary: opportunity.riskSummary ?? "",
        blockerSummary: "",
        projectVersion: 1
      }
    },
    {
      id: `opportunity-project-${opportunity.id}-link`,
      kind: "update_opportunity",
      proposalBatchId: batch.id,
      sequenceNo: 2,
      dedupeKey: `opportunity:${opportunity.id}:converted-project`,
      reason: "Link the opportunity to the newly created project.",
      evidence: [`Opportunity: ${opportunity.title}`],
      confidence: 1,
      selected: true,
      dependsOnMutationIds: [createProjectId],
      opportunityId: opportunity.id,
      patch: {
        status: "won",
        stage: "won",
        convertedProjectId: `mutation:${createProjectId}`,
        lastActivityAt: new Date().toISOString()
      }
    }
  ], db);

  await enrichOrganizationProposals(userId, db);
  return getReviewPacket(userId, batch.id, db);
}
export async function listCalendarViewItems(userId: string): Promise<CalendarViewItem[]> {
  const workspace = await loadWorkDomainWorkspace(userId, true);
  return buildCalendarViewItems(workspace).sort((left, right) => left.startsAt.localeCompare(right.startsAt));
}
export async function getCalendarItemDetail(userId: string, calendarItemId: string) {
  const workspace = await loadDetailDomainWorkspace(userId);
  const calendarItem = workspace.calendarItems.find((item) => item.id === calendarItemId);
  if (!calendarItem) throw new Error("Calendar item not found.");
  return {
    calendarItem,
    detail: await getWorkspaceObjectDetailContext(userId, workspace, "calendar_item", calendarItemId)
  };
}
function buildDomainWorkspace(overrides: Partial<WorkspaceRows>): Workspace {
  return buildWorkspaceFromRows({
    connectors: [],
    noteFolders: [],
    notes: [],
    sourceRefs: [],
    noteSourceRefs: [],
    sessions: [],
    sessionItems: [],
    memoryCandidates: [],
    memoryFacts: [],
    canonicalMemoryEntries: [],
    contacts: [],
    opportunities: [],
    tasks: [],
    calendarItems: [],
    plans: [],
    proposalBatches: [],
    objectSourceRefs: [],
    projectMilestones: [],
    pendingMutations: [],
    ...overrides
  });
}
async function loadWorkDomainWorkspace(userId: string, includeCalendar = false) {
  const db = createSupabaseAdmin();
  const [tasks, plans, opportunities, projectMilestones, contacts, calendarItems] = await Promise.all([
    checkedArray<WorkspaceTaskRow>(db.from("workspace_tasks").select("*").eq("user_id", userId).order("updated_at", { ascending: false })),
    checkedArray<WorkspacePlanRow>(db.from("workspace_plans").select("*").eq("user_id", userId).order("updated_at", { ascending: false })),
    checkedArray<WorkspaceOpportunityRow>(db.from("workspace_opportunities").select("*").eq("user_id", userId).order("updated_at", { ascending: false })),
    checkedArray<WorkspaceProjectMilestoneRow>(db.from("workspace_project_milestones").select("*").eq("user_id", userId).order("sort_order", { ascending: true })),
    includeCalendar
      ? checkedArray<WorkspaceContactRow>(db.from("workspace_contacts").select("*").eq("user_id", userId).order("updated_at", { ascending: false }))
      : Promise.resolve([]),
    includeCalendar
      ? checkedArray<WorkspaceCalendarItemRow>(db.from("workspace_calendar_items").select("*").eq("user_id", userId).order("starts_at", { ascending: true }))
      : Promise.resolve([])
  ]);
  return buildDomainWorkspace({ tasks, plans, opportunities, projectMilestones, contacts, calendarItems });
}
async function loadProjectDetailDomainWorkspace(userId: string, projectId: string, db: SupabaseLike = createSupabaseAdmin()) {
  const planRow = await checkedMaybe<WorkspacePlanRow>(
    db.from("workspace_plans").select("*").eq("user_id", userId).eq("id", projectId).maybeSingle()
  );
  if (!planRow) throw new Error("Project not found.");

  const [milestones, tasks, calendarItems, objectSourceRefs] = await Promise.all([
    checkedArray<WorkspaceProjectMilestoneRow>(
      db.from("workspace_project_milestones").select("*").eq("user_id", userId).eq("project_id", projectId).order("sort_order", { ascending: true })
    ),
    checkedArray<WorkspaceTaskRow>(
      db.from("workspace_tasks").select("*").eq("user_id", userId).or(`project_id.eq.${projectId},and(source_type.eq.plan,source_id.eq.${projectId})`).order("updated_at", { ascending: false })
    ),
    checkedArray<WorkspaceCalendarItemRow>(
      db.from("workspace_calendar_items").select("*").eq("user_id", userId).eq("source_type", "plan").eq("source_id", projectId).order("starts_at", { ascending: true })
    ),
    checkedArray<WorkspaceObjectSourceRefRow>(
      db.from("workspace_object_source_refs").select("*").eq("user_id", userId).eq("object_type", "project").eq("object_id", projectId).order("created_at", { ascending: false })
    )
  ]);

  let opportunities: WorkspaceOpportunityRow[] = [];
  let contacts: WorkspaceContactRow[] = [];
  if (planRow.opportunity_id) {
    const oppRow = await checkedMaybe<WorkspaceOpportunityRow>(
      db.from("workspace_opportunities").select("*").eq("user_id", userId).eq("id", planRow.opportunity_id).maybeSingle()
    );
    if (oppRow) {
      opportunities = [oppRow];
      if (oppRow.contact_id) {
        const contactRow = await checkedMaybe<WorkspaceContactRow>(
          db.from("workspace_contacts").select("*").eq("user_id", userId).eq("id", oppRow.contact_id).maybeSingle()
        );
        if (contactRow) contacts = [contactRow];
      }
    }
  }

  const batchIds = [...new Set(objectSourceRefs.map(r => r.proposal_batch_id).filter((id): id is string => Boolean(id)))];
  let proposalBatches: WorkspaceProposalBatchRow[] = [];
  if (batchIds.length > 0) {
    proposalBatches = await checkedArray<WorkspaceProposalBatchRow>(
      db.from("workspace_proposal_batches").select("*").eq("user_id", userId).in("id", batchIds).order("created_at", { ascending: false })
    );
  }

  return buildDomainWorkspace({
    plans: [planRow],
    projectMilestones: milestones,
    tasks,
    calendarItems,
    objectSourceRefs,
    opportunities,
    contacts,
    proposalBatches
  });
}
async function loadDetailDomainWorkspace(userId: string) {
  const db = createSupabaseAdmin();
  const [contacts, opportunities, tasks, calendarItems, plans, proposalBatches, objectSourceRefs, projectMilestones, affiliations] = await Promise.all([
    checkedArray<WorkspaceContactRow>(db.from("workspace_contacts").select("*").eq("user_id", userId).order("updated_at", { ascending: false })),
    checkedArray<WorkspaceOpportunityRow>(db.from("workspace_opportunities").select("*").eq("user_id", userId).order("updated_at", { ascending: false })),
    checkedArray<WorkspaceTaskRow>(db.from("workspace_tasks").select("*").eq("user_id", userId).order("updated_at", { ascending: false })),
    checkedArray<WorkspaceCalendarItemRow>(db.from("workspace_calendar_items").select("*").eq("user_id", userId).order("starts_at", { ascending: true })),
    checkedArray<WorkspacePlanRow>(db.from("workspace_plans").select("*").eq("user_id", userId).order("updated_at", { ascending: false })),
    checkedArray<WorkspaceProposalBatchRow>(db.from("workspace_proposal_batches").select("*").eq("user_id", userId).order("created_at", { ascending: false })),
    checkedArray<WorkspaceObjectSourceRefRow>(db.from("workspace_object_source_refs").select("*").eq("user_id", userId).order("created_at", { ascending: false })),
    checkedArray<WorkspaceProjectMilestoneRow>(db.from("workspace_project_milestones").select("*").eq("user_id", userId).order("sort_order", { ascending: true })),
    checkedArray<WorkspaceRelationshipAffiliationRow>(db.from("workspace_relationship_affiliations").select("*").eq("user_id", userId).order("updated_at", { ascending: false }))
  ]);
  const workspace = buildDomainWorkspace({ contacts, opportunities, tasks, calendarItems, plans, proposalBatches, objectSourceRefs, projectMilestones, affiliations });
  workspace.contacts = await hydrateContactEmails(userId, workspace.contacts, db);
  return workspace;
}
async function getWorkspaceObjectDetailContext(
  userId: string,
  workspace: Workspace,
  objectType: WorkspaceDetailObjectType,
  objectId: string,
  db: SupabaseLike = createSupabaseAdmin()
): Promise<WorkspaceObjectDetailContext> {
  let ids=sourceEmailIdsForObject(workspace, objectType, objectId);
  if(objectType==="relationship") {
    const contact=workspace.contacts.find(c=>c.id===objectId);const emails=contact?contactEmails(contact):[];
    // Newest participations first: an unordered limit returned an arbitrary, often old, subset.
    if(emails.length){const {data,error}=await db.from("email_message_participants").select("message_id").eq("user_id",userId).in("email_normalized",emails).order("created_at",{ascending:false}).limit(200);if(error)throw new Error(error.message);ids=[...new Set([...(data??[]).map(row=>row.message_id),...ids])];}
  }
  const sourceEmails = await listSourceEmailSummaries(userId, ids, db, objectType === "relationship");
  return buildWorkspaceObjectDetailContext(workspace, objectType, objectId, sourceEmails);
}
export function buildWorkspaceObjectDetailContext(
  workspace: Workspace,
  objectType: WorkspaceDetailObjectType,
  objectId: string,
  sourceEmails: WorkspaceSourceEmailSummary[] = []
): WorkspaceObjectDetailContext {
  const sourceRefs = sourceRefsForObject(workspace, objectType, objectId);
  const linked = linkedObjectsForObject(workspace, objectType, objectId);
  const timeline = timelineForObject(workspace, objectType, objectId, sourceRefs, sourceEmails, linked);

  return {
    objectType,
    objectId,
    sourceRefs,
    sourceEmails,
    linked,
    timeline
  };
}
export function buildCalendarViewItems(workspace: Workspace): CalendarViewItem[] {
  const explicitEvents = workspace.calendarItems.map(calendarItemFromExplicitEvent);
  const taskDueDates = workspace.tasks
    .filter((task) => task.dueAt && task.status !== "done" && task.status !== "dismissed")
    .map((task) => ({
      id: `task-${task.id}`,
      sourceType: "task" as const,
      sourceId: task.id,
      title: task.title,
      startsAt: task.dueAt ?? "",
      allDay: true,
      editableAtSource: true
    }));
  const opportunityDates = workspace.opportunities
    .filter((opportunity) => opportunity.decisionAt || opportunity.deadlineAt)
    .map((opportunity) => ({
      id: `opportunity-${opportunity.id}`,
      sourceType: "opportunity" as const,
      sourceId: opportunity.id,
      title: opportunity.title,
      startsAt: opportunity.decisionAt ?? opportunity.deadlineAt ?? "",
      allDay: true,
      editableAtSource: true
    }));
  const projectDates = workspace.plans
    .filter((project) => project.targetAt)
    .map((project) => ({
      id: `project-${project.id}`,
      sourceType: "project" as const,
      sourceId: project.id,
      title: project.title,
      startsAt: project.targetAt ?? "",
      allDay: true,
      editableAtSource: true
    }));
  const milestoneDates = workspace.plans.flatMap((project) =>
    (project.milestones ?? [])
      .filter((milestone) => milestone.dueAt && !milestone.archivedAt && !milestone.deletedAt && milestone.status !== "done" && milestone.status !== "dismissed")
      .map((milestone) => ({
        id: `milestone-${milestone.id}`,
        sourceType: "milestone" as const,
        sourceId: milestone.id,
        title: milestone.title,
        startsAt: milestone.dueAt ?? "",
        allDay: true,
        editableAtSource: true
      }))
  );
  const relationshipFollowUps = workspace.contacts
    .filter((relationship) => relationship.nextFollowUpAt)
    .map((relationship) => ({
      id: `relationship-${relationship.id}`,
      sourceType: "relationship_follow_up" as const,
      sourceId: relationship.id,
      title: `Follow up: ${relationship.label}`,
      startsAt: relationship.nextFollowUpAt ?? "",
      allDay: true,
      editableAtSource: true
    }));

  return [
    ...explicitEvents,
    ...taskDueDates,
    ...opportunityDates,
    ...projectDates,
    ...milestoneDates,
    ...relationshipFollowUps
  ];
}
function calendarItemFromExplicitEvent(item: WorkspaceCalendarItem): CalendarViewItem {
  return {
    id: `calendar-${item.id}`,
    sourceType: "calendar_item",
    sourceId: item.id,
    title: item.title,
    startsAt: item.startsAt,
    endsAt: item.endsAt,
    allDay: item.allDay,
    editableAtSource: true
  };
}
async function listSourceEmailSummaries(
  userId: string,
  emailMessageIds: string[],
  db: SupabaseLike,
  includeInteractions = false
): Promise<WorkspaceSourceEmailSummary[]> {
  // Candidates are bounded but not pre-trimmed to 20: the query below picks the newest 20.
  const ids = [...new Set(emailMessageIds.filter(Boolean))].slice(0, 200);
  if (ids.length === 0) return [];

  const messages = db.from("email_messages");
  const selection = includeInteractions
    ? messages.select("id,sender,subject,triage_summary,card_preview,received_at,account_id,provider,gmail_thread_id,message_id,in_reply_to,references_header,classifier_source,llm_called,triage_decision_evidence")
    : messages.select("id,sender,subject,triage_summary,card_preview,received_at");
  const { data, error } = await selection
    .eq("user_id", userId)
    .in("id", ids)
    .order("received_at", { ascending: false })
    .limit(20);

  if (error) throw new Error(error.message);
  return ((data ?? []) as EmailSourceRow[]).map((row) => ({
    id: row.id,
    sender: row.sender,
    subject: row.subject,
    summary: row.triage_summary ?? undefined,
    preview: row.card_preview ?? undefined,
    receivedAt: row.received_at,
    ...(includeInteractions ? {
      interactionKey: relationshipEmailInteractionKey(row),
      aiSummary: (row.classifier_source === "agent" || (row.llm_called && row.triage_decision_evidence?.reviewState === "completed"))
        && row.triage_summary?.trim() !== row.subject?.trim()
        ? row.triage_summary?.trim() || undefined : undefined
    } : {})
  }));
}
function relationshipEmailInteractionKey(row: EmailSourceRow) {
  if (!row.account_id) return row.id;
  if (row.gmail_thread_id) return JSON.stringify([row.account_id, row.provider, "thread", row.gmail_thread_id]);
  const root = headerId(row.references_header?.[0] ?? row.in_reply_to ?? row.message_id ?? "");
  return root ? JSON.stringify([row.account_id, row.provider, "header", root]) : row.id;
}
function sourceEmailIdsForObject(workspace: Workspace, objectType: WorkspaceDetailObjectType, objectId: string) {
  const refs = sourceRefsForObject(workspace, objectType, objectId);
  const ids = refs.flatMap((ref) => {
    const batchMessageId = ref.proposalBatchId
      ? workspace.proposalBatches?.find((batch) => batch.id === ref.proposalBatchId)?.sourceMessageId
      : undefined;
    return [ref.emailMessageId, batchMessageId];
  });

  if (objectType === "task") {
    const task = workspace.tasks.find((item) => item.id === objectId);
    if (task?.sourceEmailMessageId) ids.push(task.sourceEmailMessageId);
  }

  return ids.filter((id): id is string => Boolean(id));
}
function sourceRefsForObject(workspace: Workspace, objectType: WorkspaceDetailObjectType, objectId: string) {
  const object = workspaceObject(workspace, objectType, objectId);
  return object && "sourceRefs" in object && Array.isArray(object.sourceRefs) ? object.sourceRefs : [];
}
function workspaceObject(workspace: Workspace, objectType: WorkspaceDetailObjectType, objectId: string) {
  if (objectType === "relationship") return workspace.contacts.find((item) => item.id === objectId);
  if (objectType === "opportunity") return workspace.opportunities.find((item) => item.id === objectId);
  if (objectType === "project") return workspace.plans.find((item) => item.id === objectId);
  if (objectType === "task") return workspace.tasks.find((item) => item.id === objectId);
  if (objectType === "calendar_item") return workspace.calendarItems.find((item) => item.id === objectId);
  return undefined;
}
function linkedObjectsForObject(workspace: Workspace, objectType: WorkspaceDetailObjectType, objectId: string): WorkspaceObjectDetailContext["linked"] {
  const linked: WorkspaceObjectDetailContext["linked"] = {
    relationships: [],
    opportunities: [],
    projects: [],
    tasks: [],
    calendarItems: []
  };

  const push = (bucket: keyof WorkspaceObjectDetailContext["linked"], summary: WorkspaceLinkedObjectSummary | undefined) => {
    if (!summary) return;
    if (linked[bucket].some((item) => item.id === summary.id && item.objectType === summary.objectType)) return;
    if (linked[bucket].length < 8) linked[bucket].push(summary);
  };

  if (objectType === "relationship") {
    const opportunities = workspace.opportunities.filter((item) => item.contactId === objectId);
    opportunities.forEach((item) => push("opportunities", opportunitySummary(item)));
    workspace.tasks
      .filter((item) => item.contactId === objectId || (item.sourceType === "contact" && item.sourceId === objectId))
      .forEach((item) => push("tasks", taskSummary(item)));
    workspace.calendarItems
      .filter((item) => item.sourceType === "contact" && item.sourceId === objectId)
      .forEach((item) => push("calendarItems", calendarSummary(item)));
    workspace.plans
      .filter((item) => item.opportunityId && opportunities.some((opportunity) => opportunity.id === item.opportunityId))
      .forEach((item) => push("projects", projectSummary(item)));
  }

  if (objectType === "opportunity") {
    const opportunity = workspace.opportunities.find((item) => item.id === objectId);
    push("relationships", relationshipSummary(workspace.contacts.find((item) => item.id === opportunity?.contactId)));
    workspace.plans
      .filter((item) => item.opportunityId === objectId || item.id === opportunity?.convertedProjectId)
      .forEach((item) => push("projects", projectSummary(item)));
    workspace.tasks
      .filter((item) => item.opportunityId === objectId || (item.sourceType === "opportunity" && item.sourceId === objectId))
      .forEach((item) => push("tasks", taskSummary(item)));
    workspace.calendarItems
      .filter((item) => item.sourceType === "opportunity" && item.sourceId === objectId)
      .forEach((item) => push("calendarItems", calendarSummary(item)));
  }

  if (objectType === "project") {
    const project = workspace.plans.find((item) => item.id === objectId);
    const opportunity = workspace.opportunities.find((item) => item.id === project?.opportunityId);
    push("opportunities", opportunitySummary(opportunity));
    push("relationships", relationshipSummary(workspace.contacts.find((item) => item.id === opportunity?.contactId)));
    workspace.tasks
      .filter((item) => item.projectId === objectId || (item.sourceType === "plan" && item.sourceId === objectId))
      .forEach((item) => push("tasks", taskSummary(item)));
    workspace.calendarItems
      .filter((item) => item.sourceType === "plan" && item.sourceId === objectId)
      .forEach((item) => push("calendarItems", calendarSummary(item)));
  }

  if (objectType === "task") {
    const task = workspace.tasks.find((item) => item.id === objectId);
    push("projects", projectSummary(workspace.plans.find((item) => item.id === task?.projectId || (task?.sourceType === "plan" && item.id === task.sourceId))));
    push("opportunities", opportunitySummary(workspace.opportunities.find((item) => item.id === task?.opportunityId || (task?.sourceType === "opportunity" && item.id === task.sourceId))));
    push("relationships", relationshipSummary(workspace.contacts.find((item) => item.id === task?.contactId || (task?.sourceType === "contact" && item.id === task.sourceId))));
    workspace.calendarItems
      .filter((item) => item.sourceType === "task" && item.sourceId === objectId)
      .forEach((item) => push("calendarItems", calendarSummary(item)));
  }

  if (objectType === "calendar_item") {
    const item = workspace.calendarItems.find((calendarItem) => calendarItem.id === objectId);
    if (item?.sourceType === "contact") push("relationships", relationshipSummary(workspace.contacts.find((contact) => contact.id === item.sourceId)));
    if (item?.sourceType === "opportunity") push("opportunities", opportunitySummary(workspace.opportunities.find((opportunity) => opportunity.id === item.sourceId)));
    if (item?.sourceType === "task") push("tasks", taskSummary(workspace.tasks.find((task) => task.id === item.sourceId)));
    if (item?.sourceType === "plan") push("projects", projectSummary(workspace.plans.find((project) => project.id === item.sourceId)));
  }

  return linked;
}
function timelineForObject(
  workspace: Workspace,
  objectType: WorkspaceDetailObjectType,
  objectId: string,
  sourceRefs: WorkspaceObjectSourceRef[],
  sourceEmails: WorkspaceSourceEmailSummary[],
  linked: WorkspaceObjectDetailContext["linked"]
): WorkspaceObjectTimelineEvent[] {
  const object = workspaceObject(workspace, objectType, objectId);
  const events: WorkspaceObjectTimelineEvent[] = [];

  sourceEmails.forEach((email) => {
    events.push({
      id: `email-${email.id}`,
      kind: "email",
      title: email.subject,
      detail: email.summary ?? email.preview ?? email.sender,
      occurredAt: email.receivedAt,
      source: email.sender
    });
  });

  sourceRefs.forEach((ref) => {
    const batch = ref.proposalBatchId ? workspace.proposalBatches?.find((item) => item.id === ref.proposalBatchId) : undefined;
    events.push({
      id: `source-${ref.id}`,
      kind: "source",
      title: `${ref.relation} source link`,
      detail: batch?.title ?? ref.emailMessageId ?? ref.sourceRefId ?? "Workspace source",
      occurredAt: ref.createdAt,
      source: batch?.sourceType ?? "source"
    });
    if (batch) {
      events.push({
        id: `review-${batch.id}`,
        kind: "review",
        title: `Review ${batch.status.replaceAll("_", " ")}`,
        detail: batch.summary || batch.reason,
        occurredAt: batch.resolvedAt ?? batch.updatedAt,
        source: batch.title
      });
    }
  });

  linked.tasks.forEach((task) => events.push(summaryTimelineEvent(task, "task")));
  linked.calendarItems.forEach((item) => events.push(summaryTimelineEvent(item, "calendar")));
  linked.opportunities.forEach((item) => events.push(summaryTimelineEvent(item, "opportunity")));
  linked.projects.forEach((item) => events.push(summaryTimelineEvent(item, "project")));

  if (object && "updatedAt" in object) {
    events.push({
      id: `updated-${objectType}-${objectId}`,
      kind: "update",
      title: `${objectType.replaceAll("_", " ")} updated`,
      occurredAt: object.updatedAt
    });
  }

  return events
    .filter((event, index, all) => all.findIndex((candidate) => candidate.id === event.id) === index)
    .sort((left, right) => (right.occurredAt ?? "").localeCompare(left.occurredAt ?? ""))
    .slice(0, 12);
}
function summaryTimelineEvent(summary: WorkspaceLinkedObjectSummary, kind: WorkspaceObjectTimelineEvent["kind"]): WorkspaceObjectTimelineEvent {
  return {
    id: `${kind}-${summary.id}`,
    kind,
    title: summary.title,
    detail: summary.subtitle ?? summary.status,
    occurredAt: summary.date,
    source: summary.objectType
  };
}
function relationshipSummary(item?: Workspace["contacts"][number]): WorkspaceLinkedObjectSummary | undefined {
  if (!item) return undefined;
  return {
    id: item.id,
    objectType: "relationship",
    title: item.label,
    subtitle: item.organization ?? item.email,
    status: item.status,
    date: item.nextFollowUpAt ?? item.lastInteractionAt ?? item.updatedAt
  };
}
function opportunitySummary(item?: Workspace["opportunities"][number]): WorkspaceLinkedObjectSummary | undefined {
  if (!item) return undefined;
  return {
    id: item.id,
    objectType: "opportunity",
    title: item.title,
    subtitle: item.nextAction ?? item.valueLabel,
    status: item.stage ?? item.status,
    date: item.decisionAt ?? item.deadlineAt ?? item.lastActivityAt ?? item.updatedAt
  };
}
function projectSummary(item?: Workspace["plans"][number]): WorkspaceLinkedObjectSummary | undefined {
  if (!item) return undefined;
  return {
    id: item.id,
    objectType: "project",
    title: item.title,
    subtitle: item.outcome ?? item.summary,
    status: item.status,
    date: item.targetAt ?? item.updatedAt
  };
}
function taskSummary(item?: Workspace["tasks"][number]): WorkspaceLinkedObjectSummary | undefined {
  if (!item) return undefined;
  return {
    id: item.id,
    objectType: "task",
    title: item.title,
    subtitle: item.blockedReason,
    status: item.status,
    date: item.completedAt ?? item.dueAt ?? item.updatedAt
  };
}
function calendarSummary(item?: Workspace["calendarItems"][number]): WorkspaceLinkedObjectSummary | undefined {
  if (!item) return undefined;
  return {
    id: item.id,
    objectType: "calendar_item",
    title: item.title,
    subtitle: item.location ?? item.notes,
    status: item.kind,
    date: item.startsAt
  };
}
async function checked<T>(query: PromiseLike<{ data: T | null; error: { message: string } | null }>) {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data;
}
async function checkedArray<T>(query: PromiseLike<{ data: T[] | null; error: { message: string } | null }>) {
  return (await checked(query)) ?? [];
}
async function checkedMaybe<T>(query: PromiseLike<{ data: T | null; error: { message: string } | null }>) {
  return checked(query);
}
async function checkedSingle<T>(query: PromiseLike<{ data: T | null; error: { message: string } | null }>) {
  const data = await checked(query);
  if (!data) throw new Error("Expected one row.");
  return data;
}
