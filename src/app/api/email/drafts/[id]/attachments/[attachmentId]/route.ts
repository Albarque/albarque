import { NextResponse } from "next/server";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { removeEmailDraftAttachment } from "@/lib/server/email-drafts";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const DELETE = withRouteAuth(async (user, _request: Request, { params }: { params: Promise<{ id: string; attachmentId: string }> }) => {
  const { id, attachmentId } = await params;
  await removeEmailDraftAttachment(user.id, id, attachmentId);
  return NextResponse.json({ ok: true });
}, { mappers: [emailApiErrorResponse] });
