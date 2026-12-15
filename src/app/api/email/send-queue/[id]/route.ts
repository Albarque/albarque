import { NextResponse } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { cancelQueuedEmailSend, getQueuedEmailSend, releaseHeldEmailSend } from "@/lib/server/email-send-queue";
export const runtime = "nodejs";
export const GET = withRouteAuth(async (user, _request, { params }: { params: Promise<{ id: string }> }) => NextResponse.json({ send: await getQueuedEmailSend(user.id, (await params).id) }, { headers: { "Cache-Control": "no-store" } }), { mappers: [emailApiErrorResponse] });
/** `{ "action": "send" }` sends a held message now. */
export const POST = withRouteAuth(async (user, request, { params }: { params: Promise<{ id: string }> }) => {
  const body = await request.json().catch(() => null) as { action?: unknown } | null;
  if (body?.action !== "send") return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  return NextResponse.json({ send: await releaseHeldEmailSend(user.id, (await params).id) });
}, { mappers: [emailApiErrorResponse] });
export const DELETE = withRouteAuth(async (user, _request, { params }: { params: Promise<{ id: string }> }) => NextResponse.json({ send: await cancelQueuedEmailSend(user.id, (await params).id) }), { mappers: [emailApiErrorResponse] });
