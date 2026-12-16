"use client";
import { useBrowserState, useInputsChanged } from "@/lib/use-render-inputs";
import { ManagerChatRunsProvider } from "./use-manager-chat-runs";
import { applyChatWorkspaceChanges } from "@/lib/chat-workspace-changes";
import { clearMailboxCacheForUser } from "@/lib/mailbox-cache";
import { useLayoutEffect, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import dynamic from "next/dynamic";
import { PrimarySurfaceLoading } from "./PrimarySurfaceLoading";
import { guideProgressKey } from "@/components/product-guide/protocol";
import { resolveBootstrapAgentName } from "@/components/manager-desk/bootstrap-identity";
import { emptyBootstrapAnswers, getConnectedEmailProvider, isEmailSetupComplete, usesMailForwarding, useManagerDeskWorkflows } from "@/components/manager-desk-workflows";
import type { EmailSetupWizardStep } from "@/components/email-setup-wizard";
import { LOCALE_STORAGE_KEY, isLocalePreference, resolveLocale, type LocalePreference } from "@/lib/preferences";
import { detectProviderFromEmail } from "@/lib/email-provider-detection";
import { getOnboardingTodos, isConnectEmailTodo } from "@/lib/onboarding-defaults";
import { useSetupGuideVisibility } from "@/components/use-setup-guide-visibility";
import { isWorkspaceBootstrapReady } from "@/lib/bootstrap-status";
import type { BootstrapAnswers, ChatMessage, EmailProvider, OnboardingTodoItem, Workspace } from "@/lib/types";
import { DraftProgressProvider } from "./DraftProgress";
import { AssistantIdentityProvider } from "../primitives/assistant-identity";
import { WorkspaceEmailSendProvider } from "./WorkspaceEmailSendProvider";
import { clearClientResourceCacheForUser } from "@/lib/client-resource-cache";
import { clearInboxCacheForUser } from "./inbox-cache";
import { startInboxPreferences, waitForInboxFirstPage } from "./inbox/inbox-startup";
import { loadInboxRouteSurface } from "./primary-surface-loaders";
import { ProductTransportProvider } from "@/lib/product-transport/context";
import { createHttpTransport } from "@/lib/product-transport/http";
import type { ProductTransport } from "@/lib/product-transport/types";
const BootstrapScreen = dynamic(() => import("@/components/manager-desk/bootstrap").then(module => module.BootstrapScreen), { loading: PrimarySurfaceLoading });
const AnimatedIntroduction = dynamic(() => import("@/components/manager-desk/animated-introduction").then(module => module.AnimatedIntroduction), { loading: PrimarySurfaceLoading });
const BootstrapConnections = dynamic(() => import("@/components/manager-desk/bootstrap-connections").then(module => module.BootstrapConnections), { loading: PrimarySurfaceLoading });
const EmailSetupWizard = dynamic(() => import("@/components/email-setup-wizard").then(module => module.EmailSetupWizard), { loading: PrimarySurfaceLoading });
type WorkflowState = ReturnType<typeof useManagerDeskWorkflows>;
export type ManagerWorkspaceValue = Omit<WorkflowState, "workspace" | "loadedWorkspace" | "workspaceHydrationState" | "workspaceContentState" | "ensureWorkspaceContent"> & {
  workspaceContentState?: WorkflowState["workspaceContentState"];
  ensureWorkspaceContent?: WorkflowState["ensureWorkspaceContent"];
  workHelpRequest?: { id: string; prompt: string };
  setWorkHelpRequest: (request: { id: string; prompt: string } | undefined) => void;
  authEmail?: string;
  userId: string;
  workspace: Workspace;
  loadedWorkspace: Workspace;
  assistantName: string;
  checklistCollapsed: boolean;
  effectiveOnboardingTodos: OnboardingTodoItem[];
  showSetupGuideGlow: boolean;
  signOut: () => Promise<void>;
  openEmailWizard: (provider?: EmailProvider) => void;
  closeEmailWizard: () => void;
  handleChecklistCollapse: () => void;
  handleChecklistReopen: () => void;
  showConnectionStep: () => void;
  showIntroduction?: () => void;
  handleChecklistItemClick: (item: OnboardingTodoItem) => void;
  handleInlineMessageAction: (message: ChatMessage) => void;
  handleInlineProposalAction: (
    messageId: string,
    action: "approve" | "reject",
    edits?: Partial<{
      name: string;
      description: string;
      routingInstructions: string;
      counterexamples: string;
      applicationMode: "auto" | "suggest" | "manual";
      defaultPriority: "high" | "medium" | "low" | null;
      isPinned: boolean;
      applyToRecent: boolean;
    }>
  ) => void;
  updateAgentPersonalization: (field: keyof BootstrapAnswers, value: string) => void;
};
export const ManagerWorkspaceContext = createContext<ManagerWorkspaceValue | null>(null);
const LOCALE_COOKIE = "NEXT_LOCALE";
function setLocaleCookie(next: LocalePreference) {
  if (typeof document === "undefined") return;
  const effective = next === "auto" ? "en" : next;
  const value = next === "auto" ? "" : effective;
  const maxAge = next === "auto" ? 0 : 60 * 60 * 24 * 365;
  const expires = next === "auto" ? "Thu, 01 Jan 1970 00:00:00 GMT" : undefined;
  const parts = [`${LOCALE_COOKIE}=${encodeURIComponent(value)}`, "path=/", `max-age=${maxAge}`];
  if (expires) parts.push(`expires=${expires}`);
  if (typeof location !== "undefined" && location.protocol === "https:") {
    parts.push("secure");
  }
  document.cookie = parts.join("; ");
}
function readStoredLocalePreference(): LocalePreference {
  if (typeof window === "undefined") return "auto";
  const raw = window.localStorage.getItem(LOCALE_STORAGE_KEY);
  return isLocalePreference(raw) ? raw : "auto";
}
export function ManagerWorkspaceProvider({
  authEmail,
  children,
  initialWorkspace,
  signOut,
  transport,
  userId
}: {
  authEmail?: string;
  children: ReactNode;
  initialWorkspace: Workspace;
  signOut: () => Promise<void>;
  /** How surfaces reach the product. Production talks to its routes; Guidance and tests supply the in-memory adapter. */
  transport?: ProductTransport;
  userId: string;
}) {
  const productTransport = useMemo(() => transport ?? createHttpTransport(userId), [transport, userId]);
  const [workHelpRequest, setWorkHelpRequest] = useState<{ id: string; prompt: string }>();
  useEffect(() => {
    if (!/^\/(?:en\/|zh-CN\/)?inbox\/?$/.test(window.location.pathname)) return;
    const cancelPreferences = startInboxPreferences(productTransport, userId, new URLSearchParams(window.location.search));
    void loadInboxRouteSurface().catch(() => undefined);
    return cancelPreferences;
  }, [productTransport, userId]);

  const workflows = useManagerDeskWorkflows({ userId, initialWorkspace, beforeCachedRefresh: waitForInboxFirstPage });
  const tOnboarding = useTranslations();
  const tOnboardingFn = useCallback(
    (key: string, vars?: Record<string, string | number>) => tOnboarding(key, vars),
    [tOnboarding]
  );
  const {
    agentBusy,
    agentStatus,
    bootstrapAnswers,
    bootstrapStep,
    completeBootstrap,
    emailBusy,
    emailForwardingConfirmation,
    emailRefreshing,
    emailStatus,
    loadedWorkspace,
    workspaceHydrationState,
    patchWorkspaceSettings,
    refreshEmailSetupState,
    saveEmailConnector,
    sendForwardingVerification,
    setAgentStatus,
    setBootstrapAnswers,
    setBootstrapStep,
    updateEmailForm,
    updateWorkspaceState,
    useBasicSetup: applyBasicSetup,
    userDisplayName,
    setUserDisplayName,
    handleInlineProposalAction
  } = workflows;

  const connectionStepKey = "om-onboarding-connections:" + userId;
  const readStep = () => {
    try { return window.sessionStorage.getItem(connectionStepKey) === "open"; } catch { return false; }
  };
  const [connectionStepOpen, setConnectionStepOpen] = useBrowserState(false, readStep);
  const [introductionOwner, setIntroductionOwner] = useState<string | null>(null);
  const [bootstrapStepSaving, setBootstrapStepSaving] = useState(false);
  const introductionCheckedOwner = useRef<string | null>(null);
  const activeOwner = useRef(userId);
  useLayoutEffect(() => { activeOwner.current = userId; });
  useEffect(() => {
    // Local cached onboarding state must not reopen a guide already skipped on the server.
    if (workspaceHydrationState !== "loaded" || !loadedWorkspace?.onboardingComplete || introductionCheckedOwner.current === userId) return;
    introductionCheckedOwner.current = userId;
    let connecting = false;
    try { connecting = window.sessionStorage.getItem(connectionStepKey) === "open"; } catch { /* Optional session continuity. */ }
    if (loadedWorkspace.bootstrapAnswers?.introductionStatus === "pending" && !connecting) setIntroductionOwner(userId);
  }, [workspaceHydrationState, loadedWorkspace?.onboardingComplete, loadedWorkspace?.bootstrapAnswers?.introductionStatus, connectionStepKey, userId]);

  async function finishIntroduction(status: "completed" | "skipped") {
    const answers = { ...(loadedWorkspace?.bootstrapAnswers ?? bootstrapAnswers), introductionStatus: status };
    await patchWorkspaceSettings({ bootstrapAnswers: answers }, { replace: false });
    if (activeOwner.current !== userId) return;
    setBootstrapAnswers(answers);
    updateWorkspaceState(current => ({ ...current, bootstrapAnswers: answers }));
    setIntroductionOwner(null);
  }

  async function saveBootstrapStep(step: typeof bootstrapStep) {
    if (bootstrapStepSaving) return;
    setBootstrapStepSaving(true);
    try {
      await patchWorkspaceSettings({ bootstrapAnswers, bootstrapStep: step }, { replace: false });
      if (activeOwner.current === userId) setBootstrapStep(step);
    } catch { if (activeOwner.current === userId) setAgentStatus(tOnboarding("bootstrap.personal.saveFailed")); }
    finally { if (activeOwner.current === userId) setBootstrapStepSaving(false); }
  }
  if (useInputsChanged(connectionStepKey)) { setConnectionStepOpen(readStep()); }

  function showConnectionStep() {
    setConnectionStepOpen(true);
    try {
      window.sessionStorage.setItem(connectionStepKey, "open");
    } catch {
      // The step still opens when session storage is unavailable.
    }
  }

  function finishConnectionStep() {
    setConnectionStepOpen(false);
    if (loadedWorkspace?.bootstrapAnswers?.introductionStatus === "pending") setIntroductionOwner(userId);
    try {
      window.sessionStorage.removeItem(connectionStepKey);
    } catch {
      // The step still closes when session storage is unavailable.
    }
  }

  const [emailWizardOpen, setEmailWizardOpen] = useState(false);
  const [emailWizardMounted, setEmailWizardMounted] = useState(false);
  const [emailWizardProvider, setEmailWizardProvider] = useState<EmailProvider | undefined>();
  const [emailWizardInitialStep, setEmailWizardInitialStep] = useState<EmailSetupWizardStep>(0);
  const [showSetupGuideGlow, setShowSetupGuideGlow] = useState(false);
  const glowFiredRef = useRef(false);
  const glowTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const localeSyncedRef = useRef(false);
  const interfaceLocale = useLocale();

  const signOutWithCacheClear = useCallback(async () => {
    clearClientResourceCacheForUser(userId);
    clearInboxCacheForUser(userId);
    clearMailboxCacheForUser(userId);
    await signOut();
  }, [signOut, userId]);

  useEffect(() => () => {
    clearClientResourceCacheForUser(userId);
    clearInboxCacheForUser(userId);
    clearMailboxCacheForUser(userId);
  }, [userId]);

  useEffect(() => {
    return () => {
      if (glowTimerRef.current) {
        clearTimeout(glowTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!loadedWorkspace || localeSyncedRef.current) return;
    const dbPreference = loadedWorkspace.localePreference;
    localeSyncedRef.current = true;
    if (!isLocalePreference(dbPreference) || readStoredLocalePreference() === dbPreference) return;
    window.localStorage.setItem(LOCALE_STORAGE_KEY, dbPreference);
    setLocaleCookie(dbPreference);
    if (resolveLocale(dbPreference) !== interfaceLocale) window.location.reload();
  }, [loadedWorkspace, interfaceLocale]);

  useEffect(() => {
    if (!emailWizardOpen || !loadedWorkspace?.emailRoute) {
      return;
    }
    if (!usesMailForwarding(loadedWorkspace) || loadedWorkspace.emailRoute.forwardingVerified) {
      return;
    }

    const interval = setInterval(() => {
      void refreshEmailSetupState();
    }, 5000);

    return () => clearInterval(interval);
    // loadedWorkspace is captured via the dependency array below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [emailWizardOpen, loadedWorkspace?.emailRoute, refreshEmailSetupState]);

  const effectiveOnboardingTodos = useMemo<OnboardingTodoItem[]>(() => {
    if (!loadedWorkspace) {
      return [];
    }

    const emailSetupComplete = isEmailSetupComplete(loadedWorkspace);
    const defaultsByKind = new Map(
      getOnboardingTodos(tOnboardingFn).map((todo) => [todo.kind, todo])
    );

    return loadedWorkspace.onboardingTodos.map((todo) => {
      if (!isConnectEmailTodo(todo)) {
        return todo;
      }
      const defaults = defaultsByKind.get("connect_email");
      return {
        ...todo,
        kind: "connect_email" as const,
        label: defaults?.label ?? todo.label,
        description: defaults?.description ?? todo.description,
        done: emailSetupComplete
      };
    });
  }, [loadedWorkspace, tOnboardingFn]);
  const bootstrapReady = loadedWorkspace ? isWorkspaceBootstrapReady(loadedWorkspace) : false;
  const {
    checklistCollapsed,
    collapseSetupGuide,
    reopenSetupGuide
  } = useSetupGuideVisibility({
    enabled: bootstrapReady,
    items: effectiveOnboardingTodos,
    userId
  });

  function openEmailWizard(provider?: EmailProvider) {
    const connectedProvider = loadedWorkspace ? getConnectedEmailProvider(loadedWorkspace) : undefined;
    const nextProvider = provider ?? connectedProvider ?? detectProviderFromEmail(authEmail) ?? "gmail";
    setEmailWizardProvider(nextProvider);
    setEmailWizardInitialStep(loadedWorkspace && connectedProvider ? 3 : 0);
    setEmailWizardMounted(true);
    setEmailWizardOpen(true);
  }

  function closeEmailWizard() {
    setEmailWizardOpen(false);
    setEmailWizardInitialStep(0);
  }

  function handleChecklistCollapse() {
    collapseSetupGuide();
    if (glowFiredRef.current) return;
    glowFiredRef.current = true;
    setShowSetupGuideGlow(true);
    if (glowTimerRef.current) {
      clearTimeout(glowTimerRef.current);
    }
    glowTimerRef.current = setTimeout(() => setShowSetupGuideGlow(false), 6000);
  }

  function handleChecklistReopen() {
    reopenSetupGuide();
    setShowSetupGuideGlow(false);
  }

  function handleChecklistItemClick(item: OnboardingTodoItem) {
    if (!isConnectEmailTodo(item)) {
      return;
    }

    const provider = detectProviderFromEmail(authEmail) ?? "gmail";
    openEmailWizard(provider);
  }

  function handleInlineMessageAction(message: ChatMessage) {
    if (message.inlineAction?.provider) {
      openEmailWizard(message.inlineAction.provider);
    }
  }

  function updateAgentPersonalization(field: keyof BootstrapAnswers, value: string) {
    if (!loadedWorkspace) {
      return;
    }

    setBootstrapAnswers((current) => ({ ...current, [field]: value }));
    updateWorkspaceState((current) => ({
      ...current,
      bootstrapAnswers: { ...(current.bootstrapAnswers ?? emptyBootstrapAnswers), [field]: value }
    }));
    void patchWorkspaceSettings({
      bootstrapAnswers: { ...(loadedWorkspace.bootstrapAnswers ?? emptyBootstrapAnswers), [field]: value }
    }).catch((error) => setAgentStatus(error instanceof Error ? error.message : String(error)));
  }

  if (
    workspaceHydrationState === "failed" ||
    !loadedWorkspace ||
    (!bootstrapReady && workspaceHydrationState !== "loaded")
  ) {
    return (
      <main className="auth-shell">
        <section className="auth-card">
          <p className="quiet">{agentStatus || tOnboarding("bootstrap.status.loadingWorkspace")}</p>
        </section>
      </main>
    );
  }

  if (!bootstrapReady) {
    return (
      <main className="auth-shell">
        <section className="auth-card">
          <h1>Albarque</h1>
          <p>{tOnboarding("manualSetup.description")}</p>
          {agentStatus && <p role="status">{agentStatus}</p>}
          <button className="primary-button" type="button" disabled={agentBusy || bootstrapStepSaving}
            onClick={() => void applyBasicSetup()}>{tOnboarding("manualSetup.open")}</button>
        </section>
      </main>
    );
  }

  const value: ManagerWorkspaceValue = {
    ...workflows,
    workHelpRequest,
    setWorkHelpRequest,
    authEmail,
    userId,
    workspace: loadedWorkspace,
    loadedWorkspace,
    assistantName: resolveBootstrapAgentName(loadedWorkspace.bootstrapAnswers),
    checklistCollapsed,
    effectiveOnboardingTodos,
    showSetupGuideGlow,
    signOut: signOutWithCacheClear,
    openEmailWizard,
    closeEmailWizard,
    handleChecklistCollapse,
    handleChecklistReopen,
    showConnectionStep,
    showIntroduction: () => {
      try { window.localStorage.removeItem(guideProgressKey(userId)); } catch { /* Replay still opens. */ }
      setIntroductionOwner(userId);
    },
    handleChecklistItemClick,
    handleInlineMessageAction,
    handleInlineProposalAction,
    updateAgentPersonalization
  };

  return (
    <ManagerWorkspaceContext.Provider value={value}>
      <ProductTransportProvider transport={productTransport}>
      <AssistantIdentityProvider name={value.assistantName}>
      {connectionStepOpen ? (
        <BootstrapConnections
          emailConnected={isEmailSetupComplete(loadedWorkspace)}
          onConnectEmail={() => openEmailWizard()}
          onContinue={finishConnectionStep}
        />
      ) : introductionOwner === userId ? (
        <AnimatedIntroduction key={userId} assistantName={value.assistantName} userId={userId} onFinish={finishIntroduction} />
      ) : (
        <WorkspaceEmailSendProvider key={userId} userId={userId}>
          <ManagerChatRunsProvider key={userId} onWorkspaceChanges={changes => {
            updateWorkspaceState(current => applyChatWorkspaceChanges(current, changes));
            // Fetch originals through the normal scoped loader. Receipts contain IDs only.
            if (changes.noteIds?.length) void workflows.ensureWorkspaceContent(true).catch(() => undefined);
          }}><DraftProgressProvider userId={userId}>{children}</DraftProgressProvider></ManagerChatRunsProvider>
        </WorkspaceEmailSendProvider>
      )}
      {emailWizardMounted && <EmailSetupWizard
        authEmail={authEmail}
        busy={emailBusy}
        connectorAuthMethod={
          (loadedWorkspace.connectors.find((connector) => connector.kind === emailWizardProvider)?.emailAuthMethod) ??
          (emailWizardProvider ? "smtp" : undefined)
        }
        forwardingConfirmation={emailForwardingConfirmation}
        initialProvider={emailWizardProvider}
        initialStep={emailWizardInitialStep}
        open={emailWizardOpen}
        refreshing={emailRefreshing}
        route={loadedWorkspace.emailRoute}
        status={emailStatus}
        onClose={closeEmailWizard}
        onRefreshForwardingConfirmation={refreshEmailSetupState}
        onSave={(provider, fromEmail, appPassword) => {
          updateEmailForm(provider, "fromEmail", fromEmail);
          updateEmailForm(provider, "smtpUsername", fromEmail);
          updateEmailForm(provider, "smtpPassword", appPassword);
          void saveEmailConnector(provider, {
            fromEmail,
            smtpUsername: fromEmail,
            smtpPassword: appPassword
          });
        }}
        onSendTestEmail={sendForwardingVerification}
      />}
      </AssistantIdentityProvider>
      </ProductTransportProvider>
    </ManagerWorkspaceContext.Provider>
  );
}
export function useManagerWorkspace() {
  const context = useContext(ManagerWorkspaceContext);
  if (!context) {
    throw new Error("useManagerWorkspace must be used inside ManagerWorkspaceProvider");
  }
  return context;
}
export function useOptionalManagerWorkspace() {
  return useContext(ManagerWorkspaceContext);
}
