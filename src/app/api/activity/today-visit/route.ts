import { NextResponse } from "next/server";
import { recordTodayVisit } from "@/lib/server/product-activity";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
/** Records that the signed-in user opened Today, and whether it showed mail rows. No content is stored. */
export const POST = withRouteAuth(async (user, request) => {
  const body = await request.json().catch(() => null) as { mailRows?: unknown } | null;
  if (!body || typeof body.mailRows !== "boolean") {
    return NextResponse.json({ error: "mailRows must be a boolean." }, { status: 400 });
  }
  await recordTodayVisit(user.id, body.mailRows);
  return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "private, no-store" } });
});
