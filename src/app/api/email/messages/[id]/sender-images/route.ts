import { NextRequest, NextResponse } from "next/server";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { alwaysShowSenderImages } from "@/lib/server/email-remote-images";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
/** "Always show images from this sender", for the sender of this message. */
export const POST = withRouteAuth(async (user, _request: NextRequest, context: { params: Promise<{ id: string }> }) => {
  const { id } = await context.params;
  return NextResponse.json(await alwaysShowSenderImages(user.id, id));
}, { mappers: [emailApiErrorResponse] });
