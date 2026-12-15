import { NextResponse, type NextRequest } from "next/server";
import { enqueueEmailTriageRuleSetRecentJobs, getEmailTriageRuleSetRecentJobProgress } from "@/lib/server/email-triage-rules";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const GET = withRouteAuth(async (user, request: NextRequest, context: { params: Promise<{ id: string }> }) => {
  const { id } = await context.params;
  return NextResponse.json({ progress: await getEmailTriageRuleSetRecentJobProgress(user.id, id) });
}, { bearer: true, mappers: [emailApiErrorResponse] });
export const POST = withRouteAuth(async (user, request: NextRequest, context: { params: Promise<{ id: string }> }) => {
  const { id } = await context.params;
  const result = await enqueueEmailTriageRuleSetRecentJobs(user.id, id);
  return NextResponse.json({ result }, { status: result.enqueued > 0 ? 202 : 200 });
}, { bearer: true, mappers: [emailApiErrorResponse] });
