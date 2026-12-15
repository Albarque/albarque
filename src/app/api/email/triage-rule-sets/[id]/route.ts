import { NextResponse, type NextRequest } from "next/server";
import type { EmailTriageRuleConditionGroup, EmailTriageRuleTarget } from "@/lib/types";
import { parseEmailTriageRuleGroups, parseEmailTriageRuleTarget, parseScopeLabelId } from "@/lib/manual-email-triage-rule-request";
import { deleteEmailTriageRuleSet, updateEmailTriageRuleSet } from "@/lib/server/email-triage-rules";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const PATCH = withRouteAuth(async (user, request: NextRequest, context: { params: Promise<{ id: string }> }) => {
  const { id } = await context.params;
  const body = await request.json().catch(() => ({})) as Record<string, unknown>;
  const update: { enabled?: boolean; originalIntent?: string; groups?: EmailTriageRuleConditionGroup[]; target?: EmailTriageRuleTarget; scopeLabelId?: string | null } = {};
  if (typeof body.enabled === "boolean") update.enabled = body.enabled;
  if (typeof body.originalIntent === "string") update.originalIntent = body.originalIntent;
  if (body.groups !== undefined) {
    const groups = parseEmailTriageRuleGroups(body.groups);
    if (!groups) return NextResponse.json({ error: "A rule needs one to three valid AND/OR groups." }, { status: 400 });
    update.groups = groups;
  }
  if (body.target !== undefined) {
    const target = parseEmailTriageRuleTarget(body.target);
    if (!target) return NextResponse.json({ error: "A supported rule destination is required." }, { status: 400 });
    update.target = target;
  }
  if (body.scopeLabelId !== undefined) {
    const scopeLabelId = parseScopeLabelId(body.scopeLabelId);
    if (scopeLabelId === undefined) return NextResponse.json({ error: "scopeLabelId must be a string or null." }, { status: 400 });
    update.scopeLabelId = scopeLabelId;
  }
  if (Object.keys(update).length === 0) return NextResponse.json({ error: "No supported rule-set update was provided." }, { status: 400 });
  return NextResponse.json({ ruleSet: await updateEmailTriageRuleSet(user.id, id, update) });
}, { mappers: [emailApiErrorResponse] });
export const DELETE = withRouteAuth(async (user, _request: NextRequest, context: { params: Promise<{ id: string }> }) => {
  const { id } = await context.params;
  await deleteEmailTriageRuleSet(user.id, id);
  return new NextResponse(null, { status: 204 });
}, { mappers: [emailApiErrorResponse] });
