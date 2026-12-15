import { appLocales } from "./preferences";
const PRODUCTION_APEX_HOST = "albarque.com";
const PRODUCTION_PUBLIC_HOST = "www.albarque.com";
const PRODUCTION_APP_HOST = "app.albarque.com";
const LOCALES = new Set<string>(appLocales);
// Keep this list explicit: the apex domain used to serve the workspace and
// these paths must retain their destination during the domain cutover.
const LEGACY_WORKSPACE_SEGMENTS = new Set([
  "admin", "approvals", "calendar", "chat", "feedback", "inbox",
  "knowledge", "login", "manager", "memory", "notes",
  "opportunities", "people", "plans", "proposals", "relationships", "review",
  "settings", "summaries", "tasks", "work"
]);
export function normalizeHostname(hostname: string | null | undefined) {
  return (hostname ?? "").trim().toLowerCase().replace(/:\d+$/, "");
}
export function isPublicHost(hostname: string | null | undefined) {
  return normalizeHostname(hostname) === PRODUCTION_PUBLIC_HOST;
}
export function isAppHost(hostname: string | null | undefined) {
  return normalizeHostname(hostname) === PRODUCTION_APP_HOST;
}
/** True for any host alias that serves the production deployment (apex, www, app). */
export function isProductionHost(hostname: string | null | undefined) {
  const normalized = normalizeHostname(hostname);
  return normalized === PRODUCTION_APEX_HOST || normalized === PRODUCTION_PUBLIC_HOST || normalized === PRODUCTION_APP_HOST;
}
function isApexHost(hostname: string | null | undefined) {
  return normalizeHostname(hostname) === PRODUCTION_APEX_HOST;
}
export function getAlbarqueAppOrigin(env: Record<string, string | undefined> = process.env) {
  return normalizeOrigin(env.ALBARQUE_APP_URL, `https://${PRODUCTION_APP_HOST}`);
}
export function getAlbarquePublicOrigin(env: Record<string, string | undefined> = process.env) {
  return normalizeOrigin(env.NEXT_PUBLIC_SITE_URL, `https://${PRODUCTION_PUBLIC_HOST}`);
}
export function buildHostRedirectUrl(url: URL): URL | undefined {
  const pathname = url.pathname;

  // API endpoints, OAuth callbacks, and static assets must stay on the host
  // they were called on. In particular, Google OAuth callbacks registered on
  // the former host must not lose their code or state in a redirect.
  if (isInfrastructurePath(pathname)) return undefined;

  if (isApexHost(url.hostname)) {
    return buildRedirectUrl(url, isLegacyWorkspacePath(pathname) ? PRODUCTION_APP_HOST : PRODUCTION_PUBLIC_HOST);
  }

  if (isPublicHost(url.hostname) && !isPublicPath(pathname)) {
    return buildRedirectUrl(url, PRODUCTION_APP_HOST);
  }

  if (isAppHost(url.hostname) && isPublicLegalPath(pathname)) {
    return buildRedirectUrl(url, PRODUCTION_PUBLIC_HOST);
  }

  return undefined;
}
function normalizeOrigin(value: string | undefined, fallback: string) {
  if (!value) return fallback;
  try {
    return new URL(value).origin;
  } catch {
    return fallback;
  }
}
function buildRedirectUrl(url: URL, hostname: string) {
  const target = new URL(url.pathname, `https://${hostname}`);
  target.search = url.search;
  return target;
}
function isInfrastructurePath(pathname: string) {
  return pathname === "/api" || pathname.startsWith("/api/") || pathname.startsWith("/_next/") || pathname.startsWith("/_vercel/");
}
function isPublicPath(pathname: string) {
  const path = stripLocalePrefix(pathname);
  return path === "/" || isPublicLegalPath(pathname);
}
function isPublicLegalPath(pathname: string) {
  const path = stripLocalePrefix(pathname);
  return path === "/privacy" || path === "/terms" || path === "/security";
}
function isLegacyWorkspacePath(pathname: string) {
  const segment = stripLocalePrefix(pathname).split("/").filter(Boolean)[0];
  return Boolean(segment && LEGACY_WORKSPACE_SEGMENTS.has(segment));
}
function stripLocalePrefix(pathname: string) {
  const parts = pathname.split("/").filter(Boolean);
  if (parts.length > 0 && LOCALES.has(parts[0])) parts.shift();
  return `/${parts.join("/")}`;
}
