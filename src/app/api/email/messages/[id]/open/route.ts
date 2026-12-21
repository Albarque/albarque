import { after, NextRequest, NextResponse } from "next/server";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { markInboxMessageOpened } from "@/lib/server/email-inbox-projection";
import { mirrorOpenedMessage } from "@/lib/server/mailbox-mirror";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const POST = withRouteAuth(async (user, _request: NextRequest, context: { params: Promise<{ id: string }> }) => {
  const { id } = await context.params;
  const opened = await markInboxMessageOpened(user.id, id);
  mirrorOpenedMessage(user.id, id, opened, after);
  return NextResponse.json({ openedAt: opened.openedAt });
}, { mappers: [emailApiErrorResponse] });
