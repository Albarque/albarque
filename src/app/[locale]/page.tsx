import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import type { User } from "@supabase/supabase-js";
import { LandingPage } from "@/components/landing/landing-page";
import { redirectWithInvite } from "@/lib/server/invite-redirect";
import { requireAuthenticatedUser } from "@/lib/server/supabase-server";
import { getWorkspaceStartupDestinationForUser } from "@/lib/server/workspace-store";
import { isAppHost, isPublicHost } from "@/lib/host-routing";
import { landingShareImagePath, openGraphLocale } from "@/lib/og/landing-share-card";
import { isAppLocale } from "@/lib/preferences";
type HomeProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};
function preserveTwaVersionCode(
  target: string,
  searchParams: Record<string, string | string[] | undefined> | undefined
): string {
  const value = searchParams?.albarque_vc;
  const versionCode = typeof value === "string" ? value : null;
  if (!versionCode || !/^[1-9]\d*$/.test(versionCode) || !Number.isSafeInteger(Number(versionCode))) {
    return target;
  }

  return target + (target.includes("?") ? "&" : "?") + "albarque_vc=" + versionCode;
}
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("landing.meta");
  const requested = await getLocale();
  const locale = isAppLocale(requested) ? requested : "en";
  const image = { url: landingShareImagePath(locale), width: 1200, height: 630, alt: t("title") };
  return {
    title: t("title"),
    description: t("description"),
    openGraph: {
      title: t("title"),
      description: t("description"),
      type: "website",
      locale: openGraphLocale(locale),
      images: [image]
    },
    twitter: {
      card: "summary_large_image",
      title: t("title"),
      description: t("description"),
      images: [image.url]
    }
  };
}
export default async function Home({ searchParams }: HomeProps) {
  const resolvedSearchParams = await searchParams;
  redirectWithInvite(resolvedSearchParams);

  const requestHeaders = await headers();
  const host = requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host");

  // The public site is intentionally available even when a browser still has
  // an app session. The app host is the authenticated product entry point.
  if (isPublicHost(host)) {
    return <LandingPage />;
  }

  let user: User | null = null;
  try {
    user = await requireAuthenticatedUser();
  } catch {
    // Unauthenticated visitors see the landing page instead of the app.
  }

  if (!user && isAppHost(host)) {
    redirect("/login" as never);
  }

  if (!user) {
    return <LandingPage signInOnCurrentHost />;
  }

  // Resolve the startup destination with /inbox as the failure fallback —
  // a transient workspace-store error must not 500 the home page.
  // The redirect itself happens outside the try/catch so NEXT_REDIRECT
  // is never swallowed.
  let target = "/inbox";
  try {
    const workspace = await getWorkspaceStartupDestinationForUser(user.id);
    if (workspace.startupDestination === "today") {
      target = "/today";
    } else if (workspace.startupDestination === "briefing") {
      target = "/today";
    } else if (
      workspace.startupDestination === "manager" ||
      workspace.startupDestination === "last_visited"
    ) {
      target = "/inbox";
    }
  } catch {
    // target already holds the /inbox fallback.
  }

  redirect(preserveTwaVersionCode(target, resolvedSearchParams) as never);
}
