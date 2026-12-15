import { NextResponse, type NextRequest } from "next/server";
import type { EmailTriageRuleAction, EmailTriageRuleMatchType, EmailTriageRuleTarget, MailStatus } from "@/lib/types";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { deleteEmailTriageRule, updateEmailTriageRule } from "@/lib/server/email-triage-rules";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
const matchTypes = new Set<EmailTriageRuleMatchType>([
  "exact_sender", "authenticated_sender", "list_id", "authenticated_domain", "subject_contains", "text_contains"
]);
const mailStatuses = new Set<MailStatus>([
  "suggestions", "important", "waiting", "fyi", "done", "spam", "trash"
]);
const actions = new Set<EmailTriageRuleAction>([
  "always_spam", "never_spam", "always_fyi", "auto_archive", "priority_sender",
  "mark_suggestions", "mark_important", "mark_waiting", "always_trash", "assign_category"
]);
function parseRuleTarget(value: unknown): EmailTriageRuleTarget | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const target = value as Record<string, unknown>;
  if (target.kind === "workflow" && typeof target.view === "string" && mailStatuses.has(target.view as MailStatus)) {
    return { kind: "workflow", view: target.view as MailStatus };
  }
  if (target.kind === "category" && typeof target.labelId === "string" && target.labelId.trim()) return { kind: "category", labelId: target.labelId };
  if (target.kind === "priority" && (target.priority === "high" || target.priority === "medium" || target.priority === "low")) {
    return { kind: "priority", priority: target.priority };
  }
  if (target.kind === "protection" && target.protection === "never_spam") return { kind: "protection", protection: "never_spam" };
  return undefined;
}
export const PATCH = withRouteAuth(async (user, request: NextRequest, context: { params: Promise<{ id: string }> }) => {
  const { id } = await context.params;
  const body = (await request.json().catch(() => ({}))) as {
    enabled?: unknown;
    expiresAt?: unknown;
    condition?: unknown;
    matchType?: unknown;
    matchValue?: unknown;
    target?: unknown;
    action?: unknown;
    targetLabelId?: unknown;
    scopeLabelId?: unknown;
  };
  const update: {
    enabled?: boolean;
    expiresAt?: string | null;
    matchType?: EmailTriageRuleMatchType;
    matchValue?: string;
    target?: EmailTriageRuleTarget;
    action?: EmailTriageRuleAction;
    targetLabelId?: string | null;
    scopeLabelId?: string | null;
  } = {};
  if (typeof body.enabled === "boolean") update.enabled = body.enabled;
  if (typeof body.expiresAt === "string" || body.expiresAt === null) update.expiresAt = body.expiresAt;
  const condition = body.condition && typeof body.condition === "object" && !Array.isArray(body.condition)
    ? body.condition as Record<string, unknown>
    : undefined;
  const rawMatchType = condition?.type ?? body.matchType;
  const rawMatchValue = condition?.value ?? body.matchValue;
  if (rawMatchType !== undefined) {
    if (typeof rawMatchType !== "string" || !matchTypes.has(rawMatchType as EmailTriageRuleMatchType)) {
      return NextResponse.json({ error: "Unsupported triage rule match type." }, { status: 400 });
    }
    update.matchType = rawMatchType as EmailTriageRuleMatchType;
  }
  if (rawMatchValue !== undefined) {
    if (typeof rawMatchValue !== "string" || !rawMatchValue.trim()) {
      return NextResponse.json({ error: "Rule condition must not be empty." }, { status: 400 });
    }
    update.matchValue = rawMatchValue;
  }
  if (body.target !== undefined) {
    const target = parseRuleTarget(body.target);
    if (!target) return NextResponse.json({ error: "Unsupported triage rule target." }, { status: 400 });
    update.target = target;
  } else if (body.action !== undefined) {
    if (typeof body.action !== "string" || !actions.has(body.action as EmailTriageRuleAction)) {
      return NextResponse.json({ error: "Unsupported triage rule action." }, { status: 400 });
    }
    update.action = body.action as EmailTriageRuleAction;
    update.targetLabelId = typeof body.targetLabelId === "string" ? body.targetLabelId : null;
  }
  if (typeof body.scopeLabelId === "string" || body.scopeLabelId === null) update.scopeLabelId = body.scopeLabelId;
  if (Object.keys(update).length === 0) {
    return NextResponse.json({ error: "No supported rule update was provided." }, { status: 400 });
  }
  return NextResponse.json({ rule: await updateEmailTriageRule(user.id, id, update) });
}, { mappers: [emailApiErrorResponse] });
export const DELETE = withRouteAuth(async (user, _request: NextRequest, context: { params: Promise<{ id: string }> }) => {
  const { id } = await context.params;
  await deleteEmailTriageRule(user.id, id);
  return new NextResponse(null, { status: 204 });
}, { mappers: [emailApiErrorResponse] });
