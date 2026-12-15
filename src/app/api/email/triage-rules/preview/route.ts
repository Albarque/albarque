import { NextResponse, type NextRequest } from "next/server";
import type { EmailTriageRuleMatchType } from "@/lib/types";
import { previewEmailTriageRuleRecentMatches } from "@/lib/server/email-triage-rules";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
const matchTypes = new Set<EmailTriageRuleMatchType>([
  "exact_sender", "authenticated_sender", "list_id", "authenticated_domain", "subject_contains", "text_contains"
]);
export const POST = withRouteAuth(async (user, request: NextRequest) => {
  const body = (await request.json().catch(() => ({}))) as { condition?: unknown };
  const condition = body.condition && typeof body.condition === "object" && !Array.isArray(body.condition)
    ? body.condition as Record<string, unknown>
    : {};
  if (typeof condition.type !== "string" || !matchTypes.has(condition.type as EmailTriageRuleMatchType)) {
    return NextResponse.json({ error: "Unsupported triage rule match type." }, { status: 400 });
  }
  if (typeof condition.value !== "string" || !condition.value.trim()) {
    return NextResponse.json({ error: "Rule condition must not be empty." }, { status: 400 });
  }
  const preview = await previewEmailTriageRuleRecentMatches(user.id, {
    matchType: condition.type as EmailTriageRuleMatchType,
    matchValue: condition.value
  });
  return NextResponse.json({ preview });
}, { mappers: [emailApiErrorResponse] });
