import { NextResponse } from "next/server";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { getEmailForwardingConfirmation } from "@/lib/server/email-forwarding";
import type { EmailProvider } from "@/lib/types";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const GET = withRouteAuth(async (user, request: Request) => {
  const url = new URL(request.url);
  const provider = (url.searchParams.get("provider") ?? "gmail") as EmailProvider;
  const confirmation = await getEmailForwardingConfirmation(user.id, provider);
  return NextResponse.json({ confirmation });
}, { mappers: [emailApiErrorResponse] });
