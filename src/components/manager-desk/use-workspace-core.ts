"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { mergeStartupWorkspace } from "@/lib/workspace-content";
import { useWorkspaceContent } from "./use-workspace-content";
import { useWorkspacePersistence } from "./use-workspace-persistence";
import { useTranslations } from "next-intl";
import { getCustomNoteFolders } from "@/lib/memory";
import { isWorkspaceBootstrapReady } from "@/lib/bootstrap-status";
import { loadStoredWorkspaceIfPresent, normalizeBootstrapAnswers, normalizeBootstrapStep } from "@/lib/workspace";
import { applyWorkspaceMutationResult, type WorkspaceMutationAction } from "@/lib/workspace-mutations";
import type { AgentPermission, BootstrapAnswers, BootstrapStep, Connector, Workspace, WorkspaceView } from "@/lib/types";
import { emptyBootstrapAnswers, replacementStateForWorkspace, type WorkspaceApiResponse, type WorkspaceHydrationState, type WorkspaceMutationApiResponse } from "./shared";
/**
 * Owns the workspace state bag shared by every manager-desk domain hook:
 * the workspace itself, hydration lifecycle, chat/session/note selection,
 * bootstrap answers, the cross-domain agent status channel, and the
 * persistence primitives (replaceWorkspace / persistWorkspaceMutation) that
 * every mutation handler funnels through.
 */
