import { NextResponse, type NextRequest } from "next/server";
import { parseEmailTriageRuleGroups, parseEmailTriageRuleTarget, parseScopeLabelId } from "@/lib/manual-email-triage-rule-request";
import { startEmailTriageRuleSetRecentPreview } from "@/lib/server/email-triage-rules";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const POST = withRouteAuth(async (user, request: NextRequest) => {
  const body = await request.json().catch(() => ({})) as Record<string, unknown>;
  const groups = parseEmailTriageRuleGroups(body.groups);
  const target = parseEmailTriageRuleTarget(body.target);
  if (body.target !== undefined && !target) return NextResponse.json({ error: "Invalid rule destination." }, { status: 400 });
  const scopeLabelId = parseScopeLabelId(body.scopeLabelId);
  if (!groups) return NextResponse.json({ error: "A rule needs one to three valid AND/OR groups." }, { status: 400 });
  if (body.scopeLabelId !== undefined && scopeLabelId === undefined) {
    return NextResponse.json({ error: "scopeLabelId must be a non-empty string." }, { status: 400 });
  }
  const preview = await startEmailTriageRuleSetRecentPreview(user.id, {
      groups,
      ...(target ? { target } : {}),
      ...(scopeLabelId ? { scopeLabelId } : {})
    });
  return NextResponse.json({ preview }, { status: 202 });
}, { bearer: true, mappers: [emailApiErrorResponse] });
