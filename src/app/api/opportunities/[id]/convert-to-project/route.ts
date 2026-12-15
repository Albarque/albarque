import { NextRequest, NextResponse } from "next/server";
import { createOpportunityProjectConversionPacket } from "@/lib/server/workspace-domain-store";
import { reviewApiErrorResponse } from "@/lib/server/review-store";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const POST = withRouteAuth(async (user, _request: NextRequest, context: { params: Promise<{ id: string }> }) => {
  const { id } = await context.params;
  return NextResponse.json({ packet: await createOpportunityProjectConversionPacket(user.id, id) });
}, { mappers: [reviewApiErrorResponse] });
