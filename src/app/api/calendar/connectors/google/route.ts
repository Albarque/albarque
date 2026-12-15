import { NextResponse } from "next/server";
import { disconnectGoogleCalendar, getCalendarConnectorStatus, setGoogleCalendarProposalEventSync } from "@/lib/server/calendar-connector";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const GET = withRouteAuth(async (user) => {
  return NextResponse.json(await getCalendarConnectorStatus(user.id));
}, { fallback: { message: (error) => String(error) } });
export const PATCH = withRouteAuth(async (user, request) => {
  const body = await request.json() as { proposalEventSyncEnabled?: unknown };
  if (typeof body.proposalEventSyncEnabled !== "boolean") {
    return NextResponse.json({ error: "proposalEventSyncEnabled must be a boolean." }, { status: 400 });
  }
  return NextResponse.json(await setGoogleCalendarProposalEventSync(user.id, body.proposalEventSyncEnabled));
});
export const DELETE = withRouteAuth(async (user) => {
  await disconnectGoogleCalendar(user.id);
  return NextResponse.json({ ok: true });
}, { fallback: { message: (error) => String(error) } });
