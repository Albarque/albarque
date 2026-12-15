import { NextResponse } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const POST = withRouteAuth(async () => {
  return NextResponse.json({ error: "Proposal policy previews have been retired." }, { status: 410 });
});
