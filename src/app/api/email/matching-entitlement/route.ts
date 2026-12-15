import { NextResponse } from "next/server";
import { getEmailMatchingEntitlement } from "@/lib/server/email-matching-entitlements";
import { summarizeAccountPlan } from "@/lib/account-plan";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const GET = withRouteAuth(async (user) => {
  const entitlement = await getEmailMatchingEntitlement(user.id);
  return NextResponse.json({ entitlement, plan: summarizeAccountPlan(entitlement) }, { headers: { "Cache-Control": "private, no-store" } });
}, { mappers: [emailApiErrorResponse] });
