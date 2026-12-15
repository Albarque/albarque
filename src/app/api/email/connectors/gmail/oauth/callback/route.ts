import { after } from "next/server";
import { NextRequest, NextResponse } from "next/server";
import { upsertGoogleCalendarConnector } from "@/lib/server/calendar-connector";
import { upsertGmailOAuthConnector } from "@/lib/server/email-connectors";
import { upsertGooglePhotosConnector } from "@/lib/server/google-photos";
import { syncGmailInboundForUser } from "@/lib/server/gmail-inbound";
import { CALENDAR_OAUTH_STATE_COOKIE, exchangeGmailOAuthCode, fetchGmailProfileEmail, GMAIL_OAUTH_STATE_COOKIE, gmailOAuthRedirectUri, PHOTOS_OAUTH_STATE_COOKIE, type GoogleOAuthPurpose, verifyGmailOAuthState } from "@/lib/server/gmail-oauth";
import { requireAuthenticatedUser } from "@/lib/server/supabase-server";
export const runtime = "nodejs";
// Auth: checks the caller with requireAuthenticatedUser.
// nosemgrep: albarque-api-route-without-route-auth
export async function GET(request: NextRequest) {
  const origin = new URL(request.url).origin;
  const url = new URL(request.url);
  const state = url.searchParams.get("state");
  const googleError = url.searchParams.get("error");

  if (!state) {
    return redirectToSettings(origin, "email", "error", googleError === "access_denied" ? "denied" : googleError ? "google" : "state");
  }

  let statePayload;
  try {
    statePayload = verifyGmailOAuthState(state);
  } catch {
    return redirectToSettings(origin, "email", "error", "state");
  }

  const stateCookie = request.cookies.get(
    statePayload.purpose === "calendar" ? CALENDAR_OAUTH_STATE_COOKIE : statePayload.purpose === "photos" ? PHOTOS_OAUTH_STATE_COOKIE : GMAIL_OAUTH_STATE_COOKIE
  )?.value;
  if (!stateCookie || stateCookie !== state) {
    return redirectToSettings(origin, statePayload.purpose, "error", "state", false, statePayload.returnTo);
  }

  const returnToSetup = statePayload.returnToSetup === true;
  const returnTo = statePayload.returnTo;

  if (googleError) {
    return redirectToSettings(origin, statePayload.purpose, "error", googleError === "access_denied" ? "denied" : "google", returnToSetup, returnTo);
  }

  const code = url.searchParams.get("code");
  if (!code) {
    return redirectToSettings(origin, statePayload.purpose, "error", "state", returnToSetup, returnTo);
  }

  try {
    const user = await requireAuthenticatedUser(request);
    if (user.id !== statePayload.userId) {
      return redirectToSettings(origin, statePayload.purpose, "error", "user_mismatch", returnToSetup, returnTo);
    }
  } catch {
    return redirectToSettings(origin, statePayload.purpose, "error", "auth", returnToSetup, returnTo);
  }

  let accessToken: string | null = null;

  try {
    const tokens = await exchangeGmailOAuthCode({ code, state, redirectUri: gmailOAuthRedirectUri(origin) });
    accessToken = tokens.accessToken;
    const email = await fetchGmailProfileEmail(tokens.accessToken);

    if (statePayload.purpose === "photos") {
      await upsertGooglePhotosConnector(statePayload.userId, {
        email,
        refreshToken: tokens.refreshToken,
        accessToken: tokens.accessToken,
        expiresInSeconds: tokens.expiresInSeconds,
        scope: tokens.scope
      });
      const response = redirectToSettings(origin, "photos", "connected", undefined, false, returnTo);
      response.cookies.delete(PHOTOS_OAUTH_STATE_COOKIE);
      return response;
    }

    if (statePayload.purpose === "calendar") {
      await upsertGoogleCalendarConnector(statePayload.userId, {
        email,
        refreshToken: tokens.refreshToken,
        accessToken: tokens.accessToken,
        expiresInSeconds: tokens.expiresInSeconds,
        scope: tokens.scope
      });
      const response = redirectToSettings(origin, "calendar", "connected", undefined, returnToSetup, returnTo);
      response.cookies.delete(CALENDAR_OAUTH_STATE_COOKIE);
      return response;
    }

    await upsertGmailOAuthConnector(statePayload.userId, {
      fromEmail: email,
      refreshToken: tokens.refreshToken,
      accessToken: tokens.accessToken,
      expiresInSeconds: tokens.expiresInSeconds,
      scope: tokens.scope
    });
  } catch (error) {
    console.error("[google-oauth] callback exchange failed:", error instanceof Error ? error.message : String(error));
    return redirectToSettings(origin, statePayload.purpose, "error", "exchange", returnToSetup, returnTo);
  }

  const response = redirectToSettings(origin, "email", "connected");
  response.cookies.delete(GMAIL_OAUTH_STATE_COOKIE);

  try {
    after(async () => {
      try {
        await syncGmailInboundForUser(statePayload.userId);
      } catch (error) {
        console.error("[gmail-oauth] post-connect sync failed:", error instanceof Error ? error.message : String(error));
      }
    });
  } catch (error) {
    console.error("[gmail-oauth] after() dispatch failed:", error instanceof Error ? error.message : String(error));
  }

  return response;
}
function redirectToSettings(
  origin: string,
  purpose: GoogleOAuthPurpose,
  outcome: "connected" | "error",
  reason?: string,
  returnToSetup = false,
  returnTo?: string
) {
  const path = purpose === "photos"
    ? returnTo ?? "/extensions"
    : purpose === "calendar"
      ? returnToSetup ? "/chat" : "/settings/connectors/calendar"
      : "/settings/email";
  const url = new URL(path, origin);
  url.searchParams.set(purpose === "photos" ? "photos_oauth" : purpose === "calendar" ? "calendar_oauth" : "gmail_oauth", outcome);
  if (reason) url.searchParams.set("reason", reason);
  return NextResponse.redirect(url);
}
