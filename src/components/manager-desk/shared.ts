import { inlineActionForSetupAction } from "@/lib/chat-setup-actions";
import { isEmailConnectorProvider } from "@/lib/email-connector-defaults";
import { workspaceWithEmailConnectionState } from "@/lib/email-workspace-state";
import type { AgentResponsePayload, AgentSession, BootstrapAnswers, ChatMessage, CreatorGoal, EmailProvider, EmailSettingsSummary, PendingEmailDraft, ProposedWorkspaceMutation, RoutedEmailMessage, Workspace } from "@/lib/types";
import { normalizeBootstrapAnswers, normalizeBootstrapStep } from "@/lib/workspace";
import { queueMutations, type WorkspaceMutationResult } from "@/lib/workspace-mutations";
import { isLocalMode } from "@/lib/local-user";
export type WorkspaceApiResponse = {
  contentDeferred?: boolean;
  ownerId?: string;
  workspace?: Workspace;
  error?: string;
};
export type WorkspaceMutationApiResponse = Partial<WorkspaceMutationResult> & {
  workspace?: Workspace;
  error?: string;
};
export type WorkspaceHydrationState = "pending" | "loaded" | "failed";
export type AgentApiResponse = AgentResponsePayload & {
  workspace?: Workspace;
  undoToken?: string;
};
export type EmailConnectorForm = {
  fromEmail: string;
  smtpUsername: string;
  smtpPassword: string;
};
export const emptyBootstrapAnswers: BootstrapAnswers = {
  creatorProfile: {
    creatorType: "",
    channels: [],
    contentOrOffer: "",
    audience: "",
    goals: [],
    customGoal: "",
    revenueModels: [],
    importantRelationships: "",
    boundariesAndPreferences: ""
  },
  tone: "",
  workflowStyle: "",
  folderPreference: "",
  agentName: "",
  agentNameCustom: "",
  voicePreset: "calm_operator",
  voiceInstructions: ""
};
export const emptyEmailForms: Record<EmailProvider, EmailConnectorForm> = {
  "qq": { fromEmail: "", smtpUsername: "", smtpPassword: "" },
  "yahoo": { fromEmail: "", smtpUsername: "", smtpPassword: "" },
  "yahoo_japan": { fromEmail: "", smtpUsername: "", smtpPassword: "" },
  "163": { fromEmail: "", smtpUsername: "", smtpPassword: "" },
  "126": { fromEmail: "", smtpUsername: "", smtpPassword: "" },
  "imap": { fromEmail: "", smtpUsername: "", smtpPassword: "" },
  gmail: {
    fromEmail: "",
    smtpUsername: "",
    smtpPassword: ""
  },
  outlook: {
    fromEmail: "",
    smtpUsername: "",
    smtpPassword: ""
  }
};
export const emptyContactForm = {
  localizedLabels: {} as Record<string,string>,
  label: "",
  email: "",
  organization: "",
  relationshipToUser: "",
  phone: "",
  location: "",
  entityType: "person" as "person" | "organization",
  status: "lead",
  notes: ""
};
export const emptyOpportunityForm = {
  title: "",
  contactId: "",
  valueLabel: "",
  deadlineAt: "",
  status: "open",
  notes: ""
};
export const emptyTaskForm = {
  title: "",
  status: "open",
  priority: "medium",
  projectId: "",
  opportunityId: "",
  contactId: "",
  blockedReason: "",
  sourceType: "",
  sourceId: "",
  dueAt: ""
};
export const emptyCalendarForm = {
  title: "",
  kind: "other",
  startsAt: "",
  endsAt: "",
  allDay: false,
  location: "",
  notes: "",
  colorId: "",
  reminderMinutes: "",
  sourceType: "",
  sourceId: ""
};
export const emptyPlanForm = {
  title: "",
  status: "planned",
  goalIds: [] as CreatorGoal[],
  summary: "",
  outcome: "",
  targetAt: "",
  riskSummary: "",
  blockerSummary: "",
  opportunityId: ""
};
export function replacementStateForWorkspace(nextWorkspace: Workspace) {
  return {
    workspace: nextWorkspace,
    bootstrapAnswers: normalizeBootstrapAnswers({ ...emptyBootstrapAnswers, ...(nextWorkspace.bootstrapAnswers ?? {}) }),
    bootstrapStep: normalizeBootstrapStep(nextWorkspace.bootstrapStep ?? (nextWorkspace.onboardingComplete ? "personalization" : "creator")),
    activeSessionId: nextWorkspace.sessions[0]?.id,
    activeNoteId: nextWorkspace.notes[0]?.id
  };
}
export function workspaceWithEmailState(
  workspace: Workspace,
  settings: EmailSettingsSummary,
  drafts: PendingEmailDraft[],
  messages: RoutedEmailMessage[] = workspace.emailMessages
): Workspace {
  return {
    ...workspaceWithEmailConnectionState(workspace, settings),
    emailDrafts: drafts,
    emailMessages: messages
  };
}
export function getConnectedEmailProvider(workspace: Pick<Workspace, "connectors">): EmailProvider | undefined {
  return workspace.connectors.find(
    (connector) =>
      isEmailConnectorProvider(connector.kind) &&
      connector.status === "connected"
  )?.kind as EmailProvider | undefined;
}
export function hasConnectedEmailConnector(workspace: Pick<Workspace, "connectors">): boolean {
  return Boolean(getConnectedEmailProvider(workspace));
}
export function isEmailSetupComplete(workspace: Pick<Workspace, "connectors" | "emailRoute">): boolean {
  if (!hasConnectedEmailConnector(workspace)) return false;
  // Gmail OAuth connectors read the inbox directly via the Gmail API; they
  // do not depend on forwarding being verified. Outlook and legacy SMTP
  // setups still need forwarding verified before the setup is complete.
  const gmailConnector = workspace.connectors.find((connector) => connector.kind === "gmail");
  if (gmailConnector?.emailAuthMethod === "oauth") {
    return true;
  }
  return workspace.emailRoute?.forwardingVerified === true;
}
/**
 * Returns true when this workspace's email flow still depends on Resend
 * forwarding. Gmail OAuth connectors read the mailbox directly via the Gmail
 * API and never configure forwarding; for them, `emailRoute.forwardingVerified`
 * is irrelevant and any UI or behavior gated on forwarding must be skipped.
 * Devs and admins should assume Gmail OAuth users do not use forwarding and
 * should consult this helper before reading `emailRoute.forwardingVerified`.
 */
