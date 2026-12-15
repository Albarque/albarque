import { NextRequest, NextResponse } from "next/server";
import type { EmailDraftSignature } from "@/lib/types";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { forwardEmailMessage, savePendingEmailDraftFromForward } from "@/lib/server/email-drafts";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const POST = withRouteAuth(async (user, request: NextRequest, context: { params: Promise<{ id: string }> }) => {
  const { id } = await context.params;
  const payload = (await request.json().catch(() => ({}))) as {
    toEmail?: string;
    toEmails?: unknown;
    ccEmails?: unknown;
    bccEmails?: unknown;
    note?: string;
    saveDraft?: boolean;
    fromEmail?: string;
    smtpIdentityId?: string;
    expectedUpdatedAt?: string;
    composeSignature?: EmailDraftSignature;
  };
  const emailList = (value: unknown) =>
    Array.isArray(value)
      ? value.filter((email): email is string => typeof email === "string")
      : [];
  const toEmails = emailList(payload.toEmails);
  if (!toEmails.length && typeof payload.toEmail === "string") {
    toEmails.push(payload.toEmail);
  }

  if (payload.saveDraft !== true && !toEmails.some((email) => email.trim())) {
    return NextResponse.json({ error: "Forward requires a recipient." }, { status: 400 });
  }

  const input = {
    userId: user.id,
    messageId: id,
    fromEmail: payload.fromEmail,
    smtpIdentityId: payload.smtpIdentityId,
    toEmails,
    ccEmails: emailList(payload.ccEmails),
    bccEmails: emailList(payload.bccEmails),
    note: typeof payload.note === "string" ? payload.note : undefined,
    composeSignature: payload.composeSignature,
    ...(typeof payload.expectedUpdatedAt === "string" ? { expectedUpdatedAt: payload.expectedUpdatedAt } : {}),
  };
  if (payload.saveDraft === true) {
    const draft = await savePendingEmailDraftFromForward({ ...input, allowMissingRecipient: true });
    return NextResponse.json({ draft });
  }
  await forwardEmailMessage(input);

  return NextResponse.json({ ok: true });
}, { mappers: [emailApiErrorResponse] });
