import { NextRequest, NextResponse } from "next/server";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { listMessageCalendarInvites } from "@/lib/server/email-calendar-invite-view";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
/** The calendar invites parsed from one of the signed-in user's messages, for the invite card. */
export const GET = withRouteAuth(async (user, _request: NextRequest, context: { params: Promise<{ id: string }> }) => {
  const { id } = await context.params;
  return NextResponse.json(
    { invites: await listMessageCalendarInvites(user.id, id) },
    { headers: { "Cache-Control": "no-store" } },
  );
}, { mappers: [emailApiErrorResponse] });
