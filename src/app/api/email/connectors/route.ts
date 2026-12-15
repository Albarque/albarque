import { NextRequest, NextResponse } from "next/server";
import type { EmailProvider } from "@/lib/types";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { getEmailSettings, upsertEmailConnector } from "@/lib/server/email-connectors";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const GET = withRouteAuth(async (user) => {
  return NextResponse.json(await getEmailSettings(user.id));
}, { mappers: [emailApiErrorResponse] });
export const POST = withRouteAuth(async (user, request: NextRequest) => {
  const payload = (await request.json()) as {
    provider: EmailProvider;
    fromEmail: string;
    smtpUsername: string;
    smtpPassword: string;
  };

  if (payload.provider === "gmail") {
    return NextResponse.json(
      { error: "Gmail connects via Google sign-in now. Use Connect with Google instead of an app password." },
      { status: 400 }
    );
  }

  if(payload.provider !== "outlook")return NextResponse.json({error:"Use account setup for this email provider."},{status:400});
  return NextResponse.json(await upsertEmailConnector(user.id, payload));
}, { mappers: [emailApiErrorResponse] });
