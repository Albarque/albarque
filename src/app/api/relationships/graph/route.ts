import { NextRequest, NextResponse } from "next/server";
import { getRelationshipGraph } from "@/lib/server/workspace-domain-store";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const GET = withRouteAuth(async (user, _request: NextRequest) => {
  return NextResponse.json(await getRelationshipGraph(user.id));
});
