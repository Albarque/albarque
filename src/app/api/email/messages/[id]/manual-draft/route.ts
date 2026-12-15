import { NextRequest, NextResponse } from "next/server";
import type { EmailDraftSignature } from "@/lib/types";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { getManualReplySender, savePendingEmailDraftFromManual } from "@/lib/server/email-drafts";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
const MAX_MANUAL_REPLY_LENGTH = 20_000;
export const GET = withRouteAuth(async (user, _request: NextRequest, context: { params: Promise<{ id: string }> }) => {
  const { id } = await context.params;
  return NextResponse.json(await getManualReplySender(user.id, id), {
    headers: { "Cache-Control": "private, no-store" }
  });
}, { mappers: [emailApiErrorResponse] });
export const POST = withRouteAuth(async (user, request: NextRequest, context: { params: Promise<{ id: string }> }) => {
  const { id } = await context.params;
  const payload = (await request.json().catch(() => ({}))) as {
    suggestedReply?: string;
    hasAttachments?: boolean;
    subject?: string;
    expectedFromEmail?: string;
    fromEmail?: string;
    smtpIdentityId?: string;
    toEmail?: string;
    toEmails?: string[];
    ccEmails?: string[];
    bccEmails?: string[];
    replyMode?: "reply_all" | "sender_only" | "custom";
    composeSignature?: EmailDraftSignature;
  };

  const suggestedReply = payload.suggestedReply?.trim() ?? "";
  if (!suggestedReply && payload.hasAttachments !== true) {
    return NextResponse.json(
      { error: "Reply text is required." },
      { status: 400 }
    );
  }
  if (suggestedReply.length > MAX_MANUAL_REPLY_LENGTH) {
    return NextResponse.json(
      { error: `Reply text exceeds the ${MAX_MANUAL_REPLY_LENGTH}-character limit.` },
      { status: 400 }
    );
  }

  const draft = await savePendingEmailDraftFromManual({
    userId: user.id,
    messageId: id,
    suggestedReply,
    subject: payload.subject,
    smtpIdentityId: payload.smtpIdentityId,
    ...(payload.fromEmail !== undefined ? { fromEmail: typeof payload.fromEmail === "string" ? payload.fromEmail : "" } : {}),
    ...(typeof payload.expectedFromEmail === "string" ? { expectedFromEmail: payload.expectedFromEmail } : {}),
    toEmail: payload.toEmail,
    toEmails: payload.toEmails,
    ccEmails: payload.ccEmails,
    bccEmails: payload.bccEmails,
    replyMode: payload.replyMode,
    composeSignature: payload.composeSignature
  });
  return NextResponse.json({ ok: true, draft });
}, { mappers: [emailApiErrorResponse] });
