import { InvalidCalendarRange } from "@/lib/calendar-range";
import { NextRequest, NextResponse } from "next/server";
import { settleWorkspaceAction } from "@/lib/server/workspace-settlement";
import type { WorkspaceMutationAction } from "@/lib/workspace-mutations";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const POST = withRouteAuth(async (user, request: NextRequest) => {
  const payload = (await request.json()) as WorkspaceMutationAction;

  if (!payload.action) {
    return NextResponse.json({ error: "Unsupported workspace mutation action." }, { status: 400 });
  }

  let settled;
  try {
    settled = await settleWorkspaceAction(user.id, payload, { provenance: "manual" });
  } catch (error) {
    if (error instanceof InvalidCalendarRange) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
  return NextResponse.json({ ...settled.result, calendarSync: settled.calendarSync, taskSync: settled.taskSync });
});
