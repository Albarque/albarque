import { NextResponse } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { mailAccountError, requireMailAccounts } from "@/lib/server/mail-accounts";
import { listMailSenderGroups } from "@/lib/server/mail-senders";
export const runtime = "nodejs";
export const GET = withRouteAuth(async user => {
  requireMailAccounts();
  return NextResponse.json({ groups: await listMailSenderGroups(user.id) }, { headers: { "Cache-Control": "private, no-store" } });
}, { mappers: [mailAccountError], fallback: { message: "Unable to load senders." } });
