import { NextResponse } from "next/server";
import { isAppLocale } from "@/lib/preferences";
import { changeEmailProject, listEmailProjects, ProjectInputError, projectUuid } from "@/lib/server/project-correspondence";
import { withRouteAuth } from "@/lib/server/route-envelope";
import type { EmailProjectRevision } from "@/lib/project-correspondence";
export const maxDuration = 300;
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
function isRevision(value: unknown): value is EmailProjectRevision {
  if (typeof value !== "object" || value === null) return false;
  const { id, updatedAt } = value as Partial<EmailProjectRevision>;
  return typeof id === "string" && projectUuid.test(id) &&
    typeof updatedAt === "string" && Number.isFinite(Date.parse(updatedAt));
}
export const GET = withRouteAuth(async (user, _request, context: Context) => {
  const { id } = await context.params;
  if (!projectUuid.test(id)) return NextResponse.json({ error: "Email unavailable." }, { status: 404 });
  return NextResponse.json({ projects: await listEmailProjects(user.id, id) });
}, { fallback: { message: "Projects could not be loaded." } });
export const PATCH = withRouteAuth(async (user, request, context: Context) => {
  const { id } = await context.params;
  const input = await request.json().catch(() => null);
  if (!projectUuid.test(id) || !input || !isAppLocale(input.locale) ||
      (input.from !== null && !isRevision(input.from)) ||
      (input.to !== null && !isRevision(input.to)) ||
      input.from?.id === input.to?.id) {
    return NextResponse.json({ error: "Choose a project for this email." }, { status: 400 });
  }
  const projects = await changeEmailProject(user.id, id, {
    from: input.from, to: input.to, locale: input.locale, signal: request.signal
  });
  return NextResponse.json({ projects });
}, {
  mappers: [error => error instanceof ProjectInputError ? { status: error.status, body: { error: error.message } } : undefined],
  fallback: { message: "The project link could not be updated." }
});
