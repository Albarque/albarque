"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import { isEmailConnectorProvider } from "@/lib/email-connector-defaults";
import { invalidateMailboxCaches } from "@/lib/mailbox-cache";
import { isConfirmedDraftSend, needsDraftSendConfirmation, readDraftSendOutcome, sendDraftWithOutcome } from "@/lib/draft-send-outcome";
import { onceEmailSendSettled } from "@/lib/email-send-events";
import { useCallback, useEffect, useRef, useState } from "react";
import { useOptionalToast } from "@/components/primitives/Toast";
import { savedDraftHolds, type DraftRecipientUpdate, type DraftSendContext } from "@/lib/email-draft-recipients";
import { normalizeEmailAppPassword } from "@/lib/email-app-password";
import type { EmailForwardingConfirmationSummary, EmailProvider, EmailSettingsSummary, EmailSummaryReport, EmailTriagePatch, GenerateDraftResult, PendingEmailDraft, RoutedEmailMessage } from "@/lib/types";
import { emptyEmailForms, workspaceWithEmailState, usesMailForwarding, type EmailConnectorForm } from "./shared";
import type { WorkspaceCore } from "./use-workspace-core";
/**
 * Owns the email domain: connector settings/forms, forwarding verification,
 * summary reports, pending drafts, message triage, and reply drafting.
 * Reads/writes workspace email slices through the core's updateWorkspaceState.
 */
