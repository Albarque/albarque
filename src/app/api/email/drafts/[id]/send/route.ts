import { after, NextRequest, NextResponse } from "next/server";
import { enqueueEmailSend, processQueuedEmailSend, safeSendEnabled } from "@/lib/server/email-send-queue";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { assertEmailDraftAccountCanSend, sendEmailDraft } from "@/lib/server/email-drafts";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const maxDuration = 300;
export const POST = withRouteAuth(async (user, request: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  const payload = (await request.json().catch(() => ({}))) as { afterSend?: "waiting" | "done"; expectedUpdatedAt?: string; scheduledAt?: string };
  const afterSend = payload.afterSend === "done" ? "done" : "waiting";
  await assertEmailDraftAccountCanSend(user.id, id);
  if (safeSendEnabled() || "scheduledAt" in payload) {
    const queuedSend = await enqueueEmailSend(user.id, id, { ...payload, afterSend });
    if (queuedSend.state === "pending" && Date.parse(queuedSend.sendAt) <= Date.now() + 15000) {
      after(async () => {
        await new Promise(resolve => setTimeout(resolve, Math.max(0, Date.parse(queuedSend.sendAt) - Date.now()) + 50));
        try { await processQueuedEmailSend(queuedSend.id); } catch { /* Durable cron fallback owns pending work; claimed work never retries. */ }
      });
    }
    return NextResponse.json({ queuedSend, ownerId: user.id }, { status: 202 });
  }
  const result = await sendEmailDraft(user.id, id, { afterSend, ...(payload.expectedUpdatedAt ? {expectedUpdatedAt: payload.expectedUpdatedAt} : {}) });
  const timing = result?.timing;
  return NextResponse.json(
    // A calendar reply reports each followed event's mirror outcome, as a manual change does.
    { ok: true, ...(result?.sentAt ? { sentAt: result.sentAt } : {}), ...(result?.calendarSync ? { calendarSync: result.calendarSync } : {}) },
    timing ? { headers: { "Server-Timing": `claim;dur=${timing.claimMs}, prepare;dur=${timing.preparationMs}, provider;dur=${timing.providerMs}, finalize;dur=${timing.finalizationMs}` } } : undefined
  );
}, { mappers: [emailApiErrorResponse] });
