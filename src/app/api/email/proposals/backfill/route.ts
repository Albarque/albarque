import { NextResponse } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const POST = withRouteAuth(async () => {
  return NextResponse.json({ error: "Historical proposal screening has been retired. No screening jobs were scheduled." }, { status: 410 });
});
