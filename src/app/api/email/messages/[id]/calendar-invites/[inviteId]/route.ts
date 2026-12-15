import { NextRequest, NextResponse } from "next/server";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { createCalendarInviteResponseDraft, removeCancelledInviteFromCalendar } from "@/lib/server/calendar-invite-reply";
import { EmailServiceConflictError } from "@/lib/server/email-service-types";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
/**
 * Acts on one calendar invite of the signed-in user's message (step 7d).
 *
 * `respond` prepares the reply draft and returns its id; the client sends it through the send
 * route, so the reply waits behind the undo window. `remove_from_calendar` deletes the Albarque
 * calendar item of a cancelled invite.
 */
export const POST = withRouteAuth(async (user, request: NextRequest, context: { params: Promise<{ id: string; inviteId: string }> }) => {
  const { id, inviteId } = await context.params;
  const payload = (await request.json().catch(() => ({}))) as { action?: unknown; response?: unknown; expectedInviteRevision?: unknown };
  if (payload.action === "respond") {
    const draft = await createCalendarInviteResponseDraft({ userId: user.id, messageId: id, inviteId, response: payload.response, expectedInviteRevision: payload.expectedInviteRevision });
    return NextResponse.json(draft, { headers: { "Cache-Control": "no-store" } });
  }
  if (payload.action === "remove_from_calendar") {
    return NextResponse.json(await removeCancelledInviteFromCalendar(user.id, id, inviteId), { headers: { "Cache-Control": "no-store" } });
  }
  throw new EmailServiceConflictError("Unsupported invitation action.");
}, { mappers: [emailApiErrorResponse] });
