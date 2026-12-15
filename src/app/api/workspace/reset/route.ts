import { NextRequest, NextResponse } from "next/server";
import { resetWorkspaceForUser } from "@/lib/server/workspace-store";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const POST = withRouteAuth(async (user, request: NextRequest) => {
  const payload = (await request.json().catch(() => ({}))) as unknown;

  if (!isExactResetConfirmation(payload)) {
    return NextResponse.json({ error: "Type DELETE to reset this workspace." }, { status: 400 });
  }

  const workspace = await resetWorkspaceForUser(user.id);
  return NextResponse.json({ workspace });
});
function isExactResetConfirmation(payload: unknown): payload is { confirm: "DELETE" } {
  return (
    payload !== null &&
    typeof payload === "object" &&
    !Array.isArray(payload) &&
    "confirm" in payload &&
    payload.confirm === "DELETE" &&
    Object.keys(payload).length === 1
  );
}
