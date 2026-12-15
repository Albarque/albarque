import { NextResponse, type NextRequest } from "next/server";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { createStandaloneEmailDraft, listEmailMailboxDrafts, listPendingEmailDrafts } from "@/lib/server/email-drafts";
import type { EmailDraftSignature } from "@/lib/types";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const GET = withRouteAuth(async (user, request) => {
  const startedAt = performance.now();
  const mailbox = request.nextUrl.searchParams.get("mailbox");
  if (mailbox === "drafts" || mailbox === "sent") {
    const drafts = await listEmailMailboxDrafts(user.id, mailbox);
    return NextResponse.json({ drafts }, { headers: { "Server-Timing": `mailbox;dur=${Math.round((performance.now() - startedAt) * 10) / 10}` } });
  }
  const drafts = await listPendingEmailDrafts(user.id);
  return NextResponse.json({ drafts }, { headers: { "Server-Timing": `mailbox;dur=${Math.round((performance.now() - startedAt) * 10) / 10}` } });
}, { mappers: [emailApiErrorResponse] });
export const POST = withRouteAuth(async (user, request: NextRequest) => {
  const payload = await request.json().catch(() => ({})) as { expectedOwnerId?: string; clientDraftId?: string; accountId?: string; smtpIdentityId?: string; fromEmail?: string; toEmail?: string; toEmails?: string[]; ccEmails?: string[]; bccEmails?: string[]; subject?: string; body?: string; highPriority?: boolean; composeSignature?: EmailDraftSignature };
  if (payload.expectedOwnerId && payload.expectedOwnerId !== user.id) return NextResponse.json({ error: "Your signed-in account changed. Reopen this draft before saving." }, { status: 409 });
  // Whitelist fields and derive the owner exclusively from the authenticated session.
  return NextResponse.json({ draft: await createStandaloneEmailDraft({
    userId: user.id, clientDraftId: payload.clientDraftId, accountId: payload.accountId, smtpIdentityId: payload.smtpIdentityId, fromEmail: payload.fromEmail,
    toEmail: payload.toEmail, toEmails: payload.toEmails, ccEmails: payload.ccEmails, bccEmails: payload.bccEmails,
    subject: payload.subject, body: payload.body, highPriority: payload.highPriority, composeSignature: payload.composeSignature,
  }) }, { status: 201 });
}, { mappers: [emailApiErrorResponse] });
