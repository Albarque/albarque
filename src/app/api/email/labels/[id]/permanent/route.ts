import { NextRequest, NextResponse } from "next/server";
import { discardCategoryDraft } from "@/lib/server/email-category-interpretation-lifecycle";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const DELETE = withRouteAuth(async (user, _request: NextRequest, context: { params: Promise<{ id: string }> }) => {
  const { id } = await context.params;
  const label = await discardCategoryDraft(user.id, id);
  return NextResponse.json({ deleted: true, label });
}, { mappers: [emailApiErrorResponse] });
