import { NextResponse } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { MAIL_ADDRESS_COOKIE, MAIL_ADDRESS_PATH, MailAddressError, mailOAuthContinuationPending, finishMailOAuthContinuation, cancelMailOAuthContinuation } from "@/lib/server/mail-oauth-continuation";
export const runtime = "nodejs";
const headers = { "cache-control": "private, no-store" };
function cleared(response: NextResponse) {
  response.cookies.delete({ name: MAIL_ADDRESS_COOKIE, path: MAIL_ADDRESS_PATH });
  return response;
}
export const GET = withRouteAuth(async (user, request) => {
  const pending = await mailOAuthContinuationPending(user.id, request.cookies.get(MAIL_ADDRESS_COOKIE)?.value ?? "");
  return NextResponse.json({ pending }, { headers });
}, { fallback: { status: 503, message: "Unable to check the connection. Retry shortly." } });
export const POST = withRouteAuth(async (user, request) => {
  if (request.headers.get("origin") !== request.nextUrl.origin)
    return NextResponse.json({ code: "unavailable" }, { status: 403, headers });
  try {
    const body = await request.text();
    if (body.length > 4096) throw new MailAddressError("invalid_address");
    const input = JSON.parse(body);
    if (typeof input.email !== "string") throw new MailAddressError("invalid_address");
    await finishMailOAuthContinuation(user.id, request.cookies.get(MAIL_ADDRESS_COOKIE)?.value ?? "", input.email);
    return cleared(NextResponse.json({ connected: true }, { headers }));
  } catch (error) {
    const code = error instanceof MailAddressError ? error.code : "unavailable";
    const response = NextResponse.json({ code }, { status: code === "expired" ? 409 : 400, headers });
    return code === "expired" ? cleared(response) : response;
  }
}, { fallback: { status: 400, message: "Unable to finish this connection." } });
export const DELETE = withRouteAuth(async (user, request) => {
  if (request.headers.get("origin") !== request.nextUrl.origin)
    return NextResponse.json({ code: "unavailable" }, { status: 403, headers });
  await cancelMailOAuthContinuation(user.id, request.cookies.get(MAIL_ADDRESS_COOKIE)?.value ?? "");
  return cleared(NextResponse.json({ cancelled: true }, { headers }));
}, { fallback: { status: 400, message: "Unable to cancel this connection. Retry shortly." } });
