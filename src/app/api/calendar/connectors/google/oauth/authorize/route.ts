import { NextRequest, NextResponse } from "next/server";
import { GOOGLE_CALENDAR_AND_TASKS_SCOPE } from "@/lib/server/calendar-connector";
import { requireGoogleOAuthEnv } from "@/lib/server/email-config";
import { CALENDAR_OAUTH_STATE_COOKIE, createGoogleOAuthState, googleCodeChallenge, gmailOAuthRedirectUri } from "@/lib/server/gmail-oauth";
import { requireAuthenticatedUser } from "@/lib/server/supabase-server";
export const runtime = "nodejs";
// Auth: checks the caller with requireAuthenticatedUser.
// nosemgrep: albarque-api-route-without-route-auth
export async function GET(request: NextRequest) {
  const { origin, searchParams } = new URL(request.url);
  const returnToSetup = searchParams.get("from") === "setup";

  try {
    const user = await requireAuthenticatedUser(request);
    const { clientId } = requireGoogleOAuthEnv();
    const state = createGoogleOAuthState(user.id, "calendar", undefined, returnToSetup);
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");

    url.searchParams.set("client_id", clientId);
    url.searchParams.set("redirect_uri", gmailOAuthRedirectUri(origin));
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", "openid email " + GOOGLE_CALENDAR_AND_TASKS_SCOPE);
    url.searchParams.set("access_type", "offline");
    url.searchParams.set("prompt", "consent");
    url.searchParams.set("state", state);
    url.searchParams.set("code_challenge_method", "S256");
    url.searchParams.set("code_challenge", googleCodeChallenge(state));

    const response = NextResponse.redirect(url);
    response.cookies.set(CALENDAR_OAUTH_STATE_COOKIE, state, {
      httpOnly: true,
      sameSite: "lax",
      secure: origin.startsWith("https:"),
      maxAge: 600,
      path: "/"
    });
    return response;
  } catch {
    return NextResponse.redirect(new URL((returnToSetup ? "/chat" : "/settings/connectors/calendar") + "?calendar_oauth=error&reason=config", origin));
  }
}
