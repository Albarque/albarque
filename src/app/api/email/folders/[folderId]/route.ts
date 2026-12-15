import { NextResponse, type NextRequest } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { mailAccountError, MailAccountError } from "@/lib/server/mail-accounts";
import { deleteMailFolder } from "@/lib/server/mail-folders";
export const runtime = "nodejs";
export const maxDuration = 60;
const uuid = /^[0-9a-f-]{36}$/i;
/** Deletes one of the user's own folders or labels, in the mailbox and here. */
export const DELETE = withRouteAuth(async (user, _request: NextRequest, context: { params: Promise<{ folderId: string }> }) => {
  const { folderId } = await context.params;
  if (!uuid.test(folderId)) throw new MailAccountError("Choose a folder.");
  return NextResponse.json(await deleteMailFolder(user.id, folderId));
}, {
  mappers: [mailAccountError],
  fallback: { message: "The folder was not deleted. Try again." },
});
