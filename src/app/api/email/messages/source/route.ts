import { NextRequest, NextResponse } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { createSupabaseAdmin } from "@/lib/server/supabase-admin";
import { findEmailDeliverySource } from "@/lib/server/email-delivery-identity";
export const runtime = "nodejs";
export const GET = withRouteAuth(async (user, request: NextRequest) => {
  const key = request.nextUrl.searchParams.get("key");
  const subject = request.nextUrl.searchParams.get("subject");
  if (!key || !/^[0-9a-f]{64}$/.test(key) || subject === null || subject.length > 2000) {
    return NextResponse.json({ error: "Invalid email source reference." }, { status: 400 });
  }
  const messageId = await findEmailDeliverySource(user.id, key, subject, createSupabaseAdmin());
  return NextResponse.json(messageId ? { messageId } : { error: "Original email not found." }, {
    status: messageId ? 200 : 404,
    headers: { "Cache-Control": "no-store" },
  });
});
