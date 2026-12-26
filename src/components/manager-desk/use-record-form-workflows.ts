"use client";
import { useState } from "react";
import { normalizeLocalizedLabels } from "@/lib/contact-names";
import { patchTaskCommand, saveCalendarItemCommand, saveContactCommand, saveOpportunityCommand, savePlanCommand, saveTaskCommand } from "@/lib/workspace-mutations";
import type { WorkspaceCalendarItem, WorkspaceContact, WorkspaceOpportunity, WorkspacePlan, WorkspaceTask, WorkspaceTaskUpdatePatch } from "@/lib/types";
import { emptyCalendarForm, emptyContactForm, emptyOpportunityForm, emptyPlanForm, emptyTaskForm } from "./shared";
import type { WorkspaceCore } from "./use-workspace-core";
/**
 * The five record-form workflows (contacts, opportunities, tasks, calendar,
 * plans). Each owns its form state, editing selection, and create/edit
 * handlers; they share only the core's persistWorkspaceMutation funnel and
 * the agent status channel, so they live together as one family of small,
 * structurally identical hooks.
 */

export function useContactWorkflow(core: WorkspaceCore) {
  const [contactForm, setContactForm] = useState(emptyContactForm);
  const [editingContactId, setEditingContactId] = useState<string | undefined>();

  async function createContact() {
    const label = contactForm.label.trim();
    if (!label) return;
    try {
      const contact = {
        label,
        localizedLabels: normalizeLocalizedLabels(contactForm.localizedLabels),
        kind: "client" as const,
        email: contactForm.email.trim() || undefined,
        organization: contactForm.organization.trim() || undefined,
        relationshipToUser: contactForm.relationshipToUser.trim() || null,
        phone: contactForm.phone.trim() || null,
        location: contactForm.location.trim() || null,
        entityType: contactForm.entityType,
        status: contactForm.status as WorkspaceContact["status"],
        notes: contactForm.notes.trim()
      };

      await core.persistWorkspaceMutation(saveContactCommand(contact, editingContactId));
      setContactForm(current => current === contactForm ? { ...emptyContactForm, entityType: contact.entityType } : current);
      setEditingContactId(undefined);
    } catch (error) {
      core.setAgentStatus(error instanceof Error ? error.message : String(error));
    }
  }

  function editContact(contact: WorkspaceContact) {
    setEditingContactId(contact.id);
    setContactForm({
      label: contact.label,
      localizedLabels: contact.localizedLabels ?? {},
      email: contact.email ?? "",
      organization: contact.organization ?? "",
      relationshipToUser: contact.relationshipToUser ?? "",
      phone: contact.phone ?? "",
      location: contact.location ?? "",
      entityType: contact.entityType ?? "person",
      status: contact.status,
      notes: contact.notes
    });
  }

  function cancelContactEdit() {
    setEditingContactId(undefined);
    setContactForm(emptyContactForm);
  }

  return {
    contactForm,
    setContactForm,
    editingContactId,
    createContact,
    editContact,
    cancelContactEdit
  };
}
export function useOpportunityWorkflow(core: WorkspaceCore) {
  const [opportunityForm, setOpportunityForm] = useState(emptyOpportunityForm);
  const [editingOpportunityId, setEditingOpportunityId] = useState<string | undefined>();

  async function createOpportunity() {
    const title = opportunityForm.title.trim();
    if (!title) return;
    try {
      const opportunity = {
        title,
        kind: "booking" as const,
        contactId: opportunityForm.contactId || undefined,
        status: opportunityForm.status as WorkspaceOpportunity["status"],
        valueLabel: opportunityForm.valueLabel.trim() || undefined,
        deadlineAt: opportunityForm.deadlineAt || undefined,
        notes: opportunityForm.notes.trim()
      };

      await core.persistWorkspaceMutation(saveOpportunityCommand(opportunity, editingOpportunityId));
      setOpportunityForm(emptyOpportunityForm);
      setEditingOpportunityId(undefined);
    } catch (error) {
      core.setAgentStatus(error instanceof Error ? error.message : String(error));
    }
  }

  function editOpportunity(opportunity: WorkspaceOpportunity) {
    setEditingOpportunityId(opportunity.id);
    setOpportunityForm({
      title: opportunity.title,
      contactId: opportunity.contactId ?? "",
      valueLabel: opportunity.valueLabel ?? "",
      deadlineAt: opportunity.deadlineAt ?? "",
      status: opportunity.status,
      notes: opportunity.notes
    });
  }

  return {
    opportunityForm,
    setOpportunityForm,
    editingOpportunityId,
    createOpportunity,
    editOpportunity
  };
}
export function useTaskWorkflow(core: WorkspaceCore) {
  const [taskForm, setTaskForm] = useState(emptyTaskForm);
  const [editingTaskId, setEditingTaskId] = useState<string | undefined>();

  async function createTask() {
    const title = taskForm.title.trim();
    if (!title) return;
    try {
      const task = {
        title,
        status: taskForm.status as WorkspaceTask["status"],
        priority: taskForm.priority as WorkspaceTask["priority"],
        projectId: taskForm.projectId || undefined,
        opportunityId: taskForm.opportunityId || undefined,
        contactId: taskForm.contactId || undefined,
        blockedReason: taskForm.blockedReason.trim() || undefined,
        sourceType: taskForm.sourceType ? (taskForm.sourceType as WorkspaceTask["sourceType"]) : undefined,
        sourceId: taskForm.sourceId || undefined,
        dueAt: taskForm.dueAt || undefined
      };

      await core.persistWorkspaceMutation(saveTaskCommand(task, editingTaskId));
      setTaskForm(emptyTaskForm);
      setEditingTaskId(undefined);
    } catch (error) {
      core.setAgentStatus(error instanceof Error ? error.message : String(error));
    }
  }

  function editTask(task: WorkspaceTask) {
    setEditingTaskId(task.id);
    setTaskForm({
      title: task.title,
      status: task.status,
      priority: task.priority ?? "medium",
      projectId: task.projectId ?? "",
      opportunityId: task.opportunityId ?? "",
      contactId: task.contactId ?? "",
      blockedReason: task.blockedReason ?? "",
      sourceType: task.sourceType ?? "",
      sourceId: task.sourceId ?? "",
      dueAt: task.dueAt ?? ""
    });
  }

  function startNewTask() {
    setEditingTaskId(undefined);
    setTaskForm(emptyTaskForm);
  }

  async function updateTask(task: WorkspaceTask, patch: Partial<WorkspaceTask>) {
    try {
      await core.persistWorkspaceMutation(saveTaskCommand({ ...task, ...patch }, task.id));
    } catch (error) {
      core.setAgentStatus(error instanceof Error ? error.message : String(error));
    }
  }

  async function patchTask(taskId: string, patch: WorkspaceTaskUpdatePatch) {
    try {
      await core.persistWorkspaceMutation(patchTaskCommand(taskId, patch));
    } catch (error) {
      core.setAgentStatus(error instanceof Error ? error.message : String(error));
      throw error;
    }
  }

  return {
    taskForm,
    setTaskForm,
    editingTaskId,
    createTask,
    editTask,
    startNewTask,
    updateTask,
    patchTask
  };
}
export function useCalendarWorkflow(core: WorkspaceCore) {
  const [calendarForm, setCalendarForm] = useState(emptyCalendarForm);
  const [editingCalendarItemId, setEditingCalendarItemId] = useState<string | undefined>();

  async function createCalendarItem() {
    const title = calendarForm.title.trim();
    if (!title) return;
    try {
      const calendarItem = {
        title,
        kind: "other" as WorkspaceCalendarItem["kind"],
        startsAt: calendarForm.startsAt || new Date().toISOString(),
        endsAt: calendarForm.endsAt || (editingCalendarItemId ? "" : undefined),
        allDay: calendarForm.allDay,
        location: calendarForm.location.trim(),
        notes: calendarForm.notes.trim() || undefined,
        colorId: calendarForm.colorId,
        reminderMinutes: calendarForm.reminderMinutes ? Number(calendarForm.reminderMinutes) : undefined,
        sourceType: calendarForm.sourceType ? (calendarForm.sourceType as WorkspaceCalendarItem["sourceType"]) : undefined,
        sourceId: calendarForm.sourceId || undefined
      };

      await core.persistWorkspaceMutation(saveCalendarItemCommand(calendarItem, editingCalendarItemId));
      setCalendarForm(emptyCalendarForm);
      setEditingCalendarItemId(undefined);
    } catch (error) {
      core.setAgentStatus(error instanceof Error ? error.message : String(error));
    }
  }

  function startNewCalendarItem() {
    const start = new Date();
    start.setMinutes(0, 0, 0);
    start.setHours(Math.max(9, start.getHours()));
    setEditingCalendarItemId(undefined);
    setCalendarForm({ ...emptyCalendarForm, startsAt: start.toISOString(), endsAt: new Date(start.getTime() + 3600000).toISOString() });
  }

  function editCalendarItem(item: WorkspaceCalendarItem) {
    setEditingCalendarItemId(item.id);
    setCalendarForm({
      title: item.title,
      kind: item.kind,
      startsAt: item.startsAt,
      endsAt: item.endsAt ?? "",
      allDay: item.allDay ?? false,
      location: item.location ?? "",
      notes: item.notes ?? "",
      colorId: item.colorId ?? "",
      reminderMinutes: item.reminderMinutes == null ? "" : String(item.reminderMinutes),
      sourceType: item.sourceType ?? "",
      sourceId: item.sourceId ?? ""
    });
  }

  return {
    calendarForm,
    setCalendarForm,
    editingCalendarItemId,
    createCalendarItem,
    startNewCalendarItem,
    editCalendarItem
  };
}
export function usePlanWorkflow(core: WorkspaceCore) {
  const [planForm, setPlanForm] = useState(emptyPlanForm);
  const [editingPlanId, setEditingPlanId] = useState<string | undefined>();

  async function createPlan() {
    const title = planForm.title.trim();
    if (!title) return;
    try {
      const plan = {
        title,
        kind: "weekly_priorities" as const,
        status: planForm.status as WorkspacePlan["status"],
        goalIds: planForm.goalIds,
        summary: planForm.summary.trim(),
        outcome: planForm.outcome.trim() || undefined,
        targetAt: planForm.targetAt || undefined,
        riskSummary: planForm.riskSummary.trim() || undefined,
        blockerSummary: planForm.blockerSummary.trim() || undefined,
        opportunityId: planForm.opportunityId || undefined
      };

      await core.persistWorkspaceMutation(savePlanCommand(
        editingPlanId ? plan : { ...plan, goalIds: plan.goalIds.length > 0 ? plan.goalIds : core.loadedWorkspace?.bootstrapAnswers?.creatorProfile?.goals ?? [] },
        editingPlanId
      ));
      setPlanForm(emptyPlanForm);
      setEditingPlanId(undefined);
    } catch (error) {
      core.setAgentStatus(error instanceof Error ? error.message : String(error));
    }
  }

  function startNewPlan() {
    setEditingPlanId(undefined);
    setPlanForm(emptyPlanForm);
  }

  function editPlan(plan: WorkspacePlan) {
    setEditingPlanId(plan.id);
    setPlanForm({
      title: plan.title,
      status: plan.status,
      goalIds: plan.goalIds,
      summary: plan.summary,
      outcome: plan.outcome ?? "",
      targetAt: plan.targetAt ?? "",
      riskSummary: plan.riskSummary ?? "",
      blockerSummary: plan.blockerSummary ?? "",
      opportunityId: plan.opportunityId ?? ""
    });
  }

  return {
    planForm,
    setPlanForm,
    editingPlanId,
    createPlan,
    startNewPlan,
    editPlan
  };
}
