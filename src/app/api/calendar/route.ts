import { NextResponse } from "next/server";
import { listCalendarViewItems } from "@/lib/server/workspace-domain-store";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const GET = withRouteAuth(async (user) => {
  return NextResponse.json({ items: await listCalendarViewItems(user.id) });
});
