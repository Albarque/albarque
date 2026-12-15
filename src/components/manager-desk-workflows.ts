"use client";
import type { Workspace } from "@/lib/types";
import { useWorkspaceCore } from "./manager-desk/use-workspace-core";
import { useEmailWorkflow } from "./manager-desk/use-email-workflow";
import { useChatSessionWorkflow } from "./manager-desk/use-chat-session-workflow";
import { useAgentWorkflow } from "./manager-desk/use-agent-workflow";
import { useBootstrapWorkflow } from "./manager-desk/use-bootstrap-workflow";
import { useFolderWorkflow } from "./manager-desk/use-folder-workflow";
import { useCalendarWorkflow, useContactWorkflow, useOpportunityWorkflow, usePlanWorkflow, useTaskWorkflow } from "./manager-desk/use-record-form-workflows";
import { useApprovalsWorkflow } from "./manager-desk/use-approvals-workflow";
export type { GenerateDraftResult, WorkspaceView } from "@/lib/types";
export { applyAgentAnswerToWorkspace, celebrateEmailConnection, emptyBootstrapAnswers, getConnectedEmailProvider, hasConnectedEmailConnector, isEmailSetupComplete, isMailSetupReady, replacementStateForWorkspace, usesMailForwarding, workspaceWithEmailState } from "./manager-desk/shared";
/**
 * Thin composition over the per-domain manager-desk hooks in
 * ./manager-desk/. Returns the same aggregate shape it always has, so
 * consumers (manager-desk.tsx, ManagerWorkspaceProvider) are unaffected.
 * Hook call order matters: core's hydration/profile effects run first, then
 * the email hydration refresh, then the chat-session state poll — matching
 * the historical effect ordering of the monolithic hook.
 */
