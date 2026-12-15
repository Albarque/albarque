import { NextResponse } from "next/server";
import { isLocalMode } from "@/lib/local-user";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { readBackgroundWorkStatus } from "@/lib/server/background-work-status";
/** The health of the background work, for Settings > App. Only the app's own data: the hosted service's queues are shared. */
export const GET = withRouteAuth(async () => {
  if (!isLocalMode()) return NextResponse.json({ error: "Not available." }, { status: 404 });
  return NextResponse.json(await readBackgroundWorkStatus(), { headers: { "Cache-Control": "private, no-store" } });
});
