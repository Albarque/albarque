import { NextRequest, NextResponse } from "next/server";
import { getWorkspaceForUser, getWorkspaceContentForUser, updateWorkspaceSettings } from "@/lib/server/workspace-store";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const GET = withRouteAuth(async (user, request) => {
  const projection = request.nextUrl.searchParams.get("projection");
  const headers = { "Cache-Control": "private, no-store" };
  if (projection === "content") return NextResponse.json({ ownerId: user.id, content: await getWorkspaceContentForUser(user.id) }, { headers });
  if (projection === "startup") return NextResponse.json({ ownerId: user.id, workspace: await getWorkspaceForUser(user.id, undefined, { projection: "startup" }), contentDeferred: true }, { headers });
  return NextResponse.json({ workspace: await getWorkspaceForUser(user.id) }, { headers });
});
export const PATCH = withRouteAuth(async (user, request: NextRequest) => {
  const payload = await request.json();
  await updateWorkspaceSettings(user.id, payload.settings ?? {});
  return NextResponse.json({ workspace: await getWorkspaceForUser(user.id) });
});
