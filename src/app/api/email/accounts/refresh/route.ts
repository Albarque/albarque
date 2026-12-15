import { NextResponse } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { mailAccountError } from "@/lib/server/mail-accounts";
import { requestMailRefresh } from "@/lib/server/mail-refresh";
export const runtime = "nodejs";
/** Fetches new mail for every connected account now, in the background. */
export const POST = withRouteAuth(async (user) => NextResponse.json(await requestMailRefresh(user.id)), {
  mappers: [mailAccountError],
  fallback: { message: "Mail could not be refreshed. Try again." },
});
