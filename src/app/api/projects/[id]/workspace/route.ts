import { after, NextResponse } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { editProjectWorkspace, parseProjectWorkspaceChange, refreshProjectOverview } from "@/lib/server/project-workspace";
import { ProjectInputError, projectUuid } from "@/lib/server/project-correspondence";
export const runtime = "nodejs";
export const maxDuration = 120;
export const POST = withRouteAuth(async (user, request, context: { params: Promise<{ id: string }> }) => {
  const { id } = await context.params;
  if (!projectUuid.test(id)) throw new ProjectInputError("Project not found.", 404);
  const input = await request.json().catch(() => null);
  const parsed = parseProjectWorkspaceChange(input);
  const result = await editProjectWorkspace(user.id, id, input);
  if (!["draft", "refresh", "overview"].includes(String(parsed.change.action))) after(() => refreshProjectOverview(user.id, id, parsed.locale));
  return NextResponse.json(result);
}, { mappers: [(error: unknown) => error instanceof ProjectInputError ? { status: error.status, body: { error: error.message } } : undefined], fallback: { status: 503, message: "Project changes could not be saved. Try again." } });
