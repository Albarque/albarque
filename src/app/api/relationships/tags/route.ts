import { NextRequest, NextResponse } from "next/server";
import { createRelationshipTag, listRelationshipTags } from "@/lib/server/relationship-tags";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const GET = withRouteAuth(async (user) => {
  return NextResponse.json(await listRelationshipTags(user.id));
});
export const POST = withRouteAuth(async (user, request: NextRequest) => {
  const body = await request.json().catch(() => ({})) as { label?: unknown; contactId?: unknown };
  if (body.contactId !== undefined && typeof body.contactId !== "string") {
    return NextResponse.json({ error: "A valid person is required." }, { status: 400 });
  }
  const tag = await createRelationshipTag(user.id, body.label, body.contactId);
  return NextResponse.json({ tag }, { status: 201 });
}, { fallback: error => NextResponse.json({ error: error instanceof Error ? error.message : "Could not save tag." }, { status: 400 }) });
