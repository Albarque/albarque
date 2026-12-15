import { NextResponse } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { beginMailOAuth, MailOAuthError } from "@/lib/server/mail-oauth";
import { parseRecentTriageDays } from "@/lib/server/email-recent-triage";
import { MailAccountError, loadMailAccount, mailAccountError, mailAccountReadOnly, validateMailProvider } from "@/lib/server/mail-accounts";
export const runtime = "nodejs";
export const GET = withRouteAuth(
  async (user, request) => {
    try {
      const params = request.nextUrl.searchParams;
      const provider = validateMailProvider(params.get("provider"));
      const accountId = params.get("accountId") ?? undefined;
      const existing = accountId ? await loadMailAccount(user.id, accountId) : undefined;
      const rawDays = Number(params.get("importDays"));
      const importDays = rawDays === 7 || rawDays === 14 || rawDays === 30 ? rawDays : undefined;
      // A reconnect keeps the stored read-only choice unless the form states one.
      const readOnly = params.get("readOnly") === "true" ||
        (!params.has("readOnly") && existing !== undefined && mailAccountReadOnly(existing));
      const recentTriageDays = params.has("recentTriageDays") ? parseRecentTriageDays(Number(params.get("recentTriageDays"))) : undefined;
      const started = beginMailOAuth(
        user.id,
        provider,
        request.nextUrl.origin,
        accountId,
        accountId
          ? (readOnly ? { readOnly } : undefined)
          : { enabled: params.get("enabled") !== "false", aiEnabled: params.get("aiEnabled") === "true", ...(importDays ? { importDays } : {}), ...(recentTriageDays !== undefined ? { recentTriageDays } : {}), ...(readOnly ? { readOnly } : {}) },
      );
      const response = NextResponse.redirect(
        started.url,
        307,
      );
      response.cookies.set("om_mail_oauth", started.cookie, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/api/email/accounts/oauth",
        maxAge: 600,
      });
      return response;
    } catch (error) {
      const destination = new URL("/settings/email", request.url);
      destination.searchParams.set(
        "mail_oauth",
        error instanceof MailOAuthError
          ? error.outcome
          : error instanceof MailAccountError && error.status === 503
            ? "setup_required"
            : "error",
      );
      return NextResponse.redirect(destination, 307);
    }
  },
  {
    freshAuth: true,
    mappers: [mailAccountError],
    fallback: { message: "OAuth application setup is required." },
  },
);
