import { NextRequest, NextResponse } from "next/server";
import { getCalendarItemDetail } from "@/lib/server/workspace-domain-store";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const GET = withRouteAuth(async (user, _request: NextRequest, context: { params: Promise<{ id: string }> }) => {
  const { id } = await context.params;
  return NextResponse.json(await getCalendarItemDetail(user.id, id));
}, { fallback: (error) => NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: error instanceof Error && error.message.includes("not found") ? 404 : 500 }) });
