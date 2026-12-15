import { NextRequest, NextResponse } from "next/server";
import { getTaskDetail } from "@/lib/server/workspace-domain-store";
import { getTaskNote, saveTaskNote, TaskNoteError } from "@/lib/server/task-notes";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const GET = withRouteAuth(
  async (
    user,
    _request: NextRequest,
    context: { params: Promise<{ id: string }> },
  ) => {
    const { id } = await context.params;
    const result = await getTaskDetail(user.id, id);
    return NextResponse.json({
      ...result,
      taskNote: await getTaskNote(user.id, id),
    });
  },
  {
    fallback: (error) =>
      NextResponse.json(
        { error: error instanceof Error ? error.message : String(error) },
        {
          status:
            error instanceof Error && error.message.includes("not found")
              ? 404
              : 500,
        },
      ),
  },
);
export const PATCH = withRouteAuth(
  async (
    user,
    request: NextRequest,
    context: { params: Promise<{ id: string }> },
  ) => {
    const { id } = await context.params;
    return NextResponse.json({
      taskNote: await saveTaskNote(user.id, id, await request.json()),
    });
  },
  {
    mappers: [
      (error) =>
        error instanceof TaskNoteError
          ? { status: error.status, body: { error: error.message } }
          : undefined,
    ],
  },
);
