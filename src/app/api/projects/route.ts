import { isAppLocale } from "@/lib/preferences";
import { NextResponse } from "next/server";
import { listProjects, listProjectSummaries } from "@/lib/server/workspace-domain-store";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { saveCorrespondenceProject, ProjectInputError, projectUuid } from "@/lib/server/project-correspondence";
import { PROJECT_EMAIL_LIMIT } from "@/lib/project-correspondence";
export const maxDuration = 300;
export const runtime = "nodejs";
export const GET = withRouteAuth(async (user, request) => {
  const summaries = new URL(request.url).searchParams.get("summary") === "1";
  return NextResponse.json({ projects: await (summaries ? listProjectSummaries(user.id) : listProjects(user.id)) });
});
export const POST = withRouteAuth(async (user, request) => {
  const input = await request.json().catch(() => null);
  if (!input || typeof input.id !== "string" || !projectUuid.test(input.id) ||
      typeof input.title !== "string" || !input.title.trim() || input.title.length > 120 ||
      typeof input.description !== "string" || !input.description.trim() || input.description.length > 1600 ||
      !Array.isArray(input.ids) || (input.manual === true ? input.ids.length !== 0 : !input.ids.length) || input.ids.length > PROJECT_EMAIL_LIMIT ||
      input.ids.some((id: unknown) => typeof id !== "string" || !projectUuid.test(id)) ||
      !isAppLocale(input.locale)) {
    return NextResponse.json({ error: "Enter a project name and description. To link mail, select at least one reviewed email." }, { status: 400 });
  }
  return NextResponse.json(await saveCorrespondenceProject(user.id, {
    id: input.id, title: input.title.trim(), description: input.description.trim(),
    ids: [...new Set<string>(input.ids)], locale: input.locale, signal: request.signal
  }), { status: 201 });
}, {
  mappers: [error => error instanceof ProjectInputError ? { status: error.status, body: { error: error.message } } : undefined],
  fallback: { message: "Project could not be saved. Try again." }
});
