import { NextRequest, NextResponse } from "next/server";
import { addRelationshipTagToContact, removeRelationshipTagFromContact } from "@/lib/server/relationship-tags";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
type Body = { tagId?: unknown };
async function input(request: NextRequest, context: Context) {
  const { id: contactId } = await context.params;
  const body = await request.json().catch(() => ({})) as Body;
  if (typeof body.tagId !== "string" || !body.tagId) throw new Error("A relationship tag is required.");
  return { contactId, tagId: body.tagId };
}
export const POST = withRouteAuth(async (user, request: NextRequest, context: Context) => {
  const { contactId, tagId } = await input(request, context);
  await addRelationshipTagToContact(user.id, contactId, tagId);
  return NextResponse.json({ saved: true });
}, { fallback: error => NextResponse.json({ error: error instanceof Error ? error.message : "Could not save tag." }, { status: 400 }) });
export const DELETE = withRouteAuth(async (user, request: NextRequest, context: Context) => {
  const { contactId, tagId } = await input(request, context);
  await removeRelationshipTagFromContact(user.id, contactId, tagId);
  return NextResponse.json({ saved: true });
}, { fallback: error => NextResponse.json({ error: error instanceof Error ? error.message : "Could not remove tag." }, { status: 400 }) });
