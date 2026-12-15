import { NextResponse } from "next/server";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { sendForwardingVerificationEmail } from "@/lib/server/email-forwarding";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const POST = withRouteAuth(async (user) => {
  const result = await sendForwardingVerificationEmail(user.id);
  return NextResponse.json({
    sentMessageId: result.sentMessageId,
    route: result.settings.route
  });
}, { mappers: [emailApiErrorResponse] });
