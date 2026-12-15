import { isAppLocale, type AppLocale } from "@/lib/preferences";
import type { ProjectContext } from "@/lib/project-workspace";
import { createSupabaseAdmin } from "./supabase-admin";
import { ProjectInputError, projectUuid } from "./project-correspondence";
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
export function readOverviewContext(value: unknown): ProjectContext | null {
  if (!record(value) || !["your_turn", "waiting", "no_open_step", "needs_review"].includes(String(value.state)) || typeof value.status !== "string" || value.status.length > 400 || !(value.nextStep === null || typeof value.nextStep === "string" && value.nextStep.length <= 300)) return null;
  const reviewedMailThrough = typeof value.reviewedMailThrough === "string" && Number.isFinite(Date.parse(value.reviewedMailThrough))
    ? new Date(value.reviewedMailThrough).toISOString() : undefined;
  return { state: value.state as ProjectContext["state"], status: value.status, nextStep: value.nextStep as string | null,
    sourceId: typeof value.sourceId === "string" ? value.sourceId : "", ...(reviewedMailThrough ? { reviewedMailThrough } : {}) };
}
export function parseProjectWorkspaceChange(input: unknown) {
  if (!record(input) || typeof input.expectedUpdatedAt !== "string" || !Number.isFinite(Date.parse(input.expectedUpdatedAt))) throw new ProjectInputError("Invalid project revision.");
  const action = input.action;
  if (!["create", "edit", "done", "reopen", "archive", "restore", "delete", "overview", "draft", "refresh"].includes(String(action))) throw new ProjectInputError("Invalid project action.");
  if (action === "overview") {
    if (typeof input.description !== "string" || input.description.length > 4000 || !readOverviewContext(input.context) || typeof input.manualStatus !== "boolean") throw new ProjectInputError("Invalid overview.");
  } else if (action !== "draft" && action !== "refresh") {
    if (action !== "create" && (typeof input.id !== "string" || !projectUuid.test(input.id) || typeof input.expectedObjectiveUpdatedAt !== "string" || !Number.isFinite(Date.parse(input.expectedObjectiveUpdatedAt)))) throw new ProjectInputError("Invalid objective revision.");
    if (action === "create" || action === "edit") {
      if (typeof input.title !== "string" || !input.title.trim() || input.title.length > 160 || typeof input.details !== "string" || input.details.length > 2000 || !(input.dueAt === null || typeof input.dueAt === "string" && Number.isFinite(Date.parse(input.dueAt)))) throw new ProjectInputError("Invalid objective.");
    }
  }
  // Only the server may publish an AI refresh; user context enters through overview.
  const change = action === "overview" ? { action, description: input.description, context: readOverviewContext(input.context), manualStatus: input.manualStatus }
    : action === "draft" ? { action, reviewRecentMail: input.reviewRecentMail === true }
    : { action, id: input.id, title: input.title, details: input.details, dueAt: input.dueAt, expectedObjectiveUpdatedAt: input.expectedObjectiveUpdatedAt };
  return { expected: input.expectedUpdatedAt, change, locale: isAppLocale(input.locale) ? input.locale : "en" as AppLocale };
}
export async function editProjectWorkspace(userId: string, projectId: string, input: unknown) {
  const { change, expected, locale } = parseProjectWorkspaceChange(input);
  const db = createSupabaseAdmin();
  if (change.action === "draft" || change.action === "refresh") throw new ProjectInputError("Edit the project overview manually.");
  const { data, error } = await db.rpc("om_edit_project_workspace", { p_user: userId, p_project: projectId, p_expected: expected, p_change: change });
  if (error || !data) throw new ProjectInputError("Project changed. Refresh before saving again.", 409);
  return { saved: true };
}
export async function refreshProjectOverview(userId: string, projectId: string, locale: AppLocale) { throw new Error("ASSISTANT_UNAVAILABLE"); }
