import { NextRequest, NextResponse } from "next/server";
import { enqueueEmailLabelPolicyJobs } from "@/lib/server/email-triage-label-policy";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const POST = withRouteAuth(async (user, request: NextRequest, context: { params: Promise<{ id: string }> }) => {
  const { id } = await context.params;
  const payload = (await request.json().catch(() => ({}))) as {
    windowDays?: number;
    limit?: number;
  };

  const result = await enqueueEmailLabelPolicyJobs(user.id, id, {
    windowDays: payload.windowDays,
    limit: payload.limit
  });

  return NextResponse.json(result);
}, { mappers: [emailApiErrorResponse] });
