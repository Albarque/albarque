import { NextRequest, NextResponse } from "next/server";
import { deleteProject, getProjectDetail, updateProjectStatus } from "@/lib/server/workspace-domain-store";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { projectUuid } from "@/lib/server/project-correspondence";
type ProjectContext = { params: Promise<{ id: string }> };
export const runtime = "nodejs";
export const GET = withRouteAuth(async (user, _request: NextRequest, context: { params: Promise<{ id: string }> }) => {
  const { id } = await context.params;
  return NextResponse.json(await getProjectDetail(user.id, id));
}, { fallback: (error) => NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: error instanceof Error && error.message.includes("not found") ? 404 : 500 }) });
export const PATCH = withRouteAuth(async (user, request, context: ProjectContext) => {
  const { id } = await context.params;
  const input = await request.json().catch(() => null);
  const status = input?.status;
  if (!projectUuid.test(id) ||
      typeof input?.expectedUpdatedAt !== "string" || !Number.isFinite(Date.parse(input.expectedUpdatedAt)) ||
      (status !== "archived" && status !== "active" && status !== "planned" && status !== "paused" && status !== "complete")) {
    return NextResponse.json({ error: "Invalid project status change." }, { status: 400 });
  }
  const project = await updateProjectStatus(user.id, id, input.expectedUpdatedAt, status);
  return project ? NextResponse.json(project) : NextResponse.json({ error: "Project changed or is unavailable." }, { status: 409 });
}, { fallback: { message: "Project status could not be saved. Try again." } });
export const DELETE = withRouteAuth(async (user, _request, context: ProjectContext) => {
  const { id } = await context.params;
  if (!projectUuid.test(id)) {
    return NextResponse.json({ error: "Invalid project ID." }, { status: 400 });
  }
  await deleteProject(user.id, id);
  return NextResponse.json({ deleted: true });
}, { fallback: { message: "Project could not be deleted. Try again." } });
