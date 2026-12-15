import { NextResponse } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { listQueuedEmailSends, safeSendEnabled } from "@/lib/server/email-send-queue";
export const runtime = "nodejs";
export const GET = withRouteAuth(async user => NextResponse.json({ enabled: safeSendEnabled(), undoSeconds: safeSendEnabled() ? 10 : 0, sends: await listQueuedEmailSends(user.id) }, { headers: { "Cache-Control": "no-store" } }), { mappers: [emailApiErrorResponse] });
