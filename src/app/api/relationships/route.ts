import { NextResponse } from "next/server";
import { listRelationshipActivity, listRelationships } from "@/lib/server/workspace-domain-store";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const GET = withRouteAuth(async (user, request) => {
  if (new URL(request.url).searchParams.get("view") === "activity") {
    return NextResponse.json({ activityByContact: await listRelationshipActivity(user.id) });
  }
  return NextResponse.json({ relationships: await listRelationships(user.id) });
});
