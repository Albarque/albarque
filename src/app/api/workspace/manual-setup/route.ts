import { NextResponse } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { getWorkspaceForUser, updateWorkspaceSettings } from "@/lib/server/workspace-store";
export const POST = withRouteAuth(async user => {

  await updateWorkspaceSettings(user.id, {onboardingComplete: true});
  return NextResponse.json({ workspace: await getWorkspaceForUser(user.id) });
});
