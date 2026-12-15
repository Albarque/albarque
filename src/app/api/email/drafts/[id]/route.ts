import { NextRequest, NextResponse } from "next/server";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { getEmailDraftSnapshot, rejectEmailDraft, updateEmailDraft } from "@/lib/server/email-drafts";
import type { EmailDraftSignature } from "@/lib/types";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const GET = withRouteAuth(async (user, _request: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return NextResponse.json({ error: "Invalid draft ID." }, { status: 400 });
  const draft = await getEmailDraftSnapshot(user.id, id);
  return draft ? NextResponse.json({ draft }, { headers: { "Cache-Control": "no-store" } }) : NextResponse.json({ error: "Draft not found." }, { status: 404 });
}, { mappers: [emailApiErrorResponse] });
export const PATCH = withRouteAuth(async (user, request: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  const payload = (await request.json()) as {
    expectedOwnerId?: string;
    accountId?: string;
    fromEmail?: string;
    smtpIdentityId?: string;
    suggestedReply?: string;
    recipientName?: string;
    recipientLanguage?: string;
    toEmail?: string;
    toEmails?: string[];
    subject?: string;
    state?: "rejected";
    replyMode?: "reply_all" | "sender_only" | "custom";
    ccEmails?: string[];
    bccEmails?: string[];
    highPriority?: boolean; composeSignature?: EmailDraftSignature;
    expectedUpdatedAt?: string;
  };

  if (payload.expectedOwnerId && payload.expectedOwnerId !== user.id) return NextResponse.json({ error: "Your signed-in account changed. Reopen this draft before saving." }, { status: 409 });
  if (payload.state === "rejected") {
    await rejectEmailDraft(user.id, id);
    return NextResponse.json({ ok: true });
  }

  const draft = await updateEmailDraft(user.id, id, {
    accountId: payload.accountId,
    fromEmail: payload.fromEmail,
    smtpIdentityId: payload.smtpIdentityId,
    suggestedReply: payload.suggestedReply,
    recipientName: payload.recipientName,
    recipientLanguage: payload.recipientLanguage,
    toEmail: payload.toEmail,
    toEmails: payload.toEmails,
    subject: payload.subject,
    replyMode: payload.replyMode,
    ccEmails: payload.ccEmails,
    bccEmails: payload.bccEmails,
    highPriority: payload.highPriority, composeSignature: payload.composeSignature,
    expectedUpdatedAt: payload.expectedUpdatedAt
  });
  return NextResponse.json({ ok: true, draft });
}, { mappers: [emailApiErrorResponse] });
export const DELETE = withRouteAuth(async (user, _request: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  await rejectEmailDraft(user.id, id);
  return NextResponse.json({ ok: true });
}, { mappers: [emailApiErrorResponse] });
