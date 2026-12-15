import { InvalidCalendarRange } from "@/lib/calendar-range";
import { NextRequest, NextResponse } from "next/server";
import { applyWorkspaceMutationAction } from "@/lib/server/workspace-mutation-store";
import { syncAlbarqueCalendarItemToGoogle } from "@/lib/server/google-calendar";
import { syncApprovedProposalCalendarItems } from "@/lib/server/review-store";
import { syncWorkspaceTaskIntegrations } from "@/lib/server/task-integrations";
import type { WorkspaceMutationAction } from "@/lib/workspace-mutations";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const POST = withRouteAuth(async (user, request: NextRequest) => {
  const payload = (await request.json()) as WorkspaceMutationAction;

  if (!payload.action) {
    return NextResponse.json({ error: "Unsupported workspace mutation action." }, { status: 400 });
  }

  let result;
  try {
    result = await applyWorkspaceMutationAction(user.id, payload);
  } catch (error) {
    if (error instanceof InvalidCalendarRange) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
  const calendarSync = payload.action === "approve"
    ? await syncApprovedProposalCalendarItems(user.id, result.appliedRefs)
    : await Promise.all(result.appliedRefs.filter((ref) => ref.objectType === "calendar_item").map(async (ref) => {
      try { return { calendarItemId: ref.objectId, ...(await syncAlbarqueCalendarItemToGoogle(user.id, ref.objectId)) }; }
      catch (error) { return { calendarItemId: ref.objectId, status: "failed" as const, error: error instanceof Error ? error.message : String(error) }; }
    }));
  const taskSync = await Promise.all(result.appliedRefs.filter((ref) => ref.objectType === "task").map(async (ref) => {
    try { return { taskId: ref.objectId, ...(await syncWorkspaceTaskIntegrations(user.id, ref.objectId)) }; }
    catch (error) { return { taskId: ref.objectId, status: "failed" as const, error: error instanceof Error ? error.message : String(error) }; }
  }));
  return NextResponse.json({ ...result, calendarSync, taskSync });
});
