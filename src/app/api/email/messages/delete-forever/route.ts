import { NextResponse } from "next/server";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { mailAccountError } from "@/lib/server/mail-accounts";
import { deleteMailForever } from "@/lib/server/mail-delete";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
/** Deletes mail in Trash or Spam for good, here and in its mailbox. `emptyTrash` takes all of Trash. */
export const POST = withRouteAuth(async (user, request) => {
  const body = (await request.json().catch(() => ({}))) as { messageIds?: unknown; emptyTrash?: unknown };
  const emptyTrash = body.emptyTrash === true;
  const messageIds = Array.isArray(body.messageIds) ? body.messageIds.filter((id): id is string => typeof id === "string" && id.length > 0) : [];
  if (!emptyTrash && (!messageIds.length || messageIds.length > 1000))
    return NextResponse.json({ error: "Choose the emails to delete." }, { status: 400 });
  return NextResponse.json(await deleteMailForever(user.id, emptyTrash ? { emptyTrash } : { messageIds }));
}, { mappers: [mailAccountError, emailApiErrorResponse], fallback: { message: "The emails could not be deleted. Try again." } });