export function useEmailWorkflow(core: WorkspaceCore, userId: string) {
  const { desk } = useProductTransport();
  const { mailDrafts } = useProductTransport();
  const { updateWorkspaceState } = core;
  const { toast } = useOptionalToast();
  function notifyEmail(body: string, tone: "success" | "error" = "error") {
    setEmailStatus("");
    toast({ tone, body, durationMs: tone === "success" ? 4000 : 6000 });
  }
  const sendScope = useRef({
    userId,
    active: true,
    pendingChecks: new Set<string>(),
    inFlight: new Set<string>(),
    queued: new Set<() => void>(),
  });
  useEffect(() => {
    if (sendScope.current.userId !== userId) {
      sendScope.current = { userId, active: true, pendingChecks: new Set(), inFlight: new Set(), queued: new Set() };
    }
    const scope = sendScope.current;
    scope.active = true;
    return () => {
      scope.active = false;
      for (const stop of scope.queued) stop();
      scope.queued.clear();
    };
  }, [userId]);
  const savedDraftVersions = useRef<Record<string, string>>({});
  const [emailStatus, setEmailStatus] = useState("");
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailRefreshing, setEmailRefreshing] = useState(false);
  const [emailForwardingConfirmation, setEmailForwardingConfirmation] = useState<EmailForwardingConfirmationSummary | null>(null);
  const [emailSummaryBusy, setEmailSummaryBusy] = useState(false);
  const [emailSummaryReport, setEmailSummaryReport] = useState<EmailSummaryReport | null>(null);
  const [emailSummaryReports, setEmailSummaryReports] = useState<EmailSummaryReport[]>([]);
  const [emailForms, setEmailForms] = useState<Record<EmailProvider, EmailConnectorForm>>(emptyEmailForms);

  useEffect(() => {
    if (core.hydrationRevision <= 0 || !core.hydrated.current || !core.workspace?.onboardingComplete) return;
    const controller = new AbortController();
    const draftsAtStart = core.workspace.emailDrafts;
    // Core connector state is already hydrated. Inbox owns message pages and
    // retired summary history has no startup consumer. Keep drafts for send guards.
    void desk.emailSetup.drafts.list({ signal: controller.signal }).then(async response => {
      const payload = await response.json() as { drafts?: PendingEmailDraft[] };
      if (response.ok && payload.drafts && !controller.signal.aborted) {
        updateWorkspaceState(current => current.emailDrafts === draftsAtStart ? { ...current, emailDrafts: payload.drafts! } : current);
      }
    }).catch(() => undefined);
    const needsConnectorRepair = !core.workspace.connectors.some(connector => isEmailConnectorProvider(connector.kind) && (connector.status === "connected" || connector.status === "needs_review"));
    if (needsConnectorRepair) {
      void desk.emailSetup.connectors.list({ signal: controller.signal }).then(async response => {
        const settings = await response.json() as EmailSettingsSummary;
        if (response.ok && !controller.signal.aborted) updateWorkspaceState(current => workspaceWithEmailState(current, settings, current.emailDrafts, current.emailMessages));
      }).catch(() => undefined);
    }
    if (needsConnectorRepair || (usesMailForwarding(core.workspace) && core.workspace.emailRoute && !core.workspace.emailRoute.forwardingVerified)) {
      void desk.emailSetup.forwardingConfirmation({ signal: controller.signal }).then(async response => {
        const payload = await response.json() as { confirmation?: EmailForwardingConfirmationSummary | null };
        if (response.ok && !controller.signal.aborted) setEmailForwardingConfirmation(payload.confirmation ?? null);
      }).catch(() => undefined);
    }
    return () => controller.abort();
    // Mutation handlers retain the explicit full refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [core.hydrationRevision, core.hydrated, core.workspace?.onboardingComplete, userId]);

  const fetchForwardingConfirmation = useCallback(async () => {
    const response = await desk.emailSetup.forwardingConfirmation();
    const payload = (await response.json()) as {
      confirmation?: EmailForwardingConfirmationSummary | null;
      error?: string;
    };

    if (!response.ok) {
      throw new Error(payload.error ?? "Could not check Gmail forwarding confirmation.");
    }

    return payload.confirmation ?? null;
  }, [desk.emailSetup]);

  async function refreshEmailState() {
    try {
      const [settingsResponse, draftsResponse, messagesResponse, summariesResponse] = await Promise.all([
        desk.emailSetup.connectors.list(),
        desk.emailSetup.drafts.list(),
        desk.emailSetup.messages.list(),
        desk.emailSetup.summaries.list()
      ]);
      const settings = (await settingsResponse.json()) as EmailSettingsSummary;
      const drafts = (await draftsResponse.json()) as { drafts?: PendingEmailDraft[]; error?: string; setupRequired?: boolean };
      const messages = (await messagesResponse.json()) as { messages?: RoutedEmailMessage[]; error?: string; setupRequired?: boolean };
      const summaries = (await summariesResponse.json()) as {
        latest?: EmailSummaryReport | null;
        reports?: EmailSummaryReport[];
        error?: string;
        setupRequired?: boolean;
      };

      updateWorkspaceState((current) => workspaceWithEmailState(
        current,
        settings,
        drafts.drafts ?? current.emailDrafts,
        messages.messages ?? current.emailMessages
      ));
      setEmailSummaryReport(summaries.latest ?? null);
      setEmailSummaryReports(summaries.reports ?? []);

      if (settings.setupRequired || drafts.setupRequired || messages.setupRequired || summaries.setupRequired) {
        setEmailStatus(settings.error ?? drafts.error ?? messages.error ?? summaries.error ?? "Email connector environment is not configured.");
      } else {
        setEmailStatus("");
      }
      void refreshForwardingConfirmation();
    } catch {
      setEmailStatus("Email APIs are unavailable. Check the dev server and email environment variables.");
    }
  }

  const refreshForwardingConfirmation = useCallback(async () => {
    setEmailRefreshing(true);

    try {
      const confirmation = await fetchForwardingConfirmation();
      setEmailForwardingConfirmation(confirmation);
      if (confirmation) {
        setEmailStatus("Gmail forwarding confirmation received!");
      }
      // Don't clear status on empty result — let the wizard's stable UI handle the waiting state
    } catch (error) {
      setEmailForwardingConfirmation(null);
      setEmailStatus(error instanceof Error ? error.message : "Could not check forwarding confirmation.");
    } finally {
      setEmailRefreshing(false);
    }
  }, [fetchForwardingConfirmation]);

  const refreshEmailSetupState = useCallback(async () => {
    setEmailRefreshing(true);

    try {
      const [settingsResponse, confirmation] = await Promise.all([
        desk.emailSetup.connectors.list(),
        fetchForwardingConfirmation()
      ]);
      const settings = (await settingsResponse.json()) as EmailSettingsSummary;

      if (!settingsResponse.ok) {
        throw new Error(settings.error ?? "Could not load email connector settings.");
      }

      updateWorkspaceState((current) => workspaceWithEmailState(current, settings, current.emailDrafts));
      setEmailForwardingConfirmation(confirmation);

      if (settings.setupRequired) {
        setEmailStatus(settings.error ?? "Email connector environment is not configured.");
      } else if (confirmation) {
        setEmailStatus("Gmail forwarding confirmation received!");
      } else {
        setEmailStatus("");
      }
    } catch (error) {
      setEmailForwardingConfirmation(null);
      setEmailStatus(error instanceof Error ? error.message : "Could not refresh email setup state.");
    } finally {
      setEmailRefreshing(false);
    }
  }, [desk, fetchForwardingConfirmation, updateWorkspaceState]);

  async function generateEmailSummaryReport() {
    setEmailSummaryBusy(true);
    setEmailStatus("Generating email summary...");

    try {
      const response = await desk.emailSetup.summaries.generate();
      const payload = (await response.json()) as { report?: EmailSummaryReport; error?: string };

      if (!response.ok || !payload.report) {
        throw new Error(payload.error ?? "Could not generate email summary.");
      }

      setEmailSummaryReport(payload.report);
      setEmailSummaryReports((current) => [payload.report as EmailSummaryReport, ...current.filter((report) => report.id !== payload.report?.id)].slice(0, 6));
      setEmailStatus("Email summary generated.");
    } catch (error) {
      setEmailStatus(error instanceof Error ? error.message : String(error));
    } finally {
      setEmailSummaryBusy(false);
    }
  }

  function updateEmailForm(provider: EmailProvider, field: keyof EmailConnectorForm, value: string) {
    const nextValue = field === "smtpPassword" ? normalizeEmailAppPassword(value) : value;
    setEmailForms((current) => ({
      ...current,
      [provider]: {
        ...current[provider],
        [field]: nextValue
      }
    }));
  }

  async function saveEmailConnector(provider: EmailProvider, overrides: Partial<EmailConnectorForm> = {}) {
    const form = {
      ...emailForms[provider],
      ...overrides,
      smtpPassword: normalizeEmailAppPassword(overrides.smtpPassword ?? emailForms[provider].smtpPassword)
    };
    setEmailBusy(true);
    setEmailStatus(`Verifying ${provider} SMTP credentials...`);

    try {
      const response = await desk.emailSetup.connectors.save({
          provider,
          fromEmail: form.fromEmail,
          smtpUsername: form.smtpUsername,
          smtpPassword: form.smtpPassword
        });
      const settings = (await response.json()) as EmailSettingsSummary;

      if (!response.ok) {
        throw new Error(settings.error ?? `Could not connect ${provider}.`);
      }

      updateWorkspaceState((current) => ({
        ...workspaceWithEmailState(current, settings, current.emailDrafts)
      }));
      setEmailForms((current) => ({
        ...current,
        [provider]: { ...current[provider], smtpPassword: "" }
      }));
      setEmailStatus(`${provider} SMTP is connected.`);
      await refreshEmailState();
    } catch (error) {
      setEmailStatus(error instanceof Error ? error.message : String(error));
    } finally {
      setEmailBusy(false);
    }
  }

  async function disconnectEmailConnector(provider: EmailProvider) {
    setEmailBusy(true);

    try {
      const response = await desk.emailSetup.connectors.remove(provider);

      if (!response.ok) {
        const payload = (await response.json()) as { error?: string };
        throw new Error(payload.error ?? `Could not disconnect ${provider}.`);
      }

      updateWorkspaceState((current) => ({
        ...current,
        connectors: current.connectors.map((connector) =>
          connector.kind === provider ? { ...connector, status: "not_connected" } : connector
        )
      }));
      setEmailStatus(`${provider} SMTP disconnected.`);
      await refreshEmailState();
    } catch (error) {
      setEmailStatus(error instanceof Error ? error.message : String(error));
    } finally {
      setEmailBusy(false);
    }
  }

  async function rotateVerificationToken() {
    setEmailBusy(true);

    try {
      const response = await desk.emailSetup.verification.start();
      const payload = (await response.json()) as { route?: EmailSettingsSummary["route"]; error?: string };

      if (!response.ok || !payload.route) {
        throw new Error(payload.error ?? "Could not rotate forwarding verification token.");
      }

      updateWorkspaceState((current) => ({ ...current, emailRoute: payload.route }));
      setEmailStatus("Forwarding verification token rotated.");
    } catch (error) {
      setEmailStatus(error instanceof Error ? error.message : String(error));
    } finally {
      setEmailBusy(false);
    }
  }

  async function sendForwardingVerification() {
    setEmailBusy(true);
    setEmailStatus("Sending forwarding verification email...");

    try {
      const response = await desk.emailSetup.verification.sendEmail();
      const payload = (await response.json()) as { route?: EmailSettingsSummary["route"]; error?: string };

      if (!response.ok || !payload.route) {
        throw new Error(payload.error ?? "Could not send forwarding verification email.");
      }

      updateWorkspaceState((current) => ({ ...current, emailRoute: payload.route }));
      setEmailStatus("Test email sent. Seeing it in Gmail is expected; Albarque will finish once it receives the forwarded copy.");
    } catch (error) {
      setEmailStatus(error instanceof Error ? error.message : String(error));
    } finally {
      setEmailBusy(false);
    }
  }

  async function updatePendingEmailDraft(draftId: string, suggestedReply: string) {
    updateWorkspaceState((current) => ({
      ...current,
      emailDrafts: current.emailDrafts.map((draft) => (draft.id === draftId ? { ...draft, suggestedReply } : draft)),
      emailMessages: current.emailMessages.map((message) => {
        const drafts = message.drafts?.length ? message.drafts : message.draft ? [message.draft] : [];
        return drafts.some((draft) => draft.id === draftId)
          ? { ...message, drafts: drafts.map((draft) => draft.id === draftId ? { ...draft, suggestedReply } : draft), draft: undefined }
          : message;
      })
    }));
  }

  async function updatePendingEmailDraftReplyMode(draftId: string, replyMode: PendingEmailDraft["replyMode"]) {
    if (!replyMode) return;
    updateWorkspaceState((current) => ({
      ...current,
      emailDrafts: current.emailDrafts.map((draft) => (draft.id === draftId ? { ...draft, replyMode } : draft)),
      emailMessages: current.emailMessages.map((message) => {
        const drafts = message.drafts?.length ? message.drafts : message.draft ? [message.draft] : [];
        return drafts.some((draft) => draft.id === draftId)
          ? { ...message, drafts: drafts.map((draft) => draft.id === draftId ? { ...draft, replyMode } : draft), draft: undefined }
          : message;
      })
    }));

    const response = await desk.emailSetup.drafts.patch(draftId, { replyMode });

    if (!response.ok) {
      const payload = (await response.json()) as { error?: string };
      notifyEmail(payload.error ?? "Could not update draft recipients.");
      await refreshEmailState();
      return;
    }

    invalidateMailboxCaches();
    notifyEmail(replyMode === "reply_all" ? "Draft will reply all." : "Draft will reply only to the sender.", "success");
  }

  /** What a save of the draft writes: its text and recipients, at the version the caller expects. */
  function pendingDraftPatch(currentDraft: PendingEmailDraft | undefined, suggestedReply: string, recipients?: DraftRecipientUpdate) {
    return { suggestedReply, ...(currentDraft?.updatedAt ? { expectedUpdatedAt: currentDraft.updatedAt } : {}), ...recipients };
  }

  async function savePendingEmailDraft(draftId: string, suggestedReply: string, recipients?: DraftRecipientUpdate): Promise<boolean> {
    const currentDraft = core.loadedWorkspace?.emailDrafts.find(item => item.id === draftId) ?? core.loadedWorkspace?.emailMessages.flatMap(message => message.drafts?.length ? message.drafts : message.draft ? [message.draft] : []).find(item => item.id === draftId);
    try {
      const response = await desk.emailSetup.drafts.patch(draftId, pendingDraftPatch(currentDraft, suggestedReply, recipients));

      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        notifyEmail(payload.error ?? "Could not save draft.");
        return false;
      }

      const payload = await response.json().catch(() => ({})) as { draft?: PendingEmailDraft };
      if (!payload.draft?.updatedAt) { notifyEmail("Could not confirm saved draft version."); return false; }
      if (payload.draft?.updatedAt) {
        savedDraftVersions.current[draftId] = payload.draft.updatedAt;
        updateWorkspaceState(current => ({ ...current, emailDrafts: current.emailDrafts.map(item => item.id === draftId ? payload.draft! : item), emailMessages: current.emailMessages.map(message => ({ ...message, ...(message.draft?.id === draftId ? {draft:payload.draft} : {}), ...(message.drafts?.some(item => item.id === draftId) ? {drafts:message.drafts.map(item => item.id === draftId ? payload.draft! : item)} : {}) })) }));
      }
      invalidateMailboxCaches();
      notifyEmail("Draft saved.", "success");
      return true;
    } catch (error) {
      notifyEmail(error instanceof Error ? error.message : "Could not save draft.");
      return false;
    }
  }

  async function rejectPendingEmailDraft(draftId: string): Promise<boolean> {
    try {
      const response = await desk.emailSetup.drafts.patch(draftId, { state: "rejected" });

      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        notifyEmail(payload.error ?? "Could not reject draft.");
        return false;
      }

      updateWorkspaceState((current) => ({
        ...current,
        emailDrafts: current.emailDrafts.filter((draft) => draft.id !== draftId),
        emailMessages: current.emailMessages.map((message) => {
          const drafts = message.drafts?.length ? message.drafts : message.draft ? [message.draft] : [];
          return drafts.some((draft) => draft.id === draftId)
            ? { ...message, drafts: drafts.filter((draft) => draft.id !== draftId), draft: undefined }
            : message;
        })
      }));
      invalidateMailboxCaches();
      notifyEmail("Draft discarded.", "success");
      return true;
    } catch (error) {
      notifyEmail(error instanceof Error ? error.message : "Could not reject draft.");
      return false;
    }
  }

  function removeDraftFromState(draftId: string) {
    updateWorkspaceState((current) => ({
      ...current,
      emailDrafts: current.emailDrafts.filter((item) => item.id !== draftId),
      emailMessages: current.emailMessages.map((message) => {
        const drafts = message.drafts?.length ? message.drafts : message.draft ? [message.draft] : [];
        return drafts.some((draft) => draft.id === draftId)
          ? { ...message, drafts: drafts.filter((draft) => draft.id !== draftId), draft: undefined }
          : message;
      })
    }));
  }

  /**
   * Sends a pending draft. A caller that has just saved the draft passes it as
   * `context.savedDraft`; when it already holds what this send would save, at the
   * version the send expects, the draft is sent as saved instead of saved again.
   */
  async function sendPendingEmailDraft(draftId: string, recipients?: DraftRecipientUpdate, context?: DraftSendContext): Promise<boolean> {
    const draft = core.loadedWorkspace?.emailDrafts.find((item) => item.id === draftId) ??
      core.loadedWorkspace?.emailMessages.flatMap((message) => message.drafts?.length ? message.drafts : message.draft ? [message.draft] : []).find((item) => item.id === draftId);

    const scope = sendScope.current;
    if (!scope.active || scope.userId !== userId || scope.inFlight.has(draftId)) return false;
    scope.inFlight.add(draftId);
    try {
      if (scope.pendingChecks.has(draftId) || (draft && needsDraftSendConfirmation(draft))) {
        const latest = await readDraftSendOutcome(draftId, mailDrafts.getEmailDraftSnapshot, userId).catch(() => null);
        if (!scope.active) return false;
        if (!latest || needsDraftSendConfirmation(latest)) {
          notifyEmail("Send result pending confirmation. Check Sent in the original mailbox.");
          return false;
        }
        scope.pendingChecks.delete(draftId);
        if (!isConfirmedDraftSend(latest)) {
          await refreshEmailState();
          notifyEmail("Review the saved draft before sending again.");
          return false;
        }
      } else {
        if (!draft && recipients?.suggestedReply === undefined) {
          notifyEmail("Draft unavailable. Refresh and review before sending.");
          return false;
        }
        const suggestedReply = recipients?.suggestedReply ?? draft!.suggestedReply;
        const savedDraft = context?.savedDraft?.id === draftId ? context.savedDraft : undefined;
        if (savedDraft && savedDraftHolds(savedDraft, pendingDraftPatch(draft, suggestedReply, recipients))) {
          savedDraftVersions.current[draftId] = savedDraft.updatedAt;
        } else {
          const saved = await savePendingEmailDraft(draftId, suggestedReply, recipients);
          if (!saved || !scope.active) return false;
        }

        const expectedUpdatedAt = savedDraftVersions.current[draftId];
        const outcome = await sendDraftWithOutcome(mailDrafts,
          draftId,
          mailDrafts.getEmailDraftSnapshot,
          userId,
          "Could not send draft.",
          expectedUpdatedAt ? { expectedUpdatedAt } : {},
          { resolveWhenQueued: true },
        );
        if (!scope.active) return false;
        if (outcome.kind === "receipt" && outcome.receipt?.queuedSend && !outcome.receipt.sentAt) {
          // Queued with an undo window. The send-safety provider shows Undo and
          // reports the outcome; the saved draft stays in state `draft` meanwhile.
          const stop = onceEmailSendSettled(draftId, send => {
            scope.queued.delete(stop);
            if (!scope.active) return;
            // Undo, failure and an unknown outcome all bring the saved draft back.
            if (send.state !== "completed") void refreshEmailState();
          });
          scope.queued.add(stop);
          removeDraftFromState(draftId);
          invalidateMailboxCaches();
          return true;
        }
        if (outcome.kind === "unconfirmed") {
          if (needsDraftSendConfirmation(outcome.draft)) {
            scope.pendingChecks.add(draftId);
          }
          notifyEmail(outcome.error instanceof Error ? outcome.error.message : "Could not send draft.");
          await refreshEmailState();
          return false;
        }
      }

      removeDraftFromState(draftId);
      invalidateMailboxCaches();
      notifyEmail("Email sent.", "success");
      return true;
    } finally {
      scope.inFlight.delete(draftId);
    }
  }

  async function updateEmailMessageTriage(
    messageId: string,
    update: EmailTriagePatch
  ) {
    const response = await desk.emailSetup.messages.patchTriage(messageId, update);
    const payload = (await response.json()) as { message?: RoutedEmailMessage; error?: string };

    if (!response.ok || !payload.message) {
      throw new Error(payload.error ?? "Could not update email triage.");
    }

    const saved = payload.message;
    updateWorkspaceState((current) => ({
      ...current,
      emailMessages: current.emailMessages.map((message) => {
        if (message.id !== messageId) return message;
        // A category save returns the selected email's triage. A reader that
        // projects a different conversation head must retain that status.
        if (!update.expectedConversationHeadId && message.conversationHeadId && message.conversationHeadId !== message.id) {
          const { labels, suggestedLabels, dismissedLabels } = saved.triage;
          return { ...message, triage: { ...message.triage, labels, suggestedLabels, dismissedLabels } };
        }
        return { ...message, triage: saved.triage };
      })
    }));
    return saved;
  }

  async function generateDraftForEmailMessage(
    messageId: string,
    instructions = "",
    signal?: AbortSignal,
    revision?: { currentDraft: string; feedback: string; expectedUpdatedAt?: string }
  ): Promise<GenerateDraftResult> {
    setEmailStatus("");
    const response = await desk.emailSetup.messages.generateDraft(messageId, {
        instructions,
        ...(revision
          ? {
              currentDraft: revision.currentDraft,
              revisionFeedback: revision.feedback,
              expectedUpdatedAt: revision.expectedUpdatedAt
            }
          : {})
      }, signal ? { signal } : undefined);
    const payload = (await response.json()) as {
      draft?: PendingEmailDraft;
      error?: string;
      retryable?: boolean;
      setupRequired?: boolean;
    };

    if (response.ok && payload.draft) {
      invalidateMailboxCaches();
      updateWorkspaceState((current) => ({
        ...current,
        emailDrafts: [
          payload.draft as PendingEmailDraft,
          ...current.emailDrafts.filter((draft) => draft.id !== payload.draft?.id)
        ],
        emailMessages: current.emailMessages.map((message) =>
          message.id === messageId ? { ...message, draft: payload.draft as PendingEmailDraft } : message
        )
      }));
      notifyEmail("Reply draft ready.", "success");
      return { ok: true, draft: payload.draft };
    }

    if (response.status === 503 && payload.retryable) {
      notifyEmail(payload.error ?? "Alba is unavailable. Retry or write your own reply.");
      return { ok: false, reason: "unavailable", message: payload.error ?? "Alba is unavailable." };
    }

    notifyEmail(payload.error ?? "Could not draft reply.");
    return { ok: false, reason: "error", message: payload.error ?? "Could not draft reply." };
  }

  return {
    emailStatus,
    emailBusy,
    emailRefreshing,
    emailForwardingConfirmation,
    emailSummaryBusy,
    emailSummaryReport,
    emailSummaryReports,
    emailForms,
    refreshEmailState,
    refreshEmailSetupState,
    refreshForwardingConfirmation,
    generateEmailSummaryReport,
    updateEmailForm,
    saveEmailConnector,
    disconnectEmailConnector,
    rotateVerificationToken,
    sendForwardingVerification,
    updatePendingEmailDraft,
    updatePendingEmailDraftReplyMode,
    savePendingEmailDraft,
    rejectPendingEmailDraft,
    sendPendingEmailDraft,
    updateEmailMessageTriage,
    generateDraftForEmailMessage
  };
}
