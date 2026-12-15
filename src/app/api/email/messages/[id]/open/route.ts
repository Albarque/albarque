import { after, NextRequest, NextResponse } from "next/server";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { markInboxMessageOpened } from "@/lib/server/email-inbox-projection";
import { mirrorAccountMessageAction } from "@/lib/server/mail-actions";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const POST = withRouteAuth(async (user, _request: NextRequest, context: { params: Promise<{ id: string }> }) => {
  const { id } = await context.params;
  const { openedAt, changed } = await markInboxMessageOpened(user.id, id);
  if (changed && process.env.ALBARQUE_MULTI_ACCOUNT_EMAIL === "true") {
    after(async () => {
      try {
        await mirrorAccountMessageAction(user.id, id, "read", { expectedOpenedAt: openedAt });
      } catch (error) {
        console.warn("[email-open] Could not sync read to mailbox", {
          messageId: id,
          errorName: error instanceof Error ? error.name : typeof error,
        });
      }
    });
  }
  return NextResponse.json({ openedAt });
}, { mappers: [emailApiErrorResponse] });
