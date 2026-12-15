import { NextRequest, NextResponse } from "next/server";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { listReadWithAiSenders, stopReadingSenderWithAi } from "@/lib/server/email-sender-ai";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
/** Senders whose bulk mail is read with AI instead of by rules alone. */
export const GET = withRouteAuth(async (user) => {
  return NextResponse.json({ senders: await listReadWithAiSenders(user.id) }, { headers: { "Cache-Control": "no-store" } });
}, { mappers: [emailApiErrorResponse] });
/** Stop reading one sender's mail with AI. */
export const DELETE = withRouteAuth(async (user, request: NextRequest) => {
  const address = new URL(request.url).searchParams.get("address") ?? "";
  if (!address.trim() || address.length > 320) return NextResponse.json({ error: "A sender address is required." }, { status: 400 });
  return NextResponse.json(await stopReadingSenderWithAi(user.id, address));
}, { mappers: [emailApiErrorResponse] });
