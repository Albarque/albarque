import { NextRequest, NextResponse } from "next/server";
import { getWorkspaceForUser } from "@/lib/server/workspace-store";
import { undoWorkspaceMutationAuditEvent } from "@/lib/server/workspace-mutation-store";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const POST = withRouteAuth(async (user, request: NextRequest) => {
  const payload = (await request.json().catch(() => ({}))) as { auditEventId?: string; undoToken?: string };
  const auditEventId = payload.auditEventId ?? payload.undoToken;

  if (!auditEventId) {
    return NextResponse.json({ error: "auditEventId is required." }, { status: 400 });
  }

  const result = await undoWorkspaceMutationAuditEvent(user.id, auditEventId);
  return NextResponse.json({ ...result, workspace: await getWorkspaceForUser(user.id) });
});
