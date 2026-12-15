import { NextResponse, type NextRequest } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { mailAccountError, MailAccountError } from "@/lib/server/mail-accounts";
import { moveMessagesToFolder } from "@/lib/server/mail-folders";
export const runtime = "nodejs";
export const maxDuration = 60;
const uuid = /^[0-9a-f-]{36}$/i;
/** Moves messages into a folder or label of their account, in the mailbox and here. */
export const POST = withRouteAuth(async (user, request: NextRequest) => {
  const body = await request.json().catch(() => ({})) as { folderId?: unknown; messageIds?: unknown };
  if (typeof body.folderId !== "string" || !uuid.test(body.folderId)) throw new MailAccountError("Choose a folder.");
  if (!Array.isArray(body.messageIds) || !body.messageIds.length || body.messageIds.length > 200 ||
      !body.messageIds.every(id => typeof id === "string" && uuid.test(id)))
    throw new MailAccountError("Choose messages to move.");
  return NextResponse.json(await moveMessagesToFolder(user.id, body.messageIds as string[], body.folderId));
}, {
  mappers: [mailAccountError],
  fallback: { message: "The messages were not moved. Try again." },
});
