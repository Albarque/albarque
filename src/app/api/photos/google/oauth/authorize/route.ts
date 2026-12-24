import { NextRequest, NextResponse } from "next/server";
import { googlePhotosAvailable } from "@/lib/google-photos-availability";
import { GOOGLE_PHOTOS_PICKER_SCOPE } from "@/lib/server/google-photos";
import { requireGoogleOAuthEnv } from "@/lib/server/email-config";
import { createGoogleOAuthState, googleCodeChallenge, gmailOAuthRedirectUri, PHOTOS_OAUTH_STATE_COOKIE, PHOTOS_RETURN_PATH } from "@/lib/server/gmail-oauth";
import { requireAuthenticatedUser } from "@/lib/server/supabase-server";
export const runtime = "nodejs";
/**
 * Sign in to Google Photos for the Photos Picker only
 * (photospicker.mediaitems.readonly): Albarque sees just the photos the user
 * picks. `?return=/extensions/<slug>` names the page to come back to.
 */
// Auth: checks the caller with requireAuthenticatedUser.
// nosemgrep: albarque-api-route-without-route-auth
export async function GET(request: NextRequest) {
  const { origin, searchParams } = new URL(request.url);
  const requested = searchParams.get("return") ?? "";
  const returnTo = PHOTOS_RETURN_PATH.test(requested) ? requested : "/extensions";

  if (!googlePhotosAvailable()) {
    return NextResponse.redirect(new URL(`${returnTo}?photos_oauth=error&reason=config`, origin));
  }

  try {
    const user = await requireAuthenticatedUser(request);
    const { clientId } = requireGoogleOAuthEnv();
    const state = createGoogleOAuthState(user.id, "photos", undefined, false, returnTo === "/extensions" ? undefined : returnTo);
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");

    url.searchParams.set("client_id", clientId);
    url.searchParams.set("redirect_uri", gmailOAuthRedirectUri(origin));
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", "openid email " + GOOGLE_PHOTOS_PICKER_SCOPE);
    url.searchParams.set("access_type", "offline");
    url.searchParams.set("prompt", "consent");
    url.searchParams.set("state", state);
    url.searchParams.set("code_challenge_method", "S256");
    url.searchParams.set("code_challenge", googleCodeChallenge(state));

    const response = NextResponse.redirect(url);
    response.cookies.set(PHOTOS_OAUTH_STATE_COOKIE, state, {
      httpOnly: true,
      sameSite: "lax",
      secure: origin.startsWith("https:"),
      maxAge: 600,
      path: "/"
    });
    return response;
  } catch {
    return NextResponse.redirect(new URL(`${returnTo}?photos_oauth=error&reason=config`, origin));
  }
}