export function useWorkspaceCore({ userId, initialWorkspace, beforeCachedRefresh }: {
  userId: string;
  initialWorkspace: Workspace;
  beforeCachedRefresh?: (userId: string) => Promise<void> | undefined;
}) {
  const { desk } = useProductTransport();
  const tBootstrapStatus = useTranslations("bootstrap.status");
  // Starts empty on the server and the client alike, so hydration matches; the
  // startup layout effect below swaps in the cached copy before the first paint.
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [activeSessionId, setActiveSessionId] = useState(initialWorkspace.sessions[0]?.id);
  const [activeNoteId, setActiveNoteId] = useState(initialWorkspace.notes[0]?.id);
  const [newFolderName, setNewFolderName] = useState("");
  const [bootstrapAnswers, setBootstrapAnswers] = useState<BootstrapAnswers>(
    normalizeBootstrapAnswers(initialWorkspace.bootstrapAnswers ?? emptyBootstrapAnswers)
  );
  const [bootstrapStep, setBootstrapStep] = useState<BootstrapStep>(normalizeBootstrapStep(initialWorkspace.bootstrapStep));
  const [userDisplayName, setUserDisplayName] = useState("");
  const savedProfileDisplayName = useRef("");
  const [agentStatus, setAgentStatus] = useState("");
  const [agentBusy, setAgentBusy] = useState(false);
  const [workspaceView, setWorkspaceView] = useState<WorkspaceView>("agent");
  const workspaceRevision = useRef(0);
  const hydrated = useRef(false);
  const [hydrationRevision, setHydrationRevision] = useState(0);
  const [workspaceHydrationState, setWorkspaceHydrationState] = useState<WorkspaceHydrationState>("pending");

  const persistence = useWorkspacePersistence(userId);
  const content = useWorkspaceContent(userId, workspace, hydrationRevision > 0, setWorkspace);

  const replaceWorkspace = useCallback((nextWorkspace: Workspace, persist = true, contentComplete = true) => {
    if (contentComplete) content.complete();
    const next = replacementStateForWorkspace(nextWorkspace);
    if (persist) persistence.schedule(next.workspace);
    setWorkspace(next.workspace);
    setBootstrapAnswers(next.bootstrapAnswers);
    setBootstrapStep(next.bootstrapStep);
    setActiveSessionId(next.activeSessionId);
    setActiveNoteId(next.activeNoteId);
  }, [content.complete, persistence]);

  function updateWorkspaceState(updater: (current: Workspace) => Workspace) {
    workspaceRevision.current += 1;
    setWorkspace((current) => (current ? updater(current) : current));
  }

  async function patchWorkspaceSettings(settings: Record<string, unknown>, options: { replace?: boolean } = {}) {
    const response = await desk.workspace.patchSettings(settings);
    const payload = (await response.json().catch(() => ({}))) as WorkspaceApiResponse;

    if (!response.ok || !payload.workspace) {
      throw new Error(payload.error ?? "Could not update workspace settings.");
    }

    if (options.replace !== false) {
      replaceWorkspace(payload.workspace);
    }

    return payload.workspace;
  }

  async function persistWorkspaceMutation(body: WorkspaceMutationAction) {
    const response = await desk.workspace.mutate(body);
    const payload = (await response.json()) as WorkspaceMutationApiResponse;

    if (!response.ok || (!payload.appliedRefs && !payload.workspace)) {
      throw new Error(payload.error ?? "Could not update workspace.");
    }

    if (payload.workspace) {
      replaceWorkspace(payload.workspace);
      return payload;
    }

    setWorkspace((current) => {
      if (!current) return current;
      const next = applyWorkspaceMutationResult(current, body, { ...payload, appliedRefs: payload.appliedRefs ?? [] });
      persistence.schedule(next);
      return next;
    });
    return payload;
  }

  // A layout effect, so the cached workspace replaces the loading screen before
  // the browser paints it.
  useLayoutEffect(() => {
    let mounted = true;
    hydrated.current = false;
    setHydrationRevision(0);
    setWorkspaceHydrationState("pending");
    const cachedWorkspace = loadStoredWorkspaceIfPresent(initialWorkspace, userId);
    if (cachedWorkspace) {
      replaceWorkspace(cachedWorkspace, false, false);
    } else {
      setWorkspace(null);
    }
    setAgentStatus(tBootstrapStatus("loadingWorkspace"));

    const refreshWorkspace = async () => {
      if (cachedWorkspace && isWorkspaceBootstrapReady(cachedWorkspace)) {
        const priorityLoad = beforeCachedRefresh?.(userId);
        if (priorityLoad) await priorityLoad;
      }
      if (!mounted) return;
      const revision=workspaceRevision.current;
      const response = await desk.workspace.startup();
      const payload = (await response.json().catch(() => ({}))) as WorkspaceApiResponse;
      if (payload.contentDeferred && payload.ownerId !== userId) throw new Error("Could not verify the workspace owner. Please refresh.");
      if (!response.ok || !payload.workspace) {
        throw new Error(payload.error ?? "Could not load workspace.");
      }

      if (!mounted) {
        return;
      }

      if(revision===workspaceRevision.current)replaceWorkspace(payload.contentDeferred ? mergeStartupWorkspace(cachedWorkspace, payload.workspace) : payload.workspace, true, !payload.contentDeferred);
      setAgentStatus("");
      hydrated.current = true;
      setWorkspaceHydrationState("loaded");
      setHydrationRevision((value) => value + 1);
    };
    void refreshWorkspace().catch((error) => {
      if (!mounted) {
        return;
      }

      setAgentStatus(error instanceof Error ? error.message : String(error));
      setWorkspaceHydrationState("failed");
    });

    return () => {
      mounted = false;
    };
  }, [beforeCachedRefresh, initialWorkspace, replaceWorkspace, tBootstrapStatus, userId, desk.workspace]);

  useEffect(() => {
    let mounted = true;
    desk.profile.read()
      .then(async (response) => {
        if (!response.ok) return;
        const payload = (await response.json().catch(() => ({}))) as { displayName?: string };
        const displayName = typeof payload.displayName === "string" ? payload.displayName.trim() : "";
        savedProfileDisplayName.current = displayName;
        // Alpha profiles are seeded with the email address; don't prefill that as a name.
        if (mounted && displayName && !displayName.includes("@")) {
          setUserDisplayName(displayName);
        }
      })
      .catch(() => undefined);
    return () => {
      mounted = false;
    };
  }, []);

  const loadedWorkspace = workspace;
  const activeSession = loadedWorkspace?.sessions.find((session) => session.id === activeSessionId) ?? loadedWorkspace?.sessions[0];
  const activeNote = loadedWorkspace?.notes.find((note) => note.id === activeNoteId) ?? loadedWorkspace?.notes[0];
  const noteFolders = loadedWorkspace ? getCustomNoteFolders(loadedWorkspace) : [];

  function updateConnector(connectorId: string, update: Partial<Connector>) {
    updateWorkspaceState((current) => ({
      ...current,
      connectors: current.connectors.map((connector) =>
        connector.id === connectorId ? { ...connector, ...update } : connector
      )
    }));
  }

  function togglePermission(connectorId: string, permission: AgentPermission) {
    updateWorkspaceState((current) => ({
      ...current,
      connectors: current.connectors.map((connector) => {
        if (connector.id !== connectorId || connector.status === "coming_soon") {
          return connector;
        }

        const enabled = connector.enabledPermissions.includes(permission);
        return {
          ...connector,
          enabledPermissions: enabled
            ? connector.enabledPermissions.filter((item) => item !== permission)
            : [...connector.enabledPermissions, permission]
        };
      })
    }));
  }

  return {
    workspace,
    setWorkspace,
    loadedWorkspace,
    workspaceHydrationState,
    workspaceContentState: content.state,
    ensureWorkspaceContent: content.ensure,
    activeSession,
    activeNote,
    noteFolders,
    activeSessionId,
    setActiveSessionId,
    activeNoteId,
    setActiveNoteId,
    newFolderName,
    setNewFolderName,
    bootstrapAnswers,
    setBootstrapAnswers,
    bootstrapStep,
    setBootstrapStep,
    userDisplayName,
    setUserDisplayName,
    savedProfileDisplayName,
    agentStatus,
    setAgentStatus,
    agentBusy,
    setAgentBusy,
    workspaceView,
    setWorkspaceView,
    hydrated,
    hydrationRevision,
    tBootstrapStatus,
    replaceWorkspace,
    updateWorkspaceState,
    patchWorkspaceSettings,
    persistWorkspaceMutation,
    updateConnector,
    togglePermission
  };
}
export type WorkspaceCore = ReturnType<typeof useWorkspaceCore>;
