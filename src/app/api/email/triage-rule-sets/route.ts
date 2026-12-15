import { NextResponse, type NextRequest } from "next/server";
import { parseEmailTriageRuleGroups, parseEmailTriageRuleTarget, parseScopeLabelId } from "@/lib/manual-email-triage-rule-request";
import { createEmailTriageRuleSet, listEmailTriageRuleSets } from "@/lib/server/email-triage-rules";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const GET = withRouteAuth(async (user) => {
  return NextResponse.json({ ruleSets: await listEmailTriageRuleSets(user.id) });
}, { mappers: [emailApiErrorResponse] });
export const POST = withRouteAuth(async (user, request: NextRequest) => {
  const body = await request.json().catch(() => ({})) as Record<string, unknown>;
  const parsedTarget = parseEmailTriageRuleTarget(body.target);
  const parsedGroups = parseEmailTriageRuleGroups(body.groups);
  const scopeLabelId = parseScopeLabelId(body.scopeLabelId);
  if (!parsedTarget || !parsedGroups) return NextResponse.json({ error: "A supported target and AND/OR condition groups are required." }, { status: 400 });
  if (body.scopeLabelId !== undefined && scopeLabelId === undefined) {
    return NextResponse.json({ error: "scopeLabelId must be a non-empty string." }, { status: 400 });
  }
  const ruleSet = await createEmailTriageRuleSet(user.id, {
    target: parsedTarget,
    groups: parsedGroups,
    originalIntent: typeof body.originalIntent === "string" ? body.originalIntent : undefined,
    ...(scopeLabelId ? { scopeLabelId } : {})
  });
  return NextResponse.json({ ruleSet }, { status: 201 });
}, { mappers: [emailApiErrorResponse] });
