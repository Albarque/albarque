import { NextResponse, type NextRequest } from "next/server";
import type { EmailTriageRuleAction, EmailTriageRuleMatchType, EmailTriageRuleTarget, MailStatus } from "@/lib/types";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { createEmailTriageRuleFromMessage, listEmailTriageRules } from "@/lib/server/email-triage-rules";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
const matchTypes = new Set<EmailTriageRuleMatchType>([
  "exact_sender",
  "authenticated_sender",
  "list_id",
  "authenticated_domain",
  "subject_contains",
  "text_contains"
]);
const actions = new Set<EmailTriageRuleAction>([
  "always_spam",
  "never_spam",
  "always_fyi",
  "auto_archive",
  "priority_sender",
  "mark_suggestions",
  "mark_important",
  "mark_waiting",
  "always_trash",
  "assign_category"
]);
const mailStatuses = new Set<MailStatus>([
  "suggestions", "important", "waiting", "fyi", "done", "spam", "trash"
]);
function parseRuleTarget(value: unknown): EmailTriageRuleTarget | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const target = value as Record<string, unknown>;
  if (target.kind === "workflow" && typeof target.view === "string" && mailStatuses.has(target.view as MailStatus)) {
    return { kind: "workflow", view: target.view as MailStatus };
  }
  if (target.kind === "category" && typeof target.labelId === "string" && target.labelId.trim()) {
    return { kind: "category", labelId: target.labelId };
  }
  if (target.kind === "priority" && (target.priority === "high" || target.priority === "medium" || target.priority === "low")) {
    return { kind: "priority", priority: target.priority };
  }
  if (target.kind === "protection" && target.protection === "never_spam") {
    return { kind: "protection", protection: "never_spam" };
  }
  return undefined;
}
export const GET = withRouteAuth(async (user) => {
  return NextResponse.json({ rules: await listEmailTriageRules(user.id) });
}, { mappers: [emailApiErrorResponse] });
export const POST = withRouteAuth(async (user, request: NextRequest) => {
  const body = (await request.json().catch(() => ({}))) as {
    messageId?: unknown;
    matchType?: unknown;
    matchValue?: unknown;
    condition?: unknown;
    target?: unknown;
    action?: unknown;
    targetLabelId?: unknown;
    scopeLabelId?: unknown;
    expiresAt?: unknown;
  };
  const condition = body.condition && typeof body.condition === "object" && !Array.isArray(body.condition)
    ? body.condition as Record<string, unknown>
    : undefined;
  const messageId = typeof body.messageId === "string" && body.messageId.trim() ? body.messageId : null;
  const rawMatchType = condition?.type ?? body.matchType;
  const rawMatchValue = condition?.value ?? body.matchValue;
  const matchValue = typeof rawMatchValue === "string" && rawMatchValue.trim() ? rawMatchValue : undefined;
  if (!messageId && !matchValue) {
    return NextResponse.json({ error: "messageId or matchValue is required." }, { status: 400 });
  }
  if (typeof rawMatchType !== "string" || !matchTypes.has(rawMatchType as EmailTriageRuleMatchType)) {
    return NextResponse.json({ error: "Unsupported triage rule match type." }, { status: 400 });
  }
  const target = parseRuleTarget(body.target);
  const action = typeof body.action === "string" && actions.has(body.action as EmailTriageRuleAction)
    ? body.action as EmailTriageRuleAction
    : undefined;
  if (!target && !action) {
    return NextResponse.json({ error: "Unsupported triage rule action." }, { status: 400 });
  }

  const rule = await createEmailTriageRuleFromMessage(user.id, messageId, {
    matchType: rawMatchType as EmailTriageRuleMatchType,
    target,
    action,
    matchValue,
    targetLabelId: typeof body.targetLabelId === "string" ? body.targetLabelId : null,
    ...(typeof body.scopeLabelId === "string" ? { scopeLabelId: body.scopeLabelId } : {}),
    source: "user_explicit",
    expiresAt: typeof body.expiresAt === "string" ? body.expiresAt : null
  });
  return NextResponse.json({ rule }, { status: 201 });
}, { mappers: [emailApiErrorResponse] });
