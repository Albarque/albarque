import { normalizePersonalProfile } from "./manual-personal-profile";
import { workspaceStorageKeyForUser } from "./auth";
import type { BootstrapAnswers, BootstrapStep, CreatorGoal, RevenueModel, Workspace } from "./types";
export const workspaceStorageKey = "albarque.workspace.v1";
export function loadStoredWorkspaceIfPresent(fallback: Workspace, userId?: string): Workspace | null {
  if (typeof window === "undefined") {
    return null;
  }

  try {
    const stored = window.localStorage.getItem(userId ? workspaceStorageKeyForUser(userId) : workspaceStorageKey);
    if (!stored) {
      return null;
    }

    const parsed = JSON.parse(stored) as Workspace;
    return {
      ...fallback,
      ...parsed,
      bootstrapAnswers: parsed.bootstrapAnswers ? normalizeBootstrapAnswers(parsed.bootstrapAnswers) : parsed.bootstrapAnswers,
      bootstrapStep: normalizeBootstrapStep(parsed.bootstrapStep ?? (parsed.onboardingComplete ? "personalization" : "creator")),
      identityNoteId: parsed.identityNoteId,
      soulNoteId: parsed.soulNoteId,
      agentsNoteId: parsed.agentsNoteId ?? parsed.agentSkillNoteId,
      pendingMutations: parsed.pendingMutations ?? [],
      emailDrafts: parsed.emailDrafts ?? [],
      emailRoute: parsed.emailRoute,
      contacts: parsed.contacts ?? [],
      opportunities: parsed.opportunities ?? [],
      tasks: parsed.tasks ?? [],
      calendarItems: parsed.calendarItems ?? [],
      plans: parsed.plans ?? [],
      settingsOpen: parsed.settingsOpen ?? false,
      onboardingTodos: parsed.onboardingTodos ?? fallback.onboardingTodos
    };
  } catch {
    return null;
  }
}
export function saveStoredWorkspace(workspace: Workspace, userId?: string) {
  if (typeof window === "undefined") {
    return;
  }

  window.localStorage.setItem(userId ? workspaceStorageKeyForUser(userId) : workspaceStorageKey, JSON.stringify(workspace));
}
export function normalizeBootstrapAnswers(answers: BootstrapAnswers): BootstrapAnswers {
  if (answers.personalProfile !== undefined) answers = { ...answers, personalProfile: normalizePersonalProfile(answers.personalProfile) };
  if (answers.creatorProfile) {
    return answers;
  }

  const goals = goalsFromLegacySponsorGoal(answers.sponsorGoals);
  const revenueModels = revenueModelsFromLegacySponsorGoal(answers.sponsorGoals);

  return {
    ...answers,
    creatorProfile: {
      creatorType: answers.influencerType ?? "",
      channels: splitLegacyList(answers.platforms),
      contentOrOffer: answers.contentTypes ?? "",
      audience: answers.audience ?? "",
      goals,
      customGoal: answers.sponsorGoals,
      revenueModels,
      importantRelationships: answers.brandCategories ?? "",
      boundariesAndPreferences: answers.dealPreferences ?? ""
    }
  };
}
function splitLegacyList(value?: string): string[] {
  return (value ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}
function goalsFromLegacySponsorGoal(value?: string): CreatorGoal[] {
  return value?.trim() ? ["manage_partnerships"] : [];
}
function revenueModelsFromLegacySponsorGoal(value?: string): RevenueModel[] {
  return value?.trim() ? ["partnerships"] : [];
}
export function normalizeBootstrapStep(step?: string): BootstrapStep {
  if (step === "workflow" || step === "folders") {
    return "personalization";
  }

  if (step === "goals") {
    return "personalization";
  }

  return step === "personalization" ? step : "creator";
}
