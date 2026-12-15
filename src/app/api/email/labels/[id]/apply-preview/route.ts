import { NextResponse, type NextRequest } from "next/server";
import { applyEmailLabelRecentPreview } from "@/lib/server/email-triage-label-policy";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const POST = withRouteAuth(async (user, request: NextRequest, context: { params: Promise<{ id: string }> }) => {
  const { id } = await context.params;
  const body = (await request.json().catch(() => ({}))) as { messageIds?: unknown; definition?: unknown; policyVersionId?: unknown };
  if (!Array.isArray(body.messageIds) || !body.messageIds.every((value) => typeof value === "string")) {
    return NextResponse.json({ error: "Select one or more previewed messages." }, { status: 400 });
  }
  if (typeof body.definition !== "string" && typeof body.policyVersionId !== "string") {
    return NextResponse.json({ error: "The preview definition is required." }, { status: 400 });
  }
  const result = typeof body.policyVersionId === "string"
    ? await applyEmailLabelRecentPreview(user.id, id, body.messageIds, "", undefined, body.policyVersionId)
    : await applyEmailLabelRecentPreview(user.id, id, body.messageIds, body.definition as string);
  return NextResponse.json({ result });
}, { mappers: [emailApiErrorResponse] });
