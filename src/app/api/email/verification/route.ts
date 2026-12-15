import { NextResponse } from "next/server";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { rotateForwardingVerification } from "@/lib/server/email-forwarding";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const POST = withRouteAuth(async (user) => {
  return NextResponse.json({ route: await rotateForwardingVerification(user.id) });
}, { mappers: [emailApiErrorResponse] });
