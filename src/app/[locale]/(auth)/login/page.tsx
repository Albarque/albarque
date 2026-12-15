import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { redirectWithInvite } from "@/lib/server/invite-redirect";
import { internalRedirectPath } from "@/lib/internal-redirect";
import { requireAuthenticatedUser } from "@/lib/server/supabase-server";
import { LoginClient } from "./login-client";
type LoginPageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("login.meta");
  return {
    title: t("title"),
    description: t("description")
  };
}
export default async function LoginPage({ searchParams }: LoginPageProps) {
  redirectWithInvite(await searchParams);
  const params = await searchParams;
  const safeNext = internalRedirectPath(firstString(params?.next));

  try {
    await requireAuthenticatedUser();
  } catch {
    return <LoginClient nextPath={safeNext} />;
  }

  redirect((safeNext ?? "/") as never);
}
function firstString(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}
