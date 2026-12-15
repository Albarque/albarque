"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import { usePreferences } from "@/lib/hooks/usePreferences";
import type { CanonicalMemoryEntry, EmailLabelProposalResult, EmailLabelSummary, Workspace } from "@/lib/types";
import { type AgentApiResponse } from "./shared";
import type { WorkspaceCore } from "./use-workspace-core";
/**
 * Owns the agent conversation domain: the /api/agent round-trip (callAgent),
 * the chat form submission (handleAsk), email-label proposal persistence,
 * and the inline chat-message actions (label proposals, memory captures).
 * callAgent is also consumed by the bootstrap and approvals workflows.
 */
export function useAgentWorkflow(core: WorkspaceCore) {
  const { desk } = useProductTransport();
  const { effectiveLocale } = usePreferences();
  const {
    loadedWorkspace,
    bootstrapAnswers,
    bootstrapStep,
    activeSessionId,
    agentBusy,
    setAgentBusy,
    setAgentStatus,
    replaceWorkspace,
    setWorkspace,
    updateWorkspaceState
  } = core;

  async function callAgent(userMessage: string, mode: "chat" | "bootstrap_profile" | "propose_email_label") {
    if (!loadedWorkspace) {
      throw new Error("Workspace is not loaded.");
    }

    const snapshot: Workspace = {
      ...loadedWorkspace,
      bootstrapAnswers: mode === "bootstrap_profile" ? bootstrapAnswers : loadedWorkspace.bootstrapAnswers,
      bootstrapStep
    };

    const response = await desk.agent.run({
        mode,
        userMessage,
        clientTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        activeSessionId,
        workspaceSnapshot: snapshot,
        bootstrapAnswers: snapshot.bootstrapAnswers,
        locale: effectiveLocale,
        emailTriageLabels: mode === "propose_email_label" ? await loadActiveEmailLabelsForProposal() : undefined
      });

    const payload = (await response.json().catch(() => ({}))) as AgentApiResponse;

    // Error responses from the agent endpoint contain only { error }. Treating
    // one as an AgentApiResponse used to pass undefined mutations to the local
    // workspace reducer, which crashed the entire client instead of showing a
    // recoverable request error.
    if (!response.ok) {
      throw new Error(payload.error ?? `Agent request failed (${response.status}).`);
    }

    if (
      typeof payload.reply !== "string" ||
      !Array.isArray(payload.citations) ||
      !Array.isArray(payload.proposedMutations)
    ) {
      throw new Error("Alba returned an invalid response. Please try again.");
    }

    return payload;
  }

  async function persistProposedLabel(
    proposal: EmailLabelProposalResult
  ): Promise<{ id: string; proposal: EmailLabelProposalResult } | null> {
    try {
      const response = await desk.labels.propose({
          name: proposal.name,
          definition: proposal.routingInstructions || proposal.description
        });
      const payload = (await response.json().catch(() => ({}))) as { label?: { id: string; name: string } };
      if (!response.ok || !payload.label) {
        return null;
      }
      return {
        id: payload.label.id,
        proposal: {
          ...proposal,
          name: payload.label.name
        }
      };
    } catch {
      return null;
    }
  }

  function handleInlineProposalAction(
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
  ) {
    const message = loadedWorkspace?.chatMessages.find((entry) => entry.id === messageId);
    if (!message?.inlineProposal) return;

    const { labelId } = message.inlineProposal;
    setAgentBusy(true);
    desk.labels.decideProposal(labelId, action, action === "approve" ? edits ?? {} : {})
      .then(async (response) => {
        const payload = (await response.json().catch(() => ({}))) as { label?: { id: string; name: string; status: string }; error?: string };
        if (!response.ok || !payload.label) {
          setAgentStatus(payload.error ?? `Could not ${action} category proposal.`);
          return;
        }
        updateWorkspaceState((current) => ({
          ...current,
          chatMessages: current.chatMessages.map((entry) =>
            entry.id === messageId ? { ...entry, inlineProposal: undefined } : entry
          )
        }));
        setAgentStatus(action === "approve" ? `Category "${payload.label.name}" is active.` : `Category "${payload.label.name}" archived.`);
      })
      .catch(() => setAgentStatus(`Could not ${action} category proposal.`))
      .finally(() => setAgentBusy(false));
  }

  async function handleInlineMemoryAction(
    entryId: string,
    patch: Partial<Pick<CanonicalMemoryEntry, "bodyMd" | "section" | "status">>
  ) {
    setAgentBusy(true);
    setAgentStatus("");
    try {
      const response = await desk.memoryEntry.patch(entryId, patch);
      const payload = (await response.json().catch(() => ({}))) as { entry?: CanonicalMemoryEntry; error?: string };
      if (!response.ok || !payload.entry) {
        throw new Error(payload.error ?? "Could not update memory.");
      }
      updateWorkspaceState((current) => ({
        ...current,
        canonicalMemoryEntries: (current.canonicalMemoryEntries ?? []).map((entry) =>
          entry.id === entryId ? payload.entry! : entry
        )
      }));
    } catch (error) {
      setAgentStatus(error instanceof Error ? error.message : "Could not update memory.");
    } finally {
      setAgentBusy(false);
    }
  }

  function detectAgentMode(message: string): "chat" | "propose_email_label" {
    const lower = message.toLowerCase();
    const creationPhrases = [
      "create a category",
      "add a category",
      "new category",
      "make a category",
      "category for",
      "label for",
      "smart label for"
    ];
    if (creationPhrases.some((phrase) => lower.includes(phrase))) {
      return "propose_email_label";
    }
    return "chat";
  }

  async function loadActiveEmailLabelsForProposal(): Promise<EmailLabelSummary[]> {
    try {
      const response = await desk.labels.listActive();
      const payload = (await response.json().catch(() => ({}))) as { labels?: EmailLabelSummary[] };
      return payload.labels ?? [];
    } catch {
      return [];
    }
  }

  return {
    callAgent,
    handleInlineMemoryAction,
    handleInlineProposalAction
  };
}
export type AgentWorkflow = ReturnType<typeof useAgentWorkflow>;
