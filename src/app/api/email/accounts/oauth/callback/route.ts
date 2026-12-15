import { NextResponse } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { completeMailOAuth, MailOAuthError, MailOAuthAddressRequired } from "@/lib/server/mail-oauth";
import { MAIL_ADDRESS_COOKIE, MAIL_ADDRESS_PATH, MAIL_ADDRESS_TTL } from "@/lib/server/mail-oauth-continuation";
import { countMailAccounts } from "@/lib/server/mail-accounts";
export const runtime = "nodejs";
export const GET = withRouteAuth(
  async (user, request) => {
    let outcome = "error";
    let continuation: string | undefined;
    try {
      {
        await completeMailOAuth(
          user.id,
          request.cookies.get("om_mail_oauth")?.value ?? "",
          request.nextUrl.searchParams.get("state") ?? "",
          request.nextUrl.searchParams.get("code") ?? "",
          request.nextUrl.searchParams.has("error")
            ? {
                error: request.nextUrl.searchParams.get("error") ?? "",
                codes:
                  request.nextUrl.searchParams.get("error_codes") ??
                  request.nextUrl.searchParams
                    .get("error_description")
                    ?.match(/AADSTS(90094)\b/)?.[1] ??
                  "",
              }
            : undefined,
        );
        outcome = "connected";
      }
    } catch (error) {
      if (error instanceof MailOAuthError) outcome = error.outcome;
      if (error instanceof MailOAuthAddressRequired) continuation = error.continuation;
      /* Never expose token endpoint responses or authorization codes. */
    }
    // A first mailbox lands on Today, where its first sorted mail appears; later ones return to settings.
    let destination = "/settings/email";
    if (outcome === "connected") {
      try {
        if (await countMailAccounts(user.id) === 1) destination = "/today";
      } catch { /* Settings remains a safe destination. */ }
    }
    const response = NextResponse.redirect(
      new URL(`${destination}?mail_oauth=${outcome}`, request.url),
    );
    response.cookies.delete({
      name: "om_mail_oauth",
      path: "/api/email/accounts/oauth",
    });
    if (continuation) response.cookies.set(MAIL_ADDRESS_COOKIE, continuation, {
      httpOnly: true, secure: process.env.NODE_ENV === "production",
      sameSite: "lax", path: MAIL_ADDRESS_PATH, maxAge: MAIL_ADDRESS_TTL,
    });
    else response.cookies.delete({ name: MAIL_ADDRESS_COOKIE, path: MAIL_ADDRESS_PATH });
    return response;
  },
  { freshAuth: true, maintenanceWrite: true, fallback: { message: "Sign in before reconnecting email." } },
);
