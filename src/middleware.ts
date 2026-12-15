import createMiddleware from "next-intl/middleware";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { routing } from "./i18n/routing";
import { buildHostRedirectUrl } from "./lib/host-routing";
import { buildMaintenanceResponse } from "./lib/maintenance";
export { buildMaintenanceResponse };
const intlMiddleware = createMiddleware(routing);
export default function middleware(request: NextRequest) {
  // Retired URLs must terminate here instead of entering host or locale redirects.
  const segments = request.nextUrl.pathname.split("/").filter(Boolean);
  if (routing.locales.some((locale) => locale === segments[0])) segments.shift();
  const [section, subsection, resource] = segments;
  if (section === "api" && (subsection === "marketplace" || (subsection === "admin" && resource === "marketplace"))) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  if (section === "marketplace" || (section === "admin" && subsection === "marketplace")) {
    return new Response("Not Found", { status: 404 });
  }

  const maintenanceResponse = buildMaintenanceResponse(request);
  if (maintenanceResponse) {
    return maintenanceResponse;
  }

  const hostRedirect = buildHostRedirectUrl(request.nextUrl);
  if (hostRedirect) {
    return NextResponse.redirect(hostRedirect, 308);
  }

  if (request.nextUrl.pathname.startsWith("/api/") || request.nextUrl.pathname === "/api") {
    return NextResponse.next();
  }

  const alphaInviteRedirect = buildAlphaInviteRedirectUrl(request.nextUrl);

  if (alphaInviteRedirect) {
    return NextResponse.redirect(alphaInviteRedirect);
  }

  const response = intlMiddleware(request);
  if (request.method === "GET" && request.nextUrl.pathname === "/inbox" &&
      !request.nextUrl.search && request.headers.get("sec-fetch-dest") === "document" &&
      request.cookies.getAll().some(({ name }) => /^sb-.+-auth-token(?:\.\d+)?$/.test(name)) &&
      response.status === 200) {
    // The browser can fetch the first page while it downloads the app's scripts.
    response.headers.append("Link", '</api/email/inbox-preferences?firstPage=true>; rel=preload; as=fetch; crossorigin=use-credentials');
  }
  return response;
}
export function buildAlphaInviteRedirectUrl(url: URL) {
  const localeRootPaths = new Set(routing.locales.map((locale) => `/${locale}`));
  const invite = url.searchParams.get("invite")?.trim();

  if (!invite || !localeRootPaths.has(url.pathname)) {
    return undefined;
  }

  const redirectUrl = new URL(url);
  redirectUrl.pathname = "/today";
  redirectUrl.search = "";
  redirectUrl.searchParams.set("invite", invite);

  const email = url.searchParams.get("email")?.trim();
  if (email) {
    redirectUrl.searchParams.set("email", email);
  }

  return redirectUrl;
}
// API routes do not enter the middleware: every call would otherwise cost a second invocation to be
// passed through. What it did for them lives with the routes: maintenance mode in `src/lib/maintenance.ts`
// (`withRouteAuth` and the routes that call it), no host redirect (API paths were exempt), and the
// retired Marketplace paths have no route and answer 404 themselves. The `/api` branches above stay as
// a second line should the matcher widen again.
export const config = {
  matcher: "/((?!api(?:/|$)|_next|_vercel|.*\\..*).*)"
};
