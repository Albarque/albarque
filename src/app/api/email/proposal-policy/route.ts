import { NextResponse } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const GET = withRouteAuth(async () => {
  return NextResponse.json({ error: "Proposal policy has been retired. Incoming email proposals follow the current triage and automation settings." }, { status: 410 });
});
export const PUT = withRouteAuth(async () => {
  return NextResponse.json({ error: "Proposal policy has been retired. Incoming email proposals follow the current triage and automation settings." }, { status: 410 });
});
