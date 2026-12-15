import { NextRequest, NextResponse } from "next/server";
import { getEmailLabel, updateEmailLabel } from "@/lib/server/email-triage-label-store";
import { archiveCategoryInterpretation, restoreCategoryInterpretation, startOrReplaceCategoryInterpretation } from "@/lib/server/email-category-interpretation-lifecycle";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import type { EmailLabelApplicationMode, EmailLabelStatus, EmailTriagePriority } from "@/lib/types";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
const statuses = new Set<EmailLabelStatus>(["proposed", "active", "archived"]);
const modes = new Set<EmailLabelApplicationMode>(["auto", "suggest", "manual"]);
const priorities = new Set<EmailTriagePriority>(["high", "medium", "low"]);
export const PATCH = withRouteAuth(async (user, request: NextRequest, context: { params: Promise<{ id: string }> }) => {
  const { id } = await context.params;
  const payload = (await request.json()) as Partial<{
    interpret: boolean;
    name: string;
    description: string;
    routingInstructions: string;
    counterexamples: string;
    applicationMode: EmailLabelApplicationMode;
    defaultPriority: EmailTriagePriority | null;
    isPinned: boolean;
    isHidden: boolean;
    showInUnfilteredInbox: boolean;
    status: EmailLabelStatus;
    expectedPendingVersionId: string | null;
  }>;

  if (payload.applicationMode && !modes.has(payload.applicationMode)) {
    return NextResponse.json({ error: "Unsupported application mode." }, { status: 400 });
  }
  if (payload.status && !statuses.has(payload.status)) {
    return NextResponse.json({ error: "Unsupported label status." }, { status: 400 });
  }
  if (payload.defaultPriority && !priorities.has(payload.defaultPriority)) {
    return NextResponse.json({ error: "Unsupported default priority." }, { status: 400 });
  }
  const current = await getEmailLabel(user.id, id);
  const definition = payload.routingInstructions?.trim() || payload.description?.trim();
  const definitionBearing = current.kind === "custom" && (
    payload.description !== undefined || payload.routingInstructions !== undefined || payload.counterexamples !== undefined
  );
  if (definitionBearing && payload.status !== undefined) {
    return NextResponse.json({ error: "Change category status separately from matching instructions." }, { status: 400 });
  }
  const metadata = { ...payload } as Record<string, unknown>;
  delete metadata.description; delete metadata.routingInstructions; delete metadata.counterexamples; delete metadata.expectedPendingVersionId;
  delete metadata.status; delete metadata.interpret;
  let label = Object.keys(metadata).length > 0 ? await updateEmailLabel(user.id, id, metadata) : current;
  if (!definitionBearing && payload.status === "archived") {
    return NextResponse.json({ label: await archiveCategoryInterpretation(user.id, id) });
  }
  if (!definitionBearing && payload.status === "active" && current.status === "archived") {
    return NextResponse.json({ label: await restoreCategoryInterpretation(user.id, id) });
  }
  if (!definitionBearing && payload.status !== undefined) {
    label = await updateEmailLabel(user.id, id, { status: payload.status });
  }
  if (!definitionBearing) return NextResponse.json({ label });
  if (current.applicationMode === "manual" || payload.interpret === false) {
    label = await updateEmailLabel(user.id, id, {
      description: payload.description, routingInstructions: payload.routingInstructions, counterexamples: payload.counterexamples,
    });
    return NextResponse.json({ label });
  }
  if (!definition) return NextResponse.json({ error: "Category matching instructions are required." }, { status: 400 });
  const version = await startOrReplaceCategoryInterpretation(user.id, id, {
    definition,
    counterexamples: payload.counterexamples,
    expectedPendingVersionId: payload.expectedPendingVersionId
  });
  const refreshedLabel = await getEmailLabel(user.id, id);
  return NextResponse.json({ label: refreshedLabel, pendingVersion: version, interpretation: { version, lifecycleState: "compiling" } });
}, { mappers: [emailApiErrorResponse] });
export const DELETE = withRouteAuth(async (user, _request: NextRequest, context: { params: Promise<{ id: string }> }) => {
  const { id } = await context.params;
  return NextResponse.json({ label: await archiveCategoryInterpretation(user.id, id) });
}, { mappers: [emailApiErrorResponse] });