export function usesMailForwarding(workspace: Pick<Workspace, "connectors">): boolean {
  // The desktop app reads every mailbox directly (OAuth or IMAP). Forwarding
  // to an inbound address is a hosted-service setup it never uses.
  if (isLocalMode()) return false;
  const gmailConnector = workspace.connectors.find((connector) => connector.kind === "gmail");
  if (gmailConnector?.emailAuthMethod === "oauth") {
    return false;
  }
  return true;
}
/**
 * Whether the workspace's mail flow is ready to use end-to-end. Gmail OAuth
 * is ready as soon as the connector is connected; SMTP/Outlook setups are
 * ready only once Resend forwarding has been verified.
 */
export function isMailSetupReady(workspace: Pick<Workspace, "connectors" | "emailRoute">): boolean {
  if (!hasConnectedEmailConnector(workspace)) return false;
  if (!usesMailForwarding(workspace)) return true;
  return workspace.emailRoute?.forwardingVerified === true;
}
export function celebrateEmailConnection(
  workspace: Workspace,
  now: Date = new Date()
): Workspace {
  if (workspace.welcomedAt) return workspace;
  if (!workspace.emailRoute?.forwardingVerified) return workspace;
  const ts = now.getTime();
  const celebration: ChatMessage = {
    id: `welcome-celebration-${ts}`,
    role: "assistant",
    body: `You're connected! Every email you receive will now appear in your Inbox with a drafted reply for your approval. Ask me anything, or just let the work roll in.`
  };
  return {
    ...workspace,
    welcomedAt: now.toISOString(),
    chatMessages: [...workspace.chatMessages, celebration]
  };
}
export function applyAgentAnswerToWorkspace(
  workspace: Workspace,
  answer: AgentResponsePayload,
  timestamp = Date.now(),
  proposedLabelId?: string
): Workspace {
  const inlineAction = inlineActionForSetupAction(answer.setupAction);
  const assistantMessage: ChatMessage = {
    id: `assistant-${timestamp}`,
    role: "assistant",
    body: answer.reply,
    citations: answer.citations,
    memoryEntryIds: answer.memoryCapture?.map((entry) => entry.entryId),
    ...(inlineAction ? { inlineAction } : {}),
    ...(answer.emailLabelProposal
      ? {
          inlineProposal: {
            labelId: proposedLabelId ?? `proposed-${timestamp}`,
            name: answer.emailLabelProposal.name,
            description: answer.emailLabelProposal.description,
            routingInstructions: answer.emailLabelProposal.routingInstructions,
            counterexamples: answer.emailLabelProposal.counterexamples,
            applicationMode: answer.emailLabelProposal.applicationMode,
            defaultPriority: answer.emailLabelProposal.defaultPriority,
            isPinned: answer.emailLabelProposal.isPinned ?? false,
            confidence: answer.emailLabelProposal.confidence,
            reason: answer.emailLabelProposal.reason
          }
        }
      : {})
  };

  return queueMutations(
    {
      ...workspace,
      chatMessages: [...workspace.chatMessages, assistantMessage]
    },
    answer.proposedMutations
  );
}
export function describeMutation(mutation: ProposedWorkspaceMutation) {
  if (mutation.kind === "create_folder") {
    return `${mutation.path}: ${mutation.role}`;
  }

  if (mutation.kind === "create_note") {
    return `${mutation.title} in ${mutation.folderPath}`;
  }

  if (mutation.kind === "create_contact") {
    return `${mutation.contact.label} (${mutation.contact.kind})`;
  }

  if (mutation.kind === "update_contact") {
    return `Update contact ${mutation.contactId}`;
  }

  if (mutation.kind === "create_opportunity") {
    return `${mutation.opportunity.title} (${mutation.opportunity.status})`;
  }

  if (mutation.kind === "update_opportunity") {
    return `Update opportunity ${mutation.opportunityId}`;
  }

  if (mutation.kind === "create_task") {
    return `${mutation.task.title} (${mutation.task.status})`;
  }

  if (mutation.kind === "update_task") {
    return `Update task ${mutation.taskId}`;
  }

  if (mutation.kind === "create_calendar_item") {
    return `${mutation.calendarItem.title} at ${mutation.calendarItem.startsAt}`;
  }

  if (mutation.kind === "update_calendar_item") {
    return `Update calendar item ${mutation.calendarItemId}`;
  }

  if (mutation.kind === "create_plan") {
    return `${mutation.plan.title} (${mutation.plan.status})`;
  }

  if (mutation.kind === "update_plan") {
    return `Update plan ${mutation.planId}`;
  }

  if (mutation.kind === "update_note") {
    return `Update note ${mutation.noteId}`;
  }

  if (mutation.kind === "create_affiliation") {
    return `Link person to organization${mutation.affiliation.title ? ` as ${mutation.affiliation.title}` : ""}`;
  }

  if (mutation.kind === "update_affiliation") {
    return `Update organization affiliation ${mutation.affiliationId}`;
  }

  if (mutation.kind === "add_contact_tag") return `Add relationship tag: ${mutation.contactTag.tagLabel}`;
  return `${mutation.title}: ${mutation.detail}`;
}
export function ensureContinuousChatSession(
  sessions: AgentSession[],
  patch: { lastRotatedAt?: string; messageCount?: number; doctorWarnings?: string[] }
): AgentSession[] {
  const existing = sessions.find((s) => s.kind === "continuous_chat");
  if (existing) {
    return sessions.map((s) =>
      s.id === existing.id ? { ...s, ...patch } : s
    );
  }
  const id = `continuous-chat-${Date.now()}`;
  const now = new Date().toISOString();
  return [
    {
      id,
      kind: "continuous_chat",
      title: "Continuous conversation",
      description: "Lossless, ongoing chat with Alba.",
      status: "monitoring",
      items: [],
      updatedAt: now,
      ...patch
    },
    ...sessions
  ];
}