export function useManagerDeskWorkflows({ userId, initialWorkspace, beforeCachedRefresh }: {
  userId: string;
  initialWorkspace: Workspace;
  beforeCachedRefresh?: (userId: string) => Promise<void> | undefined;
}) {
  const core = useWorkspaceCore({ userId, initialWorkspace, beforeCachedRefresh });
  const email = useEmailWorkflow(core, userId);
  const chatSession = useChatSessionWorkflow(core);
  const agent = useAgentWorkflow(core);
  const bootstrap = useBootstrapWorkflow(core, agent);
  const folder = useFolderWorkflow(core);
  const contacts = useContactWorkflow(core);
  const opportunities = useOpportunityWorkflow(core);
  const tasks = useTaskWorkflow(core);
  const calendar = useCalendarWorkflow(core);
  const plans = usePlanWorkflow(core);
  const approvals = useApprovalsWorkflow(core, agent);

  return {
    workspace: core.workspace,
    loadedWorkspace: core.loadedWorkspace,
    workspaceHydrationState: core.workspaceHydrationState,
    workspaceContentState: core.workspaceContentState,
    ensureWorkspaceContent: core.ensureWorkspaceContent,
    activeSession: core.activeSession,
    activeNote: core.activeNote,
    noteFolders: core.noteFolders,
    activeSessionId: core.activeSessionId,
    setActiveSessionId: core.setActiveSessionId,
    setActiveNoteId: core.setActiveNoteId,
    newFolderName: core.newFolderName,
    setNewFolderName: core.setNewFolderName,
    bootstrapAnswers: core.bootstrapAnswers,
    setBootstrapAnswers: core.setBootstrapAnswers,
    bootstrapStep: core.bootstrapStep,
    setBootstrapStep: core.setBootstrapStep,
    userDisplayName: core.userDisplayName,
    setUserDisplayName: core.setUserDisplayName,
    agentStatus: core.agentStatus,
    agentBusy: core.agentBusy,
    emailStatus: email.emailStatus,
    emailBusy: email.emailBusy,
    emailRefreshing: email.emailRefreshing,
    emailForwardingConfirmation: email.emailForwardingConfirmation,
    emailSummaryBusy: email.emailSummaryBusy,
    emailSummaryReport: email.emailSummaryReport,
    emailSummaryReports: email.emailSummaryReports,
    emailForms: email.emailForms,
    workspaceView: core.workspaceView,
    setWorkspaceView: core.setWorkspaceView,
    contactForm: contacts.contactForm,
    setContactForm: contacts.setContactForm,
    opportunityForm: opportunities.opportunityForm,
    setOpportunityForm: opportunities.setOpportunityForm,
    taskForm: tasks.taskForm,
    setTaskForm: tasks.setTaskForm,
    revisionDrafts: approvals.revisionDrafts,
    setRevisionDrafts: approvals.setRevisionDrafts,
    calendarForm: calendar.calendarForm,
    setCalendarForm: calendar.setCalendarForm,
    planForm: plans.planForm,
    setPlanForm: plans.setPlanForm,
    editingContactId: contacts.editingContactId,
    editingOpportunityId: opportunities.editingOpportunityId,
    editingTaskId: tasks.editingTaskId,
    editingCalendarItemId: calendar.editingCalendarItemId,
    editingPlanId: plans.editingPlanId,
    patchWorkspaceSettings: core.patchWorkspaceSettings,
    updateWorkspaceState: core.updateWorkspaceState,
    persistWorkspaceMutation: core.persistWorkspaceMutation,
    setAgentStatus: core.setAgentStatus,
    updateConnector: core.updateConnector,
    togglePermission: core.togglePermission,
    refreshEmailState: email.refreshEmailState,
    refreshEmailSetupState: email.refreshEmailSetupState,
    refreshForwardingConfirmation: email.refreshForwardingConfirmation,
    generateEmailSummaryReport: email.generateEmailSummaryReport,
    updateEmailForm: email.updateEmailForm,
    saveEmailConnector: email.saveEmailConnector,
    disconnectEmailConnector: email.disconnectEmailConnector,
    rotateVerificationToken: email.rotateVerificationToken,
    sendForwardingVerification: email.sendForwardingVerification,
    rotateChatSession: chatSession.rotateChatSession,
    loadChatSessionState: chatSession.loadChatSessionState,
    updatePendingEmailDraft: email.updatePendingEmailDraft,
    updatePendingEmailDraftReplyMode: email.updatePendingEmailDraftReplyMode,
    savePendingEmailDraft: email.savePendingEmailDraft,
    rejectPendingEmailDraft: email.rejectPendingEmailDraft,
    sendPendingEmailDraft: email.sendPendingEmailDraft,
    updateEmailMessageTriage: email.updateEmailMessageTriage,
    generateDraftForEmailMessage: email.generateDraftForEmailMessage,
    handleInlineMemoryAction: agent.handleInlineMemoryAction,
    handleInlineProposalAction: agent.handleInlineProposalAction,
    completeBootstrap: bootstrap.completeBootstrap,
    useBasicSetup: bootstrap.useBasicSetup,
    addFolder: folder.addFolder,
    createContact: contacts.createContact,
    createOpportunity: opportunities.createOpportunity,
    createTask: tasks.createTask,
    createCalendarItem: calendar.createCalendarItem,
    createPlan: plans.createPlan,
    startNewTask: tasks.startNewTask,
    startNewPlan: plans.startNewPlan,
    updateTask: tasks.updateTask,
    patchTask: tasks.patchTask,
    startNewCalendarItem: calendar.startNewCalendarItem,
    editContact: contacts.editContact,
    cancelContactEdit: contacts.cancelContactEdit,
    editOpportunity: opportunities.editOpportunity,
    editTask: tasks.editTask,
    editCalendarItem: calendar.editCalendarItem,
    editPlan: plans.editPlan,
    approveMutation: approvals.approveMutation,
    rejectMutation: approvals.rejectMutation,
    reviseMutation: approvals.reviseMutation,
    updateNoteTrust: approvals.updateNoteTrust
  };
}
