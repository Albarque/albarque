import { NextResponse, type NextRequest } from "next/server";
import { getEmailTriageRuleSetRecentPreview } from "@/lib/server/email-triage-rules";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const GET = withRouteAuth(async (user, request: NextRequest, context: { params: Promise<{ id: string }> }) => {
  const { id } = await context.params;
  return NextResponse.json({ preview: await getEmailTriageRuleSetRecentPreview(user.id, id) });
}, { bearer: true, mappers: [emailApiErrorResponse] });
