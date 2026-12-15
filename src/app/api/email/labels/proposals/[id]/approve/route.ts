import { NextRequest, NextResponse } from "next/server";
import { getEmailLabel, updateEmailLabel } from "@/lib/server/email-triage-label-store";
import { activateCategoryInterpretation } from "@/lib/server/email-category-interpretation-lifecycle";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const PATCH = withRouteAuth(async (user, request: NextRequest, context: { params: Promise<{ id: string } > }) => {
  const { id } = await context.params;
  const payload = (await request.json().catch(() => ({}))) as {
    name?: string;
    definition?: string;
    description?: string;
    routingInstructions?: string;
    counterexamples?: string;
    applyToRecent?: boolean;
    policyVersionId?: unknown;
  };

  const label = await getEmailLabel(user.id, id);
  if (label.status !== "proposed") {
    return NextResponse.json({ error: "Only proposed categories can be approved." }, { status: 409 });
  }

  if (payload.policyVersionId !== undefined && typeof payload.policyVersionId !== "string") {
    return NextResponse.json({ error: "Policy version must be a string." }, { status: 400 });
  }
  if (typeof payload.policyVersionId === "string" && payload.policyVersionId) {
    const activated = await activateCategoryInterpretation(user.id, id, payload.policyVersionId);
    const renamed = payload.name && payload.name !== label.name
      ? await updateEmailLabel(user.id, id, { name: payload.name })
      : activated.label;
    return NextResponse.json({ label: renamed });
  }

  const definition = payload.definition?.trim()
    || payload.routingInstructions?.trim()
    || payload.description?.trim()
    || label.routingInstructions?.trim()
    || label.description?.trim();
  if (!definition) {
    return NextResponse.json({ error: "Category definition is required." }, { status: 400 });
  }
  const saved = await updateEmailLabel(user.id, id, {
    name: payload.name ?? label.name,
    description: definition,
    routingInstructions: definition,
    counterexamples: "",
    status: "active"
  });

  return NextResponse.json({ label: saved });
}, { mappers: [emailApiErrorResponse] });
