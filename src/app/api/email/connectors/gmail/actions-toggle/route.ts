import { NextResponse } from "next/server";
import { setGmailSyncActionsBack } from "@/lib/server/gmail-actions";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const POST = withRouteAuth(async (user, request) => {
  const body = (await request.json()) as { enabled?: boolean };

  if (typeof body.enabled !== "boolean") {
    return NextResponse.json({ error: "enabled must be a boolean." }, { status: 400 });
  }

  await setGmailSyncActionsBack(user.id, body.enabled);
  return NextResponse.json({ enabled: body.enabled });
}, {
  fallback: (error) => {
    console.error("[gmail-actions] actions-toggle failed:", error instanceof Error ? error.message : String(error));
    return NextResponse.json({ error: "Failed to update Gmail sync preference." }, { status: 500 });
  }
});
