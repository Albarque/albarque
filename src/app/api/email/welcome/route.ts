import { NextRequest, NextResponse } from "next/server";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { createWelcomeDraft, sendWelcomeEmailIfEnabled } from "@/lib/server/email-welcome";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const POST = withRouteAuth(async (user, request: NextRequest) => {
  const payload = (await request.json().catch(() => ({}))) as {
    to?: string;
    fromName?: string;
  };
  const draft = await createWelcomeDraft(user.id, {
    to: payload.to ?? user.email ?? undefined,
    fromName: payload.fromName
  });
  const delivery = await sendWelcomeEmailIfEnabled(user.id, draft);

  return NextResponse.json({ ok: true, draft, delivery });
}, { mappers: [emailApiErrorResponse] });
