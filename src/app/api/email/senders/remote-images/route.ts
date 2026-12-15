import { NextRequest, NextResponse } from "next/server";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { listSenderImageExceptions, removeSenderImageExceptions } from "@/lib/server/email-remote-images";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const GET = withRouteAuth(async (user) => {
  const exceptions = await listSenderImageExceptions(user.id);
  return NextResponse.json({ senders: exceptions.map(entry => entry.address), exceptions }, { headers: { "Cache-Control": "no-store" } });
}, { mappers: [emailApiErrorResponse] });
export const DELETE = withRouteAuth(async (user, request: NextRequest) => {
  const payload = await request.json().catch(() => null) as { address?: unknown; addresses?: unknown } | null;
  const addresses: unknown[] = Array.isArray(payload?.addresses) ? payload.addresses : [payload?.address];
  const valid = addresses.filter((address): address is string => typeof address === "string" && Boolean(address.trim()));
  if (!valid.length || valid.length !== addresses.length) {
    return NextResponse.json({ error: "Sender addresses are required." }, { status: 400 });
  }
  await removeSenderImageExceptions(user.id, valid);
  return new NextResponse(null, { status: 204 });
}, { mappers: [emailApiErrorResponse] });
