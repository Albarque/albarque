import { NextRequest, NextResponse } from "next/server";
import { EmailServiceConfigError, requireGoogleOAuthEnv } from "@/lib/server/email-config";
import { buildGmailOAuthAuthorizeUrl, createGmailOAuthState, GMAIL_OAUTH_STATE_COOKIE, gmailOAuthRedirectUri } from "@/lib/server/gmail-oauth";
import { requireAuthenticatedUser } from "@/lib/server/supabase-server";
export const runtime = "nodejs";
// Auth: checks the caller with requireAuthenticatedUser.
// nosemgrep: albarque-api-route-without-route-auth
export async function GET(request: NextRequest) {
  const origin = new URL(request.url).origin;

  let user;
  try {
    user = await requireAuthenticatedUser(request);
  } catch {
    return redirectToSettings(origin, "auth");
  }

  try {
    const { clientId } = requireGoogleOAuthEnv();
    const state = createGmailOAuthState(user.id);
    const response = NextResponse.redirect(
      buildGmailOAuthAuthorizeUrl({
        clientId,
        redirectUri: gmailOAuthRedirectUri(origin),
        state
      })
    );
    response.cookies.set(GMAIL_OAUTH_STATE_COOKIE, state, {
      httpOnly: true,
      sameSite: "lax",
      secure: origin.startsWith("https:"),
      maxAge: 600,
      path: "/"
    });
    return response;
  } catch (error) {
    const reason = error instanceof EmailServiceConfigError ? "config" : "state";
    return redirectToSettings(origin, reason);
  }
}
function redirectToSettings(origin: string, reason: string) {
  const url = new URL("/settings/email", origin);
  url.searchParams.set("gmail_oauth", "error");
  url.searchParams.set("reason", reason);
  return NextResponse.redirect(url);
}
