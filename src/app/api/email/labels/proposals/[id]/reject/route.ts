import { NextRequest, NextResponse } from "next/server";
import { getEmailLabel } from "@/lib/server/email-triage-label-store";
import { archiveCategoryInterpretation } from "@/lib/server/email-category-interpretation-lifecycle";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const PATCH = withRouteAuth(async (user, _request: NextRequest, context: { params: Promise<{ id: string } > }) => {
  const { id } = await context.params;
  const label = await getEmailLabel(user.id, id);
  if (label.status !== "proposed") {
    return NextResponse.json({ error: "Only proposed categories can be rejected." }, { status: 409 });
  }
  const archived = await archiveCategoryInterpretation(user.id, id);
  return NextResponse.json({ label: archived });
}, { mappers: [emailApiErrorResponse] });
